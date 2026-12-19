import type { FactoryEdge } from '../../types/graph';
import type { ItemForm } from '../../types/profile';
import { snapRational } from '../../solver/rational';
import { balancedTransferPeakBeltRate, buildBalancedCorridorTransfer } from '../balancer';
import type { PlacedLogisticsKind } from '../types';
import { EPS, FOUNDATION_M, LOGISTICS_SIZE_M, PIPE_JUNCTION_SIZE_M } from './constants';
import { addSynthLogistics, nextLogisticsId, pushConduit, type CompileContext } from './context';
import type { EndpointRef, PlacedNodeAnchor } from './types';

export interface CorridorRoutingInput {
  edges: FactoryEdge[];
  anchors: Map<string, PlacedNodeAnchor>;
  stageRightX: Map<number, number>;
  loopbackEdgeIds: Set<string>;
}

/** Per-edge routing state for one forward inter-stage connection. */
interface ForwardEdgeRoute {
  edge: FactoryEdge;
  isSolid: boolean;
  displayRate: number;
  srcEndpoints: EndpointRef[];
  tgtEndpoints: EndpointRef[];
  /** Corridor tracking key (source stage). */
  trackKey: number;
  baseTrack: number;
  corridorStartX: number;
  curCorridorX: number;
}

/** Route Inter-Stage Trunks & Cyclic Loopbacks! */
export function routeCorridors(ctx: CompileContext, input: CorridorRoutingInput): void {
  const { profile, solverResult, options, warnings, maxBeltTier, maxPipeTier } = ctx;
  const { edges, anchors, stageRightX, loopbackEdgeIds } = input;
  const corridorTrackCounter = new Map<number, number>();
  const corridorNextX = new Map<number, number>();
  let loopbackTrackIdx = 0;

  for (const edge of edges) {
    const srcAnchor = anchors.get(edge.source);
    const tgtAnchor = anchors.get(edge.target);
    if (!srcAnchor || !tgtAnchor) continue;

    const item = profile.items[edge.itemId];
    const form: ItemForm = item?.form ?? 'solid';
    const isSolid = form === 'solid';
    const maxCap = isSolid ? maxBeltTier.ratePerMin : maxPipeTier.ratePerMin;
    const solvedFlow = solverResult?.edges[edge.id]?.flowPerMin ?? 0;
    const nominalFlow = solverResult?.edges[edge.id]?.nominalPerMin ?? solvedFlow;
    const displayRate = solvedFlow > EPS ? solvedFlow : nominalFlow;

    const srcEndpoints =
      srcAnchor.outputsByItem.get(edge.itemId) ??
      (srcAnchor.genericOut.length > 0 ? srcAnchor.genericOut : []);
    const tgtEndpoints =
      tgtAnchor.inputsByItem.get(edge.itemId) ??
      (tgtAnchor.genericIn.length > 0 ? tgtAnchor.genericIn : []);

    if (srcEndpoints.length === 0 || tgtEndpoints.length === 0) continue;

    const isLoopback = loopbackEdgeIds.has(edge.id) || tgtAnchor.stage <= srcAnchor.stage;

    if (isLoopback) {
      // Route loopback cleanly along Top Return Bus above all machines!
      const sEp = srcEndpoints[0];
      const tEp = tgtEndpoints[0];
      const laneY = FOUNDATION_M + 3 + loopbackTrackIdx * 4.5;
      loopbackTrackIdx++;
      pushConduit(
        ctx,
        edge.itemId,
        displayRate,
        [
          { x: sEp.x, y: sEp.y },
          { x: sEp.x + 3, y: sEp.y },
          { x: sEp.x + 3, y: laneY },
          { x: tEp.x - 3, y: laneY },
          { x: tEp.x - 3, y: tEp.y },
          { x: tEp.x, y: tEp.y },
        ],
        true
      );
      continue;
    }

    // Forward inter-stage connection: match parallel lanes 1:1 when counts match,
    // or insert balanced 1->N / M->1 / M->N balancers (or Manifold bus splitters/mergers)!
    const pairCount = Math.max(srcEndpoints.length, tgtEndpoints.length);
    const totalLinesNeeded =
      displayRate > EPS ? Math.max(pairCount, Math.ceil((displayRate - 1e-5) / maxCap)) : pairCount;

    const trackKey = srcAnchor.stage;
    const baseTrack = corridorTrackCounter.get(trackKey) ?? 0;
    const corridorStartX = stageRightX.get(srcAnchor.stage) ?? srcAnchor.x2;
    const curCorridorX = corridorNextX.get(trackKey) ?? corridorStartX + 3;
    const route: ForwardEdgeRoute = {
      edge,
      isSolid,
      displayRate,
      srcEndpoints,
      tgtEndpoints,
      trackKey,
      baseTrack,
      corridorStartX,
      curCorridorX,
    };

    const canUseBalancedCorridorShape =
      options.distributionMode === 'load_balanced' &&
      isSolid &&
      srcEndpoints.length !== tgtEndpoints.length &&
      !(srcEndpoints.length > 1 && tgtEndpoints.length === 1 && displayRate > maxCap + 1e-3);
    const balancedPeak = canUseBalancedCorridorShape
      ? balancedTransferPeakBeltRate(srcEndpoints.length, tgtEndpoints.length, displayRate)
      : 0;
    const canUseBalancedCorridor =
      canUseBalancedCorridorShape &&
      balancedPeak <= Math.max(maxCap, displayRate / Math.max(1, srcEndpoints.length)) + 1e-3;
    if (canUseBalancedCorridorShape && !canUseBalancedCorridor) {
      warnings.push({
        id: `warn_balancer_fallback_${edge.id}`,
        code: 'BALANCER_FALLBACK_MANIFOLD',
        severity: 'warning',
        message: `${item?.name ?? edge.itemId}: a balanced ${srcEndpoints.length}→${tgtEndpoints.length} corridor would load one belt to ${snapRational(balancedPeak).formatted}/min (> ${maxBeltTier.name} ${maxCap}/min); using a bus manifold instead.`,
      });
    }

    if (canUseBalancedCorridor) {
      // Full Load-Balanced Inter-Stage Transfer: 1->N Splitter Tree, M->1 Merger Tree, or M->N Cross-Balancer!
      const built = buildBalancedCorridorTransfer({
        sources: srcEndpoints.map((ep) => ({
          x: ep.x,
          y: ep.y,
          ratePerMin: ep.ratePerMin > EPS ? ep.ratePerMin : displayRate / srcEndpoints.length,
        })),
        targets: tgtEndpoints.map((ep) => ({
          x: ep.x,
          y: ep.y,
          ratePerMin: ep.ratePerMin > EPS ? ep.ratePerMin : displayRate / tgtEndpoints.length,
        })),
        itemId: edge.itemId,
        totalRatePerMin: displayRate,
        startX: curCorridorX,
        cb: {
          addLogistics: (l) => {
            addSynthLogistics(ctx, l);
          },
          addBelt: (pts, rate, isLoop = false) => {
            pushConduit(ctx, edge.itemId, rate, pts, isLoop);
          },
        },
      });
      corridorNextX.set(trackKey, built.endX + 4);
      corridorTrackCounter.set(trackKey, baseTrack + 2);
    } else if (srcEndpoints.length === 1 && tgtEndpoints.length > 1) {
      // 1 upstream trunk fanning into multiple downstream manifold lanes -> insert Branch Splitter(s) in corridor!
      const splitX = Math.max(curCorridorX + 2, corridorStartX + 4 + baseTrack * 6);
      corridorTrackCounter.set(trackKey, baseTrack + 1);
      corridorNextX.set(trackKey, Math.max(curCorridorX, splitX + 5));
      routeBusSplitter(ctx, route, splitX);
    } else if (srcEndpoints.length > 1 && tgtEndpoints.length === 1 && displayRate <= maxCap + 1e-3) {
      // Multiple upstream lanes merging cleanly into 1 downstream lane (fits within maxCap!) -> insert Bus Merger
      const mergeX = Math.max(curCorridorX + 2, corridorStartX + 4 + baseTrack * 6);
      corridorTrackCounter.set(trackKey, baseTrack + 1);
      corridorNextX.set(trackKey, Math.max(curCorridorX, mergeX + 5));
      routeBusMerger(ctx, route, mergeX);
    } else {
      // Direct parallel lane-to-lane trunks (splitting into `totalLinesNeeded` parallel belts if exceeding maxCap)
      // In mega-factory compact mode, cap drawn parallel corridor belts per edge to 2 representative lines while scaling BOM meters!
      const drawnLines =
        options.megaFactoryCompact && totalLinesNeeded > 4
          ? Math.min(totalLinesNeeded, Math.max(pairCount, 2))
          : totalLinesNeeded;
      const maxTrackX = routeParallelTrunks(ctx, route, drawnLines, totalLinesNeeded);
      corridorNextX.set(trackKey, Math.max(curCorridorX, maxTrackX + 4));
      corridorTrackCounter.set(trackKey, baseTrack + drawnLines);
    }
  }
}

