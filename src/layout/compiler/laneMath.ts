import type { MachineNode } from '../../types/graph';
import type { ProfileMachine, ProfileRecipe } from '../../types/profile';
import { snapRational } from '../../solver/rational';
import { balancedSplitterRootRate } from '../balancer';
import { EPS, MAX_DRAWN_UNITS_PER_COMPACT_LANE } from './constants';
import type { CompileContext } from './context';
import type { RenderedLaneSpec } from './types';

export interface LaneCapacity {
  /** Machines per full manifold lane (after belt/pipe cap + balanced loopback-root shrinking). */
  unitsPerFullLane: number;
  /** Hard per-lane machine cap from per-port belt/pipe limits. */
  maxMachinesPerLane: number;
  /** Max cumulative clock sum that fits within selected belt/pipe cap across all ports. */
  maxClockSumPerLane: number;
}

/**
 * Determine max machines per manifold lane based on highest selected Belt & Pipe tiers,
 * emitting BELT_TIER_TOO_LOW / BALANCER_LOOPBACK_OVERHEAD warnings as needed.
 */
export function computeLaneCapacity(
  ctx: CompileContext,
  n: MachineNode,
  recipe: ProfileRecipe,
  mach: ProfileMachine,
  buildCount: number,
  peakClock: number,
  sloopOutMult: number,
  peakOutMult: number = sloopOutMult
): LaneCapacity {
  const { profile, options, maxBeltTier, maxPipeTier, warnings } = ctx;
  let maxMachinesPerLane = buildCount;

  const checkPortLimit = (itemId: string, amount: number, outMult: number, dir: 'in' | 'out') => {
    const item = profile.items[itemId];
    const isSolid = (item?.form ?? 'solid') === 'solid';
    const cap = isSolid ? maxBeltTier.ratePerMin : maxPipeTier.ratePerMin;
    const perMachPeak = (amount / recipe.durationSec) * 60 * peakClock * outMult;
    if (perMachPeak <= EPS) return;

    if (perMachPeak > cap + 1e-3) {
      const tiers = isSolid ? profile.logistics.belts : profile.logistics.pipes;
      const neededTier = tiers.find((t) => t.ratePerMin + 1e-3 >= perMachPeak);
      warnings.push({
        id: `warn_cap_${n.id}_${dir}_${itemId}`,
        code: 'BELT_TIER_TOO_LOW',
        severity: 'warning',
        nodeId: n.id,
        message: `${mach.name} (${recipe.name}) ${dir === 'in' ? 'input' : 'output'} ${
          item?.name ?? itemId
        } needs ${snapRational(perMachPeak).formatted}${isSolid ? '/m' : ' m³/m'} per machine — exceeds ${
          isSolid ? maxBeltTier.name : maxPipeTier.name
        } (${cap})${neededTier ? `; upgrade to ${neededTier.name}` : ''}.`,
      });
      maxMachinesPerLane = 1;
    } else {
      const fit = Math.max(1, Math.floor((cap + 1e-6) / perMachPeak));
      maxMachinesPerLane = Math.min(maxMachinesPerLane, fit);
    }
  };

  for (const inp of recipe.inputs) checkPortLimit(inp.itemId, inp.amount, 1, 'in');
  for (const out of recipe.outputs) checkPortLimit(out.itemId, out.amount, peakOutMult, 'out');

  // Max cumulative clock sum that fits within selected belt/pipe cap across all ports
  let maxClockSumPerLane = Infinity;
  for (const inp of recipe.inputs) {
    const isSolid = (profile.items[inp.itemId]?.form ?? 'solid') === 'solid';
    const cap = isSolid ? maxBeltTier.ratePerMin : maxPipeTier.ratePerMin;
    const rateAt1 = (inp.amount / recipe.durationSec) * 60;
    if (rateAt1 > EPS) maxClockSumPerLane = Math.min(maxClockSumPerLane, cap / rateAt1);
  }
  for (const out of recipe.outputs) {
    const isSolid = (profile.items[out.itemId]?.form ?? 'solid') === 'solid';
    const cap = isSolid ? maxBeltTier.ratePerMin : maxPipeTier.ratePerMin;
    const rateAt1 = (out.amount / recipe.durationSec) * 60 * sloopOutMult;
    if (rateAt1 > EPS) maxClockSumPerLane = Math.min(maxClockSumPerLane, cap / rateAt1);
  }

  let unitsPerFullLane = Math.max(
    1,
    Math.min(
      buildCount,
      maxMachinesPerLane,
      Number.isFinite(maxClockSumPerLane)
        ? Math.max(1, Math.floor((maxClockSumPerLane + 1e-4) / peakClock))
        : buildCount
    )
  );

  // Balanced mode: prime / non-3-smooth lane sizes (5, 7, 10, ...) loop spare splitter outputs back,
  // so the root belt carries C/N x the lane rate. Shrink lanes until every balanced root fits the belt cap.
  if (options.distributionMode === 'load_balanced' && unitsPerFullLane > 1) {
    const solidInputRatesAt1 = recipe.inputs
      .filter((inp) => (profile.items[inp.itemId]?.form ?? 'solid') === 'solid')
      .map((inp) => (inp.amount / recipe.durationSec) * 60);
    const rootFits = (units: number) =>
      solidInputRatesAt1.every(
        (r) =>
          balancedSplitterRootRate(units, units * peakClock * r) <= maxBeltTier.ratePerMin + 1e-3
      );
    const before = unitsPerFullLane;
    while (unitsPerFullLane > 1 && !rootFits(unitsPerFullLane)) {
      unitsPerFullLane--;
    }
    if (unitsPerFullLane < before) {
      maxMachinesPerLane = Math.min(maxMachinesPerLane, unitsPerFullLane);
      warnings.push({
        id: `warn_balancer_overhead_${n.id}`,
        code: 'BALANCER_LOOPBACK_OVERHEAD',
        severity: 'info',
        nodeId: n.id,
        message: `${mach.name} (${recipe.name}): Balanced lanes reduced from ${before} to ${unitsPerFullLane} machines so the 1:${before} loopback root belt stays within ${maxBeltTier.name} (${maxBeltTier.ratePerMin}/min).`,
      });
    }
  }

  return { unitsPerFullLane, maxMachinesPerLane, maxClockSumPerLane };
}

