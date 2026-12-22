import type {
  FactoryEdge,
  FactoryNode,
  MachineNode,
  RateSplitterNode,
  SinkNode,
  SourceNode,
} from '../../types/graph';
import { getProfileAwesomeSinkName, type ItemForm } from '../../types/profile';
import { measureBalancedCorridorWidthM } from '../balancer';
import type { PlacedLogisticsKind } from '../types';
import {
  BLOCK_GAP_Y_M,
  FOUNDATION_M,
  LOGISTICS_SIZE_M,
  PIPE_JUNCTION_SIZE_M,
} from './constants';
import type { CompileContext } from './context';
import { placeMachineBank } from './placeMachineBank';
import type { EndpointRef, ExpandedMachinePlan, PlacedNodeAnchor } from './types';

export interface StagePlacementInput {
  nodesByStage: FactoryNode[][];
  stageCount: number;
  edges: FactoryEdge[];
  loopbackEdgeIds: Set<string>;
  machinePlans: Map<string, ExpandedMachinePlan>;
}

export interface StagePlacementResult {
  anchors: Map<string, PlacedNodeAnchor>;
  /** Right edge X of each stage column (start of its outgoing bus corridor). */
  stageRightX: Map<number, number>;
}

type PlacedResult = { anchor: PlacedNodeAnchor; nextCursorY: number };
type ExplicitLogisticsNode = Exclude<FactoryNode, MachineNode | SourceNode | SinkNode>;

/** Place stages Left -> Right with dedicated inter-stage bus corridors. */
export function placeStages(ctx: CompileContext, input: StagePlacementInput): StagePlacementResult {
  const { profile } = ctx;
  const { nodesByStage, stageCount, machinePlans, loopbackEdgeIds } = input;

  // Reserve space at top for any cyclic loopback return bus lanes
  const loopbackCount = loopbackEdgeIds.size;
  const topMarginM = FOUNDATION_M + (loopbackCount > 0 ? loopbackCount * 5 + 8 : 0);

  const anchors = new Map<string, PlacedNodeAnchor>();
  const stageRightX = new Map<number, number>();
  let cursorX = FOUNDATION_M;

  for (let st = 0; st < stageCount; st++) {
    const stageNodes = nodesByStage[st];
    if (stageNodes.length === 0) continue;

    // Determine widest block in this stage (along X)
    let stageWidthX = 12;
    for (const n of stageNodes) {
      if (n.kind === 'machine') {
        const plan = machinePlans.get(n.id);
        if (plan) stageWidthX = Math.max(stageWidthX, plan.totalWidthX);
      } else if (n.kind === 'sink') {
        const sk = n as SinkNode;
        const m = sk.machineId ? profile.machines[sk.machineId] : undefined;
        const len = m?.footprint?.lengthM ?? (sk.sinkMode === 'awesome' ? 13 : 10);
        stageWidthX = Math.max(stageWidthX, len + 8);
      } else if (n.kind === 'source') {
        stageWidthX = Math.max(stageWidthX, 10);
      } else {
        stageWidthX = Math.max(stageWidthX, 10);
      }
    }

    let cursorY = topMarginM;

    for (const n of stageNodes) {
      let placed: PlacedResult;
      if (n.kind === 'machine') {
        const plan = machinePlans.get(n.id);
        if (!plan) continue;
        placed = placeMachineBank(ctx, plan, st, cursorX, cursorY);
      } else if (n.kind === 'source') {
        placed = placeSourceNode(ctx, n as SourceNode, st, cursorX, cursorY);
      } else if (n.kind === 'sink') {
        placed = placeSinkNode(ctx, n as SinkNode, st, cursorX, cursorY);
      } else {
        placed = placeExplicitLogisticsNode(ctx, n, st, cursorX, cursorY);
      }
      anchors.set(n.id, placed.anchor);
      cursorY = placed.nextCursorY;
    }

    // Reserve dedicated inter-stage bus corridor width proportional to outgoing forward edges from this stage
    stageRightX.set(st, cursorX + stageWidthX);
    cursorX += stageWidthX + measureCorridorWidth(ctx, input, stageNodes);
  }

  return { anchors, stageRightX };
}