/** Place distribution splitter/junctions along the corridor aligned with each target lane. */
function routeBusSplitter(ctx: CompileContext, route: ForwardEdgeRoute, splitX: number): void {
  const { edge, isSolid, displayRate, srcEndpoints, tgtEndpoints } = route;
  const sEp = srcEndpoints[0];
  const logKind: PlacedLogisticsKind = isSolid ? 'splitter' : 'pipe_junction';
  const sz = isSolid ? LOGISTICS_SIZE_M : PIPE_JUNCTION_SIZE_M;

  let rem = displayRate;
  pushConduit(ctx, edge.itemId, displayRate, [
    { x: sEp.x, y: sEp.y },
    { x: splitX - sz / 2, y: sEp.y },
  ]);
  const sortedTargets = [...tgtEndpoints].sort((a, b) => a.y - b.y);
  const firstY = sortedTargets[0].y;
  if (Math.abs(sEp.y - firstY) > 0.5) {
    pushConduit(ctx, edge.itemId, displayRate, [
      { x: splitX, y: sEp.y },
      { x: splitX, y: firstY },
    ]);
  }

  for (let i = 0; i < sortedTargets.length; i++) {
    const tEp = sortedTargets[i];
    const laneShare = tEp.ratePerMin > EPS ? Math.min(rem, tEp.ratePerMin) : displayRate / sortedTargets.length;
    if (i < sortedTargets.length - 1 || !isSolid) {
      ctx.placedLogistics.push({
        id: nextLogisticsId(ctx),
        kind: logKind,
        label: isSolid ? 'Bus Splitter' : 'Pipe Junction',
        itemId: edge.itemId,
        x: splitX - sz / 2,
        y: tEp.y - sz / 2,
        widthM: sz,
        heightM: sz,
        throughputPerMin: rem,
      });
      pushConduit(ctx, edge.itemId, laneShare, [
        { x: splitX + sz / 2, y: tEp.y },
        { x: tEp.x, y: tEp.y },
      ]);
    } else {
      pushConduit(ctx, edge.itemId, laneShare, [
        { x: splitX, y: tEp.y },
        { x: tEp.x, y: tEp.y },
      ]);
    }
    if (i < sortedTargets.length - 1) {
      const nextRem = Math.max(0, rem - laneShare);
      pushConduit(ctx, edge.itemId, nextRem, [
        { x: splitX, y: tEp.y + sz / 2 },
        { x: splitX, y: sortedTargets[i + 1].y - (i + 1 < sortedTargets.length - 1 || !isSolid ? sz / 2 : 0) },
      ]);
      rem = nextRem;
    }
  }
}