export interface LaneSplit {
  fullLanesCount: number;
  tailLaneUnits: number;
  tailLaneHasUnderclocked: boolean;
  extraSingleTailLane: boolean;
  totalLogicalLanes: number;
}

/** Chunk `buildCount` machines into full lanes plus an optional (underclocked) tail lane. */
export function splitIntoLanes(
  buildCount: number,
  hasUnderclockedTail: boolean,
  peakClock: number,
  tailClock: number,
  cap: LaneCapacity
): LaneSplit {
  const { unitsPerFullLane, maxMachinesPerLane, maxClockSumPerLane } = cap;
  const fullCountOnly = hasUnderclockedTail ? buildCount - 1 : buildCount;
  const fullLanesCount = Math.floor(fullCountOnly / unitsPerFullLane);
  const remFullUnits = fullCountOnly - fullLanesCount * unitsPerFullLane;

  // Determine whether the underclocked tail fits into the remainder lane or starts its own lane
  let tailLaneUnits = remFullUnits;
  let tailLaneHasUnderclocked = false;
  let extraSingleTailLane = false;
  if (hasUnderclockedTail) {
    if (
      remFullUnits > 0 &&
      remFullUnits + 1 <= maxMachinesPerLane &&
      remFullUnits * peakClock + tailClock <= maxClockSumPerLane + 1e-4
    ) {
      tailLaneUnits = remFullUnits + 1;
      tailLaneHasUnderclocked = true;
    } else if (remFullUnits === 0) {
      tailLaneUnits = 1;
      tailLaneHasUnderclocked = true;
    } else {
      // remFullUnits already fills a partial lane and tailClock spills into one more lane of 1
      extraSingleTailLane = true;
    }
  }

  const totalLogicalLanes =
    fullLanesCount + (tailLaneUnits > 0 ? 1 : 0) + (extraSingleTailLane ? 1 : 0);

  return {
    fullLanesCount,
    tailLaneUnits,
    tailLaneHasUnderclocked,
    extraSingleTailLane,
    totalLogicalLanes,
  };
}

