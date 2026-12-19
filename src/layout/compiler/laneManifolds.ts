import type { ItemForm, ProfileRecipe } from '../../types/profile';
import {
  buildBalancedMergerTree,
  buildBalancedSplitterTree,
  planBalancedMergerTree,
  planBalancedSplitterTree,
} from '../balancer';
import type { PlacedLogisticsKind, PlacedMachine } from '../types';
import { BUS_LANE_PITCH_X_M, LOGISTICS_SIZE_M, PIPE_JUNCTION_SIZE_M } from './constants';
import { addSynthLogistics, nextLogisticsId, pushConduit, type CompileContext } from './context';
import type { EndpointRef, ExpandedMachinePlan } from './types';

/** Per-lane inputs shared by the input & output manifold synthesizers. */
export interface LaneManifoldParams {
  recipe: ProfileRecipe;
  plan: ExpandedMachinePlan;
  machX: number;
  lanePlaced: PlacedMachine[];
  laneBottomY: number;
  laneBomScale: number;
  repeat: number;
  actualCount: number;
  drawnCount: number;
}

/**
 * Synthesize Input Manifolds (or Load-Balanced Splitter Trees for ANY lane count N) per input item
 * for one lane, registering each lane trunk entry point in `inputsByItem`.
 */
export function synthesizeLaneInputs(
  ctx: CompileContext,
  lane: LaneManifoldParams,
  inputsByItem: Map<string, EndpointRef[]>
): void {
  const { profile, options, placedLogistics, extras } = ctx;
  const { recipe, plan, machX, lanePlaced, laneBottomY, laneBomScale, repeat, actualCount, drawnCount } =
    lane;

  recipe.inputs.forEach((inp, inpIdx) => {
    const item = profile.items[inp.itemId];
    const form: ItemForm = item?.form ?? 'solid';
    const isSolid = form === 'solid';
    const logSize = isSolid ? LOGISTICS_SIZE_M : PIPE_JUNCTION_SIZE_M;
    const logKind: PlacedLogisticsKind = isSolid ? 'splitter' : 'pipe_junction';
    const busCenterX = machX - 4 - (plan.inputBandOffsetsX[inpIdx] ?? inpIdx * BUS_LANE_PITCH_X_M);

    const lanePorts = lanePlaced.map((pm) =>
      pm.ports.find((p) => p.direction === 'in' && p.itemId === inp.itemId)!
    );
    const totalLaneRate = lanePorts.reduce((acc, p) => acc + p.ratePerMin, 0);
    const logBefore = placedLogistics.length;
    const useBalancedInput = options.distributionMode === 'load_balanced' && isSolid;

    if (lanePorts.length === 1) {
      // Single machine in lane -> direct feed stub (no splitter needed!)
      const p0 = lanePorts[0];
      const entryX = busCenterX;
      pushConduit(
        ctx,
        inp.itemId,
        p0.ratePerMin,
        [
          { x: entryX, y: p0.y },
          { x: p0.x, y: p0.y },
        ],
        false,
        laneBomScale
      );
      if (!inputsByItem.has(inp.itemId)) inputsByItem.set(inp.itemId, []);
      inputsByItem.get(inp.itemId)!.push({
        x: entryX,
        y: p0.y,
        itemId: inp.itemId,
        form,
        ratePerMin: totalLaneRate,
      });
    } else if (useBalancedInput) {
      // True Load-Balanced 2/3 Splitter Tree for ANY N (with prime-count loopback merger when C > N!)
      const built = buildBalancedSplitterTree({
        targets: lanePorts.map((p) => ({ x: p.x, y: p.y, ratePerMin: p.ratePerMin })),
        itemId: inp.itemId,
        totalRatePerMin: totalLaneRate,
        rightmostColCenterX: busCenterX,
        loopbackY: laneBottomY + 2.2 + inpIdx * 1.6,
        cb: {
          addLogistics: (l) => {
            addSynthLogistics(ctx, l);
          },
          addBelt: (pts, rate, isLoop = false) => {
            pushConduit(ctx, inp.itemId, rate, pts, isLoop, laneBomScale);
          },
        },
      });
      if (!inputsByItem.has(inp.itemId)) inputsByItem.set(inp.itemId, []);
      inputsByItem.get(inp.itemId)!.push({
        x: built.entryPoint.x,
        y: built.entryPoint.y,
        itemId: inp.itemId,
        form,
        ratePerMin: totalLaneRate,
      });
    } else {
      // Standard Satisfactory Manifold: place Splitter / Pipe Junction in front of every machine (except last gets elbow or junction)
      let remainingRate = totalLaneRate;
      for (let k = 0; k < lanePorts.length; k++) {
        const p = lanePorts[k];
        const isLast = k === lanePorts.length - 1;
        if (!isLast || !isSolid) {
          placedLogistics.push({
            id: nextLogisticsId(ctx),
            kind: logKind,
            label: isSolid ? 'Manifold Splitter' : 'Pipe Junction',
            itemId: inp.itemId,
            x: busCenterX - logSize / 2,
            y: p.y - logSize / 2,
            widthM: logSize,
            heightM: logSize,
            throughputPerMin: remainingRate,
          });
          // Horizontal feed into machine port
          pushConduit(
            ctx,
            inp.itemId,
            p.ratePerMin,
            [
              { x: busCenterX + logSize / 2, y: p.y },
              { x: p.x, y: p.y },
            ],
            false,
            laneBomScale
          );
        } else {
          // Last solid machine takes the tail belt directly (saves 1 splitter just like in-game!)
          pushConduit(
            ctx,
            inp.itemId,
            p.ratePerMin,
            [
              { x: busCenterX, y: p.y },
              { x: p.x, y: p.y },
            ],
            false,
            laneBomScale
          );
        }

        // Vertical spine belt down to next machine in manifold
        if (!isLast) {
          const nextP = lanePorts[k + 1];
          const nextRem = Math.max(0, remainingRate - p.ratePerMin);
          const nextIsLast = k + 1 === lanePorts.length - 1;
          const endY = !nextIsLast || !isSolid ? nextP.y - logSize / 2 : nextP.y;
          pushConduit(
            ctx,
            inp.itemId,
            nextRem,
            [
              { x: busCenterX, y: p.y + logSize / 2 },
              { x: busCenterX, y: endY },
            ],
            false,
            laneBomScale
          );
          remainingRate = nextRem;
        }
      }

      // Lane trunk entry attaches into the first splitter's left side
      if (!inputsByItem.has(inp.itemId)) inputsByItem.set(inp.itemId, []);
      inputsByItem.get(inp.itemId)!.push({
        x: busCenterX - logSize / 2,
        y: lanePorts[0].y,
        itemId: inp.itemId,
        form,
        ratePerMin: totalLaneRate,
      });
    }

    // Account for exact 1:1 splitters/mergers/junctions in summarized lanes
    const placedHereSlice = placedLogistics.slice(logBefore);
    const placedSplittersHere = placedHereSlice.filter((l) => l.kind === 'splitter').length;
    const placedMergersHere = placedHereSlice.filter((l) => l.kind === 'merger').length;
    const placedHere = placedHereSlice.length;
    if (repeat > 1 || actualCount > drawnCount) {
      if (useBalancedInput) {
        const truePlan = planBalancedSplitterTree(actualCount);
        extras.splitters += Math.max(0, truePlan.splitterCount * repeat - placedSplittersHere);
        extras.mergers += Math.max(0, truePlan.mergerCount * repeat - placedMergersHere);
      } else {
        const truePerLane =
          actualCount === drawnCount
            ? placedHere
            : actualCount <= 1
              ? 0
              : isSolid
                ? actualCount - 1
                : actualCount;
        const extraLog = Math.max(0, truePerLane * repeat - placedHere);
        if (isSolid) extras.splitters += extraLog;
        else extras.pipeJunctions += extraLog;
      }
    }
  });
}