/** Single Bus Merger collecting every upstream lane into the one downstream lane. */
function routeBusMerger(ctx: CompileContext, route: ForwardEdgeRoute, mergeX: number): void {
  const { edge, isSolid, displayRate, srcEndpoints, tgtEndpoints } = route;
  const tEp = tgtEndpoints[0];
  const logKind: PlacedLogisticsKind = isSolid ? 'merger' : 'pipe_junction';
  const sz = isSolid ? LOGISTICS_SIZE_M : PIPE_JUNCTION_SIZE_M;

  ctx.placedLogistics.push({
    id: nextLogisticsId(ctx),
    kind: logKind,
    label: isSolid ? 'Bus Merger' : 'Pipe Junction',
    itemId: edge.itemId,
    x: mergeX - sz / 2,
    y: tEp.y - sz / 2,
    widthM: sz,
    heightM: sz,
    throughputPerMin: displayRate,
  });
  for (const sEp of srcEndpoints) {
    const share = sEp.ratePerMin > EPS ? sEp.ratePerMin : displayRate / srcEndpoints.length;
    pushConduit(ctx, edge.itemId, share, [
      { x: sEp.x, y: sEp.y },
      { x: mergeX - sz / 2 - 2, y: sEp.y },
      { x: mergeX - sz / 2 - 2, y: tEp.y },
      { x: mergeX - sz / 2, y: tEp.y },
    ]);
  }
  pushConduit(ctx, edge.itemId, displayRate, [
    { x: mergeX + sz / 2, y: tEp.y },
    { x: tEp.x, y: tEp.y },
  ]);
}

/** Direct parallel lane-to-lane trunks; returns the right-most corridor track X used. */
function routeParallelTrunks(
  ctx: CompileContext,
  route: ForwardEdgeRoute,
  drawnLines: number,
  totalLinesNeeded: number
): number {
  const { edge, displayRate, srcEndpoints, tgtEndpoints, baseTrack, corridorStartX, curCorridorX } =
    route;
  const lineBomScale = totalLinesNeeded / Math.max(1, drawnLines);

  let maxTrackX = curCorridorX;
  for (let i = 0; i < drawnLines; i++) {
    const sEp = srcEndpoints[i % srcEndpoints.length];
    const tEp = tgtEndpoints[i % tgtEndpoints.length];
    const trackX = Math.max(curCorridorX + i * 3, corridorStartX + 3 + (baseTrack + i) * 3);
    maxTrackX = Math.max(maxTrackX, trackX);
    const perLineRate = displayRate / totalLinesNeeded;
    const yOff = drawnLines > srcEndpoints.length ? (i - (drawnLines - 1) / 2) * 1.6 : 0;
    pushConduit(
      ctx,
      edge.itemId,
      perLineRate,
      [
        { x: sEp.x, y: sEp.y + yOff },
        { x: trackX, y: sEp.y + yOff },
        { x: trackX, y: tEp.y + yOff },
        { x: tEp.x, y: tEp.y + yOff },
      ],
      false,
      lineBomScale
    );
  }
  return maxTrackX;
}
