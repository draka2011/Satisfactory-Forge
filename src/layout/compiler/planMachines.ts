import type { FactoryNode, MachineNode } from '../../types/graph';
import type { ProfileMachine, ProfileRecipe } from '../../types/profile';
import { roundUpAndUnderclock } from '../../utils/overclock';
import { clampOverclock, resolveEffectiveMachine } from '../../utils/effectiveMachine';
import {
  measureBalancedInputBandWidthM,
  measureBalancedOutputBandWidthM,
  planBalancedSplitterTree,
} from '../balancer';
import {
  BANNER_HEIGHT_M,
  BUS_LANE_PITCH_X_M,
  COMPACT_BANK_LANE_THRESHOLD,
  COMPACT_BANK_UNIT_THRESHOLD,
  EPS,
  LANE_GAP_Y_M,
  MACHINE_GAP_Y_M,
} from './constants';
import type { CompileContext } from './context';
import { buildRenderedLanes, computeLaneCapacity, splitIntoLanes } from './laneMath';
import type { ExpandedMachinePlan, RenderedLaneSpec } from './types';

export interface MachinePlanningResult {
  machinePlans: Map<string, ExpandedMachinePlan>;
  totalPhysicalMachines: number;
  summarizedBankCount: number;
}

interface PlanningTally {
  hasIdleOrDeadlocked: boolean;
  totalPhysicalMachines: number;
  summarizedBankCount: number;
}

/**
 * Pre-compute each machine node's physical expansion plan (count, clocks, lane chunking based on
 * beltCap / pipeCap, bus band offsets and block footprint), then emit bank-level summary warnings.
 */
export function planMachines(ctx: CompileContext, nodes: FactoryNode[]): MachinePlanningResult {
  const machinePlans = new Map<string, ExpandedMachinePlan>();
  const tally: PlanningTally = {
    hasIdleOrDeadlocked: false,
    totalPhysicalMachines: 0,
    summarizedBankCount: 0,
  };

  for (const n of nodes) {
    if (n.kind !== 'machine') continue;
    const plan = planMachineNode(ctx, n, tally);
    if (plan) machinePlans.set(n.id, plan);
  }

  const { summarizedBankCount, totalPhysicalMachines } = tally;
  if (summarizedBankCount > 0) {
    ctx.warnings.push({
      id: 'warn_mega_compact',
      code: 'MEGA_FACTORY_COMPACT',
      severity: 'info',
      message: `Mega-Factory Compact Mode: ${summarizedBankCount} large bank${
        summarizedBankCount > 1 ? 's' : ''
      } summarized as representative manifold lanes (${totalPhysicalMachines.toLocaleString()} total physical machines counted in BOM).`,
    });
  }

  if (tally.hasIdleOrDeadlocked) {
    ctx.warnings.push({
      id: 'warn_idle_deadlock',
      code: 'IDLE_OR_DEADLOCKED',
      severity: 'info',
      message:
        'Some buildings are idle or deadlocked in the Flow Simulator. Switch to Flow View to resolve bottlenecks.',
    });
  }

  return { machinePlans, totalPhysicalMachines, summarizedBankCount };
}