/**
 * Synthesize Output Merger Manifolds (or Load-Balanced Merger Trees) per output item for one lane,
 * registering each lane trunk exit point in `outputsByItem`.
 */
export function synthesizeLaneOutputs(
  ctx: CompileContext,
  lane: LaneManifoldParams,
  outputsByItem: Map<string, EndpointRef[]>
): void {
  const { profile, options, placedLogistics, extras } = ctx;
  const { recipe, plan, machX, lanePlaced, laneBomScale, repeat, actualCount, drawnCount } = lane;

  recipe.outputs.forEach((out, outIdx) => {
    const item = profile.items[out.itemId];
    const form: ItemForm = item?.form ?? 'solid';
    const isSolid = form === 'solid';
    const logSize = isSolid ? LOGISTICS_SIZE_M : PIPE_JUNCTION_SIZE_M;
    const logKind: PlacedLogisticsKind = isSolid ? 'merger' : 'pipe_junction';
    const busCenterX =
      machX + plan.lengthM + 4 + (plan.outputBandOffsetsX[outIdx] ?? outIdx * BUS_LANE_PITCH_X_M);

    const lanePorts = lanePlaced.map((pm) =>
      pm.ports.find((p) => p.direction === 'out' && p.itemId === out.itemId)!
    );
    const totalLaneRate = lanePorts.reduce((acc, p) => acc + p.ratePerMin, 0);
    const logBefore = placedLogistics.length;
    const useBalancedOutput = options.distributionMode === 'load_balanced' && isSolid;

    if (lanePorts.length === 1) {
      const p0 = lanePorts[0];
      pushConduit(
        ctx,
        out.itemId,
        p0.ratePerMin,
        [
          { x: p0.x, y: p0.y },
          { x: busCenterX, y: p0.y },
        ],
        false,
        laneBomScale
      );
      if (!outputsByItem.has(out.itemId)) outputsByItem.set(out.itemId, []);
      outputsByItem.get(out.itemId)!.push({
        x: busCenterX,
        y: p0.y,
        itemId: out.itemId,
        form,
        ratePerMin: totalLaneRate,
      });
    } else if (useBalancedOutput) {
      // Mirrored Load-Balanced 2/3 Merger Tree for ANY N!
      const built = buildBalancedMergerTree({
        sources: lanePorts.map((p) => ({ x: p.x, y: p.y, ratePerMin: p.ratePerMin })),
        itemId: out.itemId,
        leftmostColCenterX: busCenterX,
        cb: {
          addLogistics: (l) => {
            addSynthLogistics(ctx, l);
          },
          addBelt: (pts, rate, isLoop = false) => {
            pushConduit(ctx, out.itemId, rate, pts, isLoop, laneBomScale);
          },
        },
      });
      if (!outputsByItem.has(out.itemId)) outputsByItem.set(out.itemId, []);
      outputsByItem.get(out.itemId)!.push({
        x: built.exitPoint.x,
        y: built.exitPoint.y,
        itemId: out.itemId,
        form,
        ratePerMin: totalLaneRate,
      });
    } else {
      let cumulativeRate = 0;
      for (let k = 0; k < lanePorts.length; k++) {
        const p = lanePorts[k];
        cumulativeRate += p.ratePerMin;
        const isFirst = k === 0;
        if (!isFirst || !isSolid) {
          placedLogistics.push({
            id: nextLogisticsId(ctx),
            kind: logKind,
            label: isSolid ? 'Output Merger' : 'Pipe Junction',
            itemId: out.itemId,
            x: busCenterX - logSize / 2,
            y: p.y - logSize / 2,
            widthM: logSize,
            heightM: logSize,
            throughputPerMin: cumulativeRate,
          });
          pushConduit(
            ctx,
            out.itemId,
            p.ratePerMin,
            [
              { x: p.x, y: p.y },
              { x: busCenterX - logSize / 2, y: p.y },
            ],
            false,
            laneBomScale
          );
        } else {
          // First solid machine feeds straight into the second merger (saves 1 merger!)
          pushConduit(
            ctx,
            out.itemId,
            p.ratePerMin,
            [
              { x: p.x, y: p.y },
              { x: busCenterX, y: p.y },
            ],
            false,
            laneBomScale
          );
        }

        if (k < lanePorts.length - 1) {
          const nextP = lanePorts[k + 1];
          const startY = !isFirst || !isSolid ? p.y + logSize / 2 : p.y;
          pushConduit(
            ctx,
            out.itemId,
            cumulativeRate,
            [
              { x: busCenterX, y: startY },
              { x: busCenterX, y: nextP.y - logSize / 2 },
            ],
            false,
            laneBomScale
          );
        }
      }

      const lastP = lanePorts[lanePorts.length - 1];
      if (!outputsByItem.has(out.itemId)) outputsByItem.set(out.itemId, []);
      outputsByItem.get(out.itemId)!.push({
        x: busCenterX + logSize / 2,
        y: lastP.y,
        itemId: out.itemId,
        form,
        ratePerMin: totalLaneRate,
      });
    }

    // Account for exact 1:1 mergers/junctions in summarized lanes
    const placedHere = placedLogistics.length - logBefore;
    if (repeat > 1 || actualCount > drawnCount) {
      if (useBalancedOutput) {
        const truePlan = planBalancedMergerTree(actualCount);
        extras.mergers += Math.max(0, truePlan.mergerCount * repeat - placedHere);
      } else {
        const truePerLane =
          actualCount === drawnCount
            ? placedHere
            : actualCount <= 1
              ? 0
              : isSolid
                ? actualCount - 1
                : actualCount;
        const extraLog = Math.max(0, truePerLane * repeat - placedHere);
        if (isSolid) extras.mergers += extraLog;
        else extras.pipeJunctions += extraLog;
      }
    }
  });
}