function measureCorridorWidth(
  ctx: CompileContext,
  input: StagePlacementInput,
  stageNodes: FactoryNode[]
): number {
  const { profile, options } = ctx;
  const { edges, loopbackEdgeIds, machinePlans } = input;
  const stageNodeIds = new Set(stageNodes.map((n) => n.id));
  const outgoingEdges = edges.filter(
    (e) => !loopbackEdgeIds.has(e.id) && stageNodeIds.has(e.source)
  );
  let corridorW = Math.max(16, outgoingEdges.length * 7 + 10);
  if (options.distributionMode === 'load_balanced') {
    let balancedCorridorNeed = 8;
    for (const e of outgoingEdges) {
      const isSolidEdge = (profile.items[e.itemId]?.form ?? 'solid') === 'solid';
      if (!isSolidEdge) {
        balancedCorridorNeed += 7;
        continue;
      }
      const srcPlan = machinePlans.get(e.source);
      const tgtPlan = machinePlans.get(e.target);
      const srcLanes = srcPlan ? Math.max(1, srcPlan.renderedLanes.length) : 1;
      const tgtLanes = tgtPlan ? Math.max(1, tgtPlan.renderedLanes.length) : 1;
      balancedCorridorNeed +=
        srcLanes !== tgtLanes ? measureBalancedCorridorWidthM(srcLanes, tgtLanes) + 4 : 7;
    }
    corridorW = Math.max(corridorW, balancedCorridorNeed);
  }
  return corridorW;
}

function placeSourceNode(
  ctx: CompileContext,
  src: SourceNode,
  st: number,
  cursorX: number,
  cursorY: number
): PlacedResult {
  const { profile, solverResult } = ctx;
  const item = profile.items[src.itemId];
  const form: ItemForm = item?.form ?? 'solid';
  const solvedOut = solverResult?.nodes[src.id]?.outputRates[src.itemId] ?? src.ratePerMin;
  const w = 6;
  const h = 6;
  const bx = cursorX + 2;
  const by = cursorY;
  ctx.placedLogistics.push({
    id: `log_src_${src.id}`,
    sourceNodeId: src.id,
    kind: 'source_port',
    label: src.label || item?.name || 'Source',
    itemId: src.itemId,
    icon: item?.icon,
    x: bx,
    y: by,
    widthM: w,
    heightM: h,
    throughputPerMin: solvedOut,
    badge: src.locked ? 'LOCKED' : src.autoSupply ? 'AUTO' : undefined,
  });
  const ep: EndpointRef = {
    x: bx + w,
    y: by + h / 2,
    itemId: src.itemId,
    form,
    ratePerMin: solvedOut,
  };
  return {
    anchor: {
      nodeId: src.id,
      stage: st,
      x1: bx,
      y1: by,
      x2: bx + w,
      y2: by + h,
      inputsByItem: new Map(),
      outputsByItem: new Map([[src.itemId, [ep]]]),
      genericIn: [],
      genericOut: [ep],
    },
    nextCursorY: by + h + BLOCK_GAP_Y_M,
  };
}