function planMachineNode(
  ctx: CompileContext,
  n: MachineNode,
  tally: PlanningTally
): ExpandedMachinePlan | null {
  const { profile, options, constraints, solverResult } = ctx;
  const eff = resolveEffectiveMachine(n, profile, constraints);
  if (!eff) return null;
  const { recipe, machine: mach } = eff;

  const solved = solverResult?.nodes[n.id];
  const status = solved?.status ?? 'ok';
  if (status === 'deadlocked' || status === 'backed_up' || status === 'idle') {
    tally.hasIdleOrDeadlocked = true;
  }

  const effectiveCount =
    n.autoScale && solved?.computedMachineCount !== undefined
      ? solved.computedMachineCount
      : eff.machineCount;

  if (!options.includeIdleMachines && (effectiveCount <= EPS || status === 'idle')) {
    return null;
  }

  const buildCount = Math.max(1, Math.ceil(Math.max(EPS, effectiveCount) - 1e-6));
  tally.totalPhysicalMachines += buildCount;
  const baseOc = eff.clock;

  // Determine O(1) clock profile (avoids allocating 30,000+ clock entries for megabases!)
  let uniformClock = baseOc;
  let hasUnderclockedTail = false;
  let tailClock = baseOc;
  if (options.clockMode === 'balanced_even') {
    const balanced = roundUpAndUnderclock(Math.max(EPS, effectiveCount), baseOc, constraints);
    uniformClock = balanced.overclock;
    tailClock = balanced.overclock;
  } else if (!constraints?.noUnderclocking) {
    const fullUnits = Math.floor(Math.max(EPS, effectiveCount) + 1e-6);
    const frac = Math.max(0, effectiveCount - fullUnits);
    if (buildCount > fullUnits && frac > 1e-4) {
      hasUnderclockedTail = true;
      tailClock = clampOverclock(Math.round(baseOc * frac * 10000) / 10000, constraints);
    }
  }
  const peakClock = uniformClock;

  const inserted = eff.somersloops;
  // Combined Somersloop x node-purity output multiplier (resolved once in effectiveMachine.ts)
  const sloopOutMult = eff.outputMult;
  const peakOutMult = eff.peakOutputMult;

  // Determine max machines per manifold lane based on highest selected Belt & Pipe tiers!
  const capacity = computeLaneCapacity(
    ctx,
    n,
    recipe,
    mach,
    buildCount,
    peakClock,
    sloopOutMult,
    peakOutMult
  );
  const split = splitIntoLanes(buildCount, hasUnderclockedTail, peakClock, tailClock, capacity);
  const { totalLogicalLanes } = split;

  const shouldSummarize =
    options.megaFactoryCompact &&
    (totalLogicalLanes > COMPACT_BANK_LANE_THRESHOLD ||
      buildCount > COMPACT_BANK_UNIT_THRESHOLD);

  if (shouldSummarize) tally.summarizedBankCount++;
  const renderedLanes = buildRenderedLanes(
    split,
    capacity.unitsPerFullLane,
    buildCount,
    uniformClock,
    tailClock,
    shouldSummarize
  );

  const fp = mach.footprint ?? { widthM: 10, lengthM: 14 };
  const geom = measureBankGeometry(ctx, recipe, mach, renderedLanes, shouldSummarize);

  return {
    node: n,
    machineId: mach.id,
    machineName: mach.name,
    recipeName: recipe.name,
    icon: mach.icon,
    widthM: fp.widthM,
    lengthM: fp.lengthM,
    somersloops: inserted,
    sloopOutMult,
    totalBuildCount: buildCount,
    totalLogicalLanes,
    renderedLanes,
    isSummarized: shouldSummarize,
    inputBandOffsetsX: geom.inputBandOffsetsX,
    outputBandOffsetsX: geom.outputBandOffsetsX,
    laneGapY: geom.laneGapY,
    inputBusDepthX: geom.inputBusDepthX,
    outputBusDepthX: geom.outputBusDepthX,
    totalWidthX: geom.totalWidthX,
    totalHeightY: geom.totalHeightY,
    status,
  };
}

interface BankGeometry {
  inputBandOffsetsX: number[];
  outputBandOffsetsX: number[];
  laneGapY: number;
  inputBusDepthX: number;
  outputBusDepthX: number;
  totalWidthX: number;
  totalHeightY: number;
}

/**
 * Computes exact non-overlapping X band offsets for every input & output item, lane aisle gaps
 * (incl. prime-balancer loopback clearance) and the bank block footprint. Accumulates the hidden
 * full-scale foundation area of summarized lanes into `ctx.extras`.
 */