/**
 * Builds the rendered lane specs: exact 1:1 expansion, or (Mega-Factory Compact) one representative
 * full lane (×fullLanesCount) + unique tail lane(s), capping drawn units per lane.
 */
export function buildRenderedLanes(
  split: LaneSplit,
  unitsPerFullLane: number,
  buildCount: number,
  uniformClock: number,
  tailClock: number,
  shouldSummarize: boolean
): RenderedLaneSpec[] {
  const { fullLanesCount, tailLaneUnits, tailLaneHasUnderclocked, extraSingleTailLane } = split;
  const renderedLanes: RenderedLaneSpec[] = [];

  const makeDrawnUnits = (
    startIdx1: number,
    count: number,
    lastIsTail: boolean,
    capDrawn: number
  ): Array<{ instanceIndex: number; clock: number }> => {
    const drawn = Math.min(count, capDrawn);
    const list: Array<{ instanceIndex: number; clock: number }> = [];
    for (let i = 0; i < drawn; i++) {
      const isLastDrawn = i === drawn - 1;
      const instIdx = isLastDrawn && count > drawn ? startIdx1 + count - 1 : startIdx1 + i;
      list.push({
        instanceIndex: instIdx,
        clock: isLastDrawn && lastIsTail ? tailClock : uniformClock,
      });
    }
    return list;
  };

  if (!shouldSummarize) {
    // Exact 1:1 expansion (identical to full detail layout)
    let instCursor = 1;
    for (let l = 0; l < fullLanesCount; l++) {
      renderedLanes.push({
        drawnUnits: makeDrawnUnits(instCursor, unitsPerFullLane, false, unitsPerFullLane),
        repeatLanes: 1,
        actualUnitsPerLane: unitsPerFullLane,
        logicalLaneIndex: l,
      });
      instCursor += unitsPerFullLane;
    }
    if (tailLaneUnits > 0) {
      renderedLanes.push({
        drawnUnits: makeDrawnUnits(instCursor, tailLaneUnits, tailLaneHasUnderclocked, tailLaneUnits),
        repeatLanes: 1,
        actualUnitsPerLane: tailLaneUnits,
        logicalLaneIndex: fullLanesCount,
      });
      instCursor += tailLaneUnits;
    }
    if (extraSingleTailLane) {
      renderedLanes.push({
        drawnUnits: [{ instanceIndex: instCursor, clock: tailClock }],
        repeatLanes: 1,
        actualUnitsPerLane: 1,
        logicalLaneIndex: fullLanesCount + (tailLaneUnits > 0 ? 1 : 0),
      });
    }
  } else {
    // Mega-Factory Compact Summarization: render 1 representative full lane (×fullLanesCount) + unique tail lane if any
    if (fullLanesCount > 0) {
      renderedLanes.push({
        drawnUnits: makeDrawnUnits(
          1,
          unitsPerFullLane,
          false,
          MAX_DRAWN_UNITS_PER_COMPACT_LANE
        ),
        repeatLanes: fullLanesCount,
        actualUnitsPerLane: unitsPerFullLane,
        logicalLaneIndex: 0,
      });
    }
    const tailStart = fullLanesCount * unitsPerFullLane + 1;
    if (tailLaneUnits > 0) {
      renderedLanes.push({
        drawnUnits: makeDrawnUnits(
          tailStart,
          tailLaneUnits,
          tailLaneHasUnderclocked,
          MAX_DRAWN_UNITS_PER_COMPACT_LANE
        ),
        repeatLanes: 1,
        actualUnitsPerLane: tailLaneUnits,
        logicalLaneIndex: fullLanesCount,
      });
    }
    if (extraSingleTailLane) {
      renderedLanes.push({
        drawnUnits: [{ instanceIndex: buildCount, clock: tailClock }],
        repeatLanes: 1,
        actualUnitsPerLane: 1,
        logicalLaneIndex: fullLanesCount + (tailLaneUnits > 0 ? 1 : 0),
      });
    }
  }

  return renderedLanes;
}