function placeSinkNode(
  ctx: CompileContext,
  sk: SinkNode,
  st: number,
  cursorX: number,
  cursorY: number
): PlacedResult {
  const { profile, solverResult } = ctx;
  const mach = sk.machineId ? profile.machines[sk.machineId] : undefined;
  const w = mach?.footprint?.lengthM ?? (sk.sinkMode === 'awesome' ? 13 : 10);
  const h = mach?.footprint?.widthM ?? (sk.sinkMode === 'awesome' ? 16 : 6);
  const solvedIn = Object.values(solverResult?.nodes[sk.id]?.inputRates ?? {}).reduce(
    (a, b) => a + b,
    0
  );
  const bx = cursorX + 2;
  const by = cursorY;
  const item = sk.itemId ? profile.items[sk.itemId] : undefined;
  ctx.placedLogistics.push({
    id: `log_sink_${sk.id}`,
    sourceNodeId: sk.id,
    kind: 'sink_building',
    label:
      sk.label ||
      mach?.name ||
      (sk.sinkMode === 'awesome'
        ? getProfileAwesomeSinkName(profile)
        : sk.isOverflowSink
          ? 'Overflow Drain'
          : 'Target / Storage'),
    itemId: sk.itemId,
    icon: mach?.icon ?? item?.icon,
    x: bx,
    y: by,
    widthM: w,
    heightM: h,
    throughputPerMin: solvedIn,
    badge: sk.sinkMode === 'awesome' ? '30 MW' : sk.isOverflowSink ? 'OVF' : undefined,
    ...(mach ? { machineId: mach.id } : {}),
  });
  const ep: EndpointRef = {
    x: bx,
    y: by + h / 2,
    itemId: sk.itemId ?? '',
    form: item?.form ?? 'solid',
    ratePerMin: solvedIn,
  };
  return {
    anchor: {
      nodeId: sk.id,
      stage: st,
      x1: bx,
      y1: by,
      x2: bx + w,
      y2: by + h,
      inputsByItem: sk.itemId ? new Map([[sk.itemId, [ep]]]) : new Map(),
      outputsByItem: new Map(),
      genericIn: [ep],
      genericOut: [],
    },
    nextCursorY: by + h + BLOCK_GAP_Y_M,
  };
}

/** Explicit splitter / priority_splitter / rate_splitter / merger / priority_merger from Flow Graph. */
function placeExplicitLogisticsNode(
  ctx: CompileContext,
  n: ExplicitLogisticsNode,
  st: number,
  cursorX: number,
  cursorY: number
): PlacedResult {
  const { profile, solverResult } = ctx;
  const totalIn = Object.values(solverResult?.nodes[n.id]?.inputRates ?? {}).reduce(
    (a, b) => a + b,
    0
  );
  const itemId = 'itemId' in n ? n.itemId : undefined;
  const item = itemId ? profile.items[itemId] : undefined;
  const isFluid = item && item.form !== 'solid';
  const kind: PlacedLogisticsKind =
    isFluid && (n.kind === 'splitter' || n.kind === 'merger')
      ? 'pipe_junction'
      : (n.kind as PlacedLogisticsKind);
  const sz = kind === 'pipe_junction' ? PIPE_JUNCTION_SIZE_M : LOGISTICS_SIZE_M;
  const bx = cursorX + 3;
  const by = cursorY;

  let badge: string | undefined;
  if (n.kind === 'priority_merger') badge = 'PRI';
  else if (n.kind === 'priority_splitter') badge = 'OVF';
  else if (n.kind === 'rate_splitter') {
    const lims = (n as RateSplitterNode).outputLimits ?? [null, null, null];
    badge = lims.map((l) => (l !== null ? l : '∞')).join('/');
  }

  ctx.placedLogistics.push({
    id: `log_node_${n.id}`,
    sourceNodeId: n.id,
    kind,
    label: n.label || n.kind.replace('_', ' '),
    itemId,
    x: bx,
    y: by,
    widthM: sz,
    heightM: sz,
    throughputPerMin: totalIn,
    badge,
  });
  const inEp: EndpointRef = {
    x: bx,
    y: by + sz / 2,
    itemId: itemId ?? '',
    form: item?.form ?? 'solid',
    ratePerMin: totalIn,
  };
  const outEp: EndpointRef = {
    x: bx + sz,
    y: by + sz / 2,
    itemId: itemId ?? '',
    form: item?.form ?? 'solid',
    ratePerMin: totalIn,
  };
  return {
    anchor: {
      nodeId: n.id,
      stage: st,
      x1: bx,
      y1: by,
      x2: bx + sz,
      y2: by + sz,
      inputsByItem: itemId ? new Map([[itemId, [inEp]]]) : new Map(),
      outputsByItem: itemId ? new Map([[itemId, [outEp]]]) : new Map(),
      genericIn: [inEp],
      genericOut: [outEp],
    },
    nextCursorY: by + sz + BLOCK_GAP_Y_M,
  };
}