function measureBankGeometry(
  ctx: CompileContext,
  recipe: ProfileRecipe,
  mach: ProfileMachine,
  renderedLanes: RenderedLaneSpec[],
  shouldSummarize: boolean
): BankGeometry {
  const { profile, options } = ctx;
  const fp = mach.footprint ?? { widthM: 10, lengthM: 14 };
  const maxDrawnPerLane = renderedLanes.reduce(
    (mx, l) => Math.max(mx, l.drawnUnits.length),
    1
  );
  const isBalancedMode = options.distributionMode === 'load_balanced';

  // Compute exact non-overlapping X band offsets for every input & output item
  const inputBandOffsetsX: number[] = [];
  let inputOffsetCursor = 0;
  let maxLoopbackCount = 0;
  let solidInputCount = 0;
  for (const inp of recipe.inputs) {
    inputBandOffsetsX.push(inputOffsetCursor);
    const isSolid = (profile.items[inp.itemId]?.form ?? 'solid') === 'solid';
    if (isBalancedMode && isSolid && maxDrawnPerLane >= 2) {
      solidInputCount++;
      const sp = planBalancedSplitterTree(maxDrawnPerLane);
      if (sp.loopbackCount > maxLoopbackCount) maxLoopbackCount = sp.loopbackCount;
      inputOffsetCursor += measureBalancedInputBandWidthM(maxDrawnPerLane);
    } else {
      inputOffsetCursor += BUS_LANE_PITCH_X_M;
    }
  }
  const inputBusDepthX = recipe.inputs.length > 0 ? inputOffsetCursor + 4 : 2;

  const outputBandOffsetsX: number[] = [];
  let outputOffsetCursor = 0;
  for (const out of recipe.outputs) {
    outputBandOffsetsX.push(outputOffsetCursor);
    const isSolid = (profile.items[out.itemId]?.form ?? 'solid') === 'solid';
    if (isBalancedMode && isSolid && maxDrawnPerLane >= 2) {
      outputOffsetCursor += measureBalancedOutputBandWidthM(maxDrawnPerLane);
    } else {
      outputOffsetCursor += BUS_LANE_PITCH_X_M;
    }
  }
  const outputBusDepthX = recipe.outputs.length > 0 ? outputOffsetCursor + 4 : 2;

  // Extra aisle clearance when prime-balancer feedback loopback belts/mergers run under lanes
  const extraLoopbackAisleY =
    maxLoopbackCount >= 3
      ? maxLoopbackCount * 5.5 + 4
      : maxLoopbackCount > 0
        ? Math.max(0, solidInputCount * 2 + 2)
        : 0;
  const laneGapY = LANE_GAP_Y_M + extraLoopbackAisleY;

  const totalWidthX = inputBusDepthX + fp.lengthM + outputBusDepthX;
  const bannerOverheadY = shouldSummarize ? BANNER_HEIGHT_M + 1.5 : 0;
  const laneHeights = renderedLanes.map(
    (lane) =>
      lane.drawnUnits.length * fp.widthM +
      Math.max(0, lane.drawnUnits.length - 1) * MACHINE_GAP_Y_M
  );
  const totalHeightY =
    bannerOverheadY +
    laneHeights.reduce((a, b) => a + b, 0) +
    Math.max(0, renderedLanes.length - 1) * laneGapY +
    extraLoopbackAisleY;

  // Accumulate true 1:1 full-scale foundation area for omitted parallel lanes & omitted units in capped lanes
  if (shouldSummarize) {
    for (const rl of renderedLanes) {
      const fullSingleLaneH =
        rl.actualUnitsPerLane * fp.widthM +
        Math.max(0, rl.actualUnitsPerLane - 1) * MACHINE_GAP_Y_M;
      const drawnSingleLaneH =
        rl.drawnUnits.length * fp.widthM +
        Math.max(0, rl.drawnUnits.length - 1) * MACHINE_GAP_Y_M;
      const omittedUnitsH = Math.max(0, fullSingleLaneH - drawnSingleLaneH);
      const omittedLanesH = Math.max(0, rl.repeatLanes - 1) * (fullSingleLaneH + LANE_GAP_Y_M);
      ctx.extras.fullScaleAreaM2 += (omittedUnitsH + omittedLanesH) * totalWidthX;
    }
  }

  return {
    inputBandOffsetsX,
    outputBandOffsetsX,
    laneGapY,
    inputBusDepthX,
    outputBusDepthX,
    totalWidthX,
    totalHeightY,
  };
}
