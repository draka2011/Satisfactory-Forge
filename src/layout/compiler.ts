import {
  type FactoryEdge,
  type FactoryGraph,
  type FactoryNode,
  type MachineNode,
  type RateSplitterNode,
  type SinkNode,
  type SourceNode,
} from '../types/graph';
import {
  getProfileAwesomeSinkName,
  type ItemForm,
  type LogisticsTier,
  type ModProfile,
} from '../types/profile';
import type { SolverResult } from '../types/solver';
import { flattenFactoryGraph } from '../solver/flatten';
import { roundUpAndUnderclock } from '../utils/overclock';
import { clampOverclock, resolveEffectiveMachine } from '../utils/effectiveMachine';
import type { PlannerConstraints } from '../types/plannerConstraints';
import { snapRational } from '../solver/rational';
import {
  balancedSplitterRootRate,
  balancedTransferPeakBeltRate,
  buildBalancedCorridorTransfer,
  buildBalancedMergerTree,
  buildBalancedSplitterTree,
  measureBalancedCorridorWidthM,
  measureBalancedInputBandWidthM,
  measureBalancedOutputBandWidthM,
  planBalancedMergerTree,
  planBalancedSplitterTree,
} from './balancer';
import {
  DEFAULT_LAYOUT_OPTIONS,
  type BankSummaryBanner,
  type ConduitLengthEntry,
  type LayoutOptions,
  type LayoutPort,
  type LayoutWarning,
  type PhysicalBomSummary,
  type PhysicalFactoryLayout,
  type PlacedLogistics,
  type PlacedLogisticsKind,
  type PlacedMachine,
  type RoutedConduit,
} from './types';

const FOUNDATION_M = 8;
const LOGISTICS_SIZE_M = 4;
const PIPE_JUNCTION_SIZE_M = 2;
const MACHINE_GAP_Y_M = 2;
const LANE_GAP_Y_M = 8; // 1 full foundation aisle between parallel split manifold lanes
const BLOCK_GAP_Y_M = 10;
const BUS_LANE_PITCH_X_M = 6;
const BANNER_HEIGHT_M = 4.5;
const COMPACT_BANK_LANE_THRESHOLD = 4;
const COMPACT_BANK_UNIT_THRESHOLD = 64;
const MAX_DRAWN_UNITS_PER_COMPACT_LANE = 16;
const EPS = 1e-5;

interface WorkingGraph {
  nodes: FactoryNode[];
  edges: FactoryEdge[];
}

interface EndpointRef {
  x: number;
  y: number;
  itemId: string;
  form: ItemForm;
  ratePerMin: number;
}

interface PlacedNodeAnchor {
  nodeId: string;
  stage: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Available physical input attachment points grouped by itemId (one per parallel lane). */
  inputsByItem: Map<string, EndpointRef[]>;
  /** Available physical output attachment points grouped by itemId (one per parallel lane). */
  outputsByItem: Map<string, EndpointRef[]>;
  /** Fallback generic endpoints for splitters/mergers/sinks without typed item ports. */
  genericIn: EndpointRef[];
  genericOut: EndpointRef[];
}

function resolveTierCap(
  tiers: LogisticsTier[],
  selectedId: string | undefined,
  fallbackRate: number,
  fallbackName: string
): { tier: LogisticsTier; index: number } {
  if (tiers.length === 0) {
    return {
      tier: { id: 'default', name: fallbackName, ratePerMin: fallbackRate },
      index: 0,
    };
  }
  const idx = selectedId ? tiers.findIndex((t) => t.id === selectedId) : -1;
  const resolvedIdx = idx >= 0 ? idx : tiers.length - 1;
  return { tier: tiers[resolvedIdx], index: resolvedIdx };
}

function pickConduitTier(
  form: ItemForm,
  ratePerMin: number,
  profile: ModProfile,
  maxBeltIdx: number,
  maxPipeIdx: number,
  strategy: LayoutOptions['beltTierStrategy']
): { tier: LogisticsTier; index: number; exceedsMax: boolean } {
  const tiers = form === 'solid' ? profile.logistics.belts : profile.logistics.pipes;
  const maxIdx = form === 'solid' ? maxBeltIdx : maxPipeIdx;
  if (tiers.length === 0) {
    return {
      tier: { id: 'default', name: form === 'solid' ? 'Belt' : 'Pipe', ratePerMin: 600 },
      index: 0,
      exceedsMax: ratePerMin > 600 + 1e-3,
    };
  }
  const clampedMaxIdx = Math.max(0, Math.min(tiers.length - 1, maxIdx));
  const maxTier = tiers[clampedMaxIdx];
  const exceedsMax = ratePerMin > maxTier.ratePerMin + 1e-3;

  if (strategy === 'uniform_max' || exceedsMax) {
    return { tier: maxTier, index: clampedMaxIdx, exceedsMax };
  }

  // Optimize per segment: choose lowest tier <= maxTier that can carry ratePerMin
  for (let i = 0; i <= clampedMaxIdx; i++) {
    if (tiers[i].ratePerMin + 1e-3 >= ratePerMin) {
      return { tier: tiers[i], index: i, exceedsMax: false };
    }
  }
  return { tier: maxTier, index: clampedMaxIdx, exceedsMax };
}

function polylineLength(pts: Array<{ x: number; y: number }>): number {
  let len = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    len += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
  }
  return len;
}

function simplifyPts(pts: Array<{ x: number; y: number }>): Array<{ x: number; y: number }> {
  const out: Array<{ x: number; y: number }> = [];
  for (const p of pts) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 0.05) {
      out.push({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 });
    }
  }
  const clean: Array<{ x: number; y: number }> = [];
  for (const p of out) {
    if (clean.length >= 2) {
      const a = clean[clean.length - 2];
      const b = clean[clean.length - 1];
      if (
        (Math.abs(a.x - b.x) < 0.05 && Math.abs(b.x - p.x) < 0.05) ||
        (Math.abs(a.y - b.y) < 0.05 && Math.abs(b.y - p.y) < 0.05)
      ) {
        clean[clean.length - 1] = p;
        continue;
      }
    }
    clean.push(p);
  }
  return clean;
}

/**
 * Cycle-safe topological stage assignment:
 * Sources/extractors sit in Stage 0; production stages advance left-to-right;
 * Sinks sit in the rightmost stage; backward edges in cyclic SCCs are flagged as loopbacks.
 */
function assignTopologicalStages(
  nodes: FactoryNode[],
  edges: FactoryEdge[],
  profile: ModProfile
): { stageByNode: Map<string, number>; loopbackEdgeIds: Set<string>; stageCount: number } {
  const activeNodes = nodes.filter((n) => n.kind !== 'note' && n.kind !== 'subgraph');
  const nodeById = new Map(activeNodes.map((n) => [n.id, n]));
  const stageByNode = new Map<string, number>();

  // Break cycles cleanly via DFS back-edge detection starting from sources/0-indegree nodes
  const outAdj = new Map<string, FactoryEdge[]>();
  const inDegree = new Map<string, number>();
  for (const n of activeNodes) {
    outAdj.set(n.id, []);
    inDegree.set(n.id, 0);
  }
  for (const e of edges) {
    if (!nodeById.has(e.source) || !nodeById.has(e.target)) continue;
    outAdj.get(e.source)!.push(e);
    inDegree.set(e.target, (inDegree.get(e.target) ?? 0) + 1);
  }

  const loopbackEdgeIds = new Set<string>();
  const color = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=done

  // Prioritize sources & 0-indegree nodes as DFS roots so forward flow stays left-to-right
  const roots = [...activeNodes].sort((a, b) => {
    const aSrc = a.kind === 'source' ? 0 : (inDegree.get(a.id) ?? 0) === 0 ? 1 : 2;
    const bSrc = b.kind === 'source' ? 0 : (inDegree.get(b.id) ?? 0) === 0 ? 1 : 2;
    if (aSrc !== bSrc) return aSrc - bSrc;
    return a.position.x - b.position.x;
  });

  function dfs(u: string) {
    color.set(u, 1);
    for (const e of outAdj.get(u) ?? []) {
      const v = e.target;
      const c = color.get(v) ?? 0;
      if (c === 1) {
        loopbackEdgeIds.add(e.id);
      } else if (c === 0) {
        dfs(v);
      }
    }
    color.set(u, 2);
  }

  for (const r of roots) {
    if ((color.get(r.id) ?? 0) === 0) dfs(r.id);
  }

  // Kahn's longest-path topological leveling on the acyclic edges
  const dagIn = new Map<string, number>();
  const dagOut = new Map<string, string[]>();
  for (const n of activeNodes) {
    dagIn.set(n.id, 0);
    dagOut.set(n.id, []);
  }
  for (const e of edges) {
    if (loopbackEdgeIds.has(e.id)) continue;
    if (!nodeById.has(e.source) || !nodeById.has(e.target)) continue;
    dagOut.get(e.source)!.push(e.target);
    dagIn.set(e.target, (dagIn.get(e.target) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const n of activeNodes) {
    if ((dagIn.get(n.id) ?? 0) === 0) {
      const isExtractor =
        n.kind === 'machine' &&
        profile.machines[profile.recipes[n.recipeId]?.machineId ?? '']?.category === 'extraction';
      stageByNode.set(n.id, n.kind === 'source' || isExtractor ? 0 : 1);
      queue.push(n.id);
    }
  }

  while (queue.length > 0) {
    const u = queue.shift()!;
    const su = stageByNode.get(u) ?? 0;
    for (const v of dagOut.get(u) ?? []) {
      const nextStage = Math.max(stageByNode.get(v) ?? 0, su + 1);
      stageByNode.set(v, nextStage);
      const rem = (dagIn.get(v) ?? 1) - 1;
      dagIn.set(v, rem);
      if (rem === 0) queue.push(v);
    }
  }

  // Normalize stages so minimum stage is 0, and push terminal sinks cleanly to the right of their feeders
  let minStage = Infinity;
  for (const s of stageByNode.values()) {
    if (s < minStage) minStage = s;
  }
  if (!Number.isFinite(minStage)) minStage = 0;

  let maxStage = 0;
  for (const [id, s] of stageByNode.entries()) {
    const norm = s - minStage;
    stageByNode.set(id, norm);
    if (norm > maxStage) maxStage = norm;
  }

  return {
    stageByNode,
    loopbackEdgeIds,
    stageCount: activeNodes.length > 0 ? maxStage + 1 : 0,
  };
}

/**
 * Compiles a FactoryGraph + SolverResult into a physical, real-scale (8m foundation)
 * Satisfactory Factory Layout with belt/pipe-tier manifold chunking, Splitters, Mergers,
 * Pipe Junctions, orthogonal buses, and a full physical BOM.
 */
export function compileFactoryLayout(
  graph: FactoryGraph,
  profile: ModProfile,
  solverResult: SolverResult | null,
  selectedBeltTierId?: string,
  selectedPipeTierId?: string,
  partialOptions: Partial<LayoutOptions> = {},
  constraints?: PlannerConstraints
): PhysicalFactoryLayout {
  const options: LayoutOptions = { ...DEFAULT_LAYOUT_OPTIONS, ...partialOptions };
  const { tier: maxBeltTier, index: maxBeltIdx } = resolveTierCap(
    profile.logistics.belts,
    selectedBeltTierId,
    780,
    'Conveyor Belt'
  );
  const { tier: maxPipeTier, index: maxPipeIdx } = resolveTierCap(
    profile.logistics.pipes,
    selectedPipeTierId,
    600,
    'Pipeline'
  );

  // Flatten the provided scope graph so any Outposts (SubGraphNodes) within the active or root scope
  // expand cleanly into physical buildings and connected boundary belts instead of vanishing.
  const flat = flattenFactoryGraph(graph);
  const working: WorkingGraph = {
    nodes: Array.from(flat.leafNodes.values()),
    edges: flat.edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceHandle,
      targetHandle: e.targetHandle,
      itemId: e.itemId,
      logisticsTierId: e.logisticsTierId,
      priority: e.priority,
      rateLimitPerMin: e.rateLimitPerMin,
    })),
  };

  const warnings: LayoutWarning[] = [];
  const placedMachines: PlacedMachine[] = [];
  const placedLogistics: PlacedLogistics[] = [];
  const conduits: RoutedConduit[] = [];
  const bankBanners: BankSummaryBanner[] = [];

  if (working.nodes.length === 0) {
    warnings.push({
      id: 'warn_empty',
      code: 'EMPTY_GRAPH',
      severity: 'info',
      message: 'No buildings in the active factory scope. Add machines in Flow View or run Auto-Expand.',
    });
    return {
      foundationSizeM: FOUNDATION_M,
      widthM: FOUNDATION_M * 4,
      heightM: FOUNDATION_M * 4,
      maxBeltTierId: maxBeltTier.id,
      maxBeltTierName: maxBeltTier.name,
      maxBeltRatePerMin: maxBeltTier.ratePerMin,
      maxPipeTierId: maxPipeTier.id,
      maxPipeTierName: maxPipeTier.name,
      maxPipeRatePerMin: maxPipeTier.ratePerMin,
      machines: [],
      logistics: [],
      conduits: [],
      bankBanners: [],
      warnings,
      bom: {
        foundationsX: 4,
        foundationsY: 4,
        totalFoundations: 16,
        fullScaleFoundations: 16,
        machines: [],
        splitters: 0,
        mergers: 0,
        prioritySplitters: 0,
        priorityMergers: 0,
        rateSplitters: 0,
        pipeJunctions: 0,
        beltMetersByTier: [],
        pipeMetersByTier: [],
        totalBeltMeters: 0,
        totalPipeMeters: 0,
      },
      stageCount: 0,
      isCompactSummary: false,
      totalPhysicalMachines: 0,
      summarizedBankCount: 0,
    };
  }

  let logSeq = 1;
  let condSeq = 1;

  // Track exact 1:1 BOM multipliers for summarized mega-factory lanes & trunks
  const extraMachCounts = new Map<
    string,
    { machineId: string; name: string; icon: string; count: number }
  >();
  let extraSplitters = 0;
  let extraMergers = 0;
  let extraPipeJunctions = 0;
  const extraBeltMap = new Map<string, ConduitLengthEntry>();
  const extraPipeMap = new Map<string, ConduitLengthEntry>();
  let extraBeltMeters = 0;
  let extraPipeMeters = 0;
  let extraFullScaleAreaM2 = 0;

  const addExtraConduitMeters = (
    form: ItemForm,
    tier: LogisticsTier,
    tierIndex: number,
    meters: number,
    segCount: number
  ) => {
    if (meters <= EPS) return;
    const map = form === 'solid' ? extraBeltMap : extraPipeMap;
    if (form === 'solid') extraBeltMeters += meters;
    else extraPipeMeters += meters;
    const prev = map.get(tier.id);
    if (prev) {
      prev.meters += meters;
      prev.segmentCount += segCount;
    } else {
      map.set(tier.id, {
        tierId: tier.id,
        tierName: tier.name,
        tierIndex,
        meters,
        segmentCount: segCount,
      });
    }
  };

  const pushConduit = (
    itemId: string,
    ratePerMin: number,
    rawPoints: Array<{ x: number; y: number }>,
    isLoopback = false,
    bomScale = 1
  ) => {
    const pts = simplifyPts(rawPoints);
    if (pts.length < 2) return;
    const item = profile.items[itemId];
    const form: ItemForm = item?.form ?? 'solid';
    const picked = pickConduitTier(
      form,
      ratePerMin,
      profile,
      maxBeltIdx,
      maxPipeIdx,
      options.beltTierStrategy
    );
    const lengthM = polylineLength(pts);
    conduits.push({
      id: `cond_${condSeq++}`,
      itemId,
      itemName: item?.name ?? itemId,
      form,
      ratePerMin,
      tierId: picked.tier.id,
      tierName: picked.tier.name,
      tierIndex: picked.index,
      tierCapacityPerMin: picked.tier.ratePerMin,
      exceedsMaxTier: picked.exceedsMax,
      isLoopback,
      points: pts,
      lengthM,
    });
    if (bomScale > 1 + 1e-4) {
      addExtraConduitMeters(
        form,
        picked.tier,
        picked.index,
        lengthM * (bomScale - 1),
        Math.max(1, Math.round(bomScale - 1))
      );
    }
  };

  // Determine topological stages & detect cyclic loopback edges
  const { stageByNode, loopbackEdgeIds, stageCount } = assignTopologicalStages(
    working.nodes,
    working.edges,
    profile
  );

  // Group nodes by stage, preserving user's vertical ordering from Flow View
  const nodesByStage: FactoryNode[][] = Array.from({ length: stageCount }, () => []);
  for (const n of working.nodes) {
    const st = stageByNode.get(n.id) ?? 0;
    nodesByStage[st].push(n);
  }
  for (const list of nodesByStage) {
    list.sort((a, b) => a.position.y - b.position.y);
  }

  // Pre-compute each machine node's physical expansion plan (count, clocks, lane chunking based on beltCap / pipeCap)
  interface RenderedLaneSpec {
    drawnUnits: Array<{ instanceIndex: number; clock: number }>;
    repeatLanes: number;
    actualUnitsPerLane: number;
    logicalLaneIndex: number;
  }

  interface ExpandedMachinePlan {
    node: MachineNode;
    machineId: string;
    machineName: string;
    recipeName: string;
    icon: string;
    widthM: number; // along Y (stacking)
    lengthM: number; // along X (belt flow)
    somersloops: number;
    sloopOutMult: number;
    totalBuildCount: number;
    totalLogicalLanes: number;
    renderedLanes: RenderedLaneSpec[];
    isSummarized: boolean;
    inputBandOffsetsX: number[];
    outputBandOffsetsX: number[];
    laneGapY: number;
    inputBusDepthX: number;
    outputBusDepthX: number;
    totalWidthX: number;
    totalHeightY: number;
    status: PlacedMachine['status'];
  }

  const machinePlans = new Map<string, ExpandedMachinePlan>();
  let hasIdleOrDeadlocked = false;
  let totalPhysicalMachines = 0;
  let summarizedBankCount = 0;

  for (const n of working.nodes) {
    if (n.kind !== 'machine') continue;
    const eff = resolveEffectiveMachine(n, profile, constraints);
    if (!eff) continue;
    const { recipe, machine: mach } = eff;

    const solved = solverResult?.nodes[n.id];
    const status = solved?.status ?? 'ok';
    if (status === 'deadlocked' || status === 'backed_up' || status === 'idle') {
      hasIdleOrDeadlocked = true;
    }

    const effectiveCount =
      n.autoScale && solved?.computedMachineCount !== undefined
        ? solved.computedMachineCount
        : n.machineCount;

    if (!options.includeIdleMachines && (effectiveCount <= EPS || status === 'idle')) {
      continue;
    }

    const buildCount = Math.max(1, Math.ceil(Math.max(EPS, effectiveCount) - 1e-6));
    totalPhysicalMachines += buildCount;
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

    // Determine max machines per manifold lane based on highest selected Belt & Pipe tiers!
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
    for (const out of recipe.outputs) checkPortLimit(out.itemId, out.amount, sloopOutMult, 'out');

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

    const shouldSummarize =
      options.megaFactoryCompact &&
      (totalLogicalLanes > COMPACT_BANK_LANE_THRESHOLD ||
        buildCount > COMPACT_BANK_UNIT_THRESHOLD);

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
      summarizedBankCount++;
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
        extraFullScaleAreaM2 += (omittedUnitsH + omittedLanesH) * totalWidthX;
      }
    }

    machinePlans.set(n.id, {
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
      inputBandOffsetsX,
      outputBandOffsetsX,
      laneGapY,
      inputBusDepthX,
      outputBusDepthX,
      totalWidthX,
      totalHeightY,
      status,
    });
  }

  if (summarizedBankCount > 0) {
    warnings.push({
      id: 'warn_mega_compact',
      code: 'MEGA_FACTORY_COMPACT',
      severity: 'info',
      message: `Mega-Factory Compact Mode: ${summarizedBankCount} large bank${
        summarizedBankCount > 1 ? 's' : ''
      } summarized as representative manifold lanes (${totalPhysicalMachines.toLocaleString()} total physical machines counted in BOM).`,
    });
  }

  if (hasIdleOrDeadlocked) {
    warnings.push({
      id: 'warn_idle_deadlock',
      code: 'IDLE_OR_DEADLOCKED',
      severity: 'info',
      message:
        'Some buildings are idle or deadlocked in the Flow Simulator. Switch to Flow View to resolve bottlenecks.',
    });
  }

  // Reserve space at top for any cyclic loopback return bus lanes
  const loopbackCount = loopbackEdgeIds.size;
  const topMarginM = FOUNDATION_M + (loopbackCount > 0 ? loopbackCount * 5 + 8 : 0);

  // Place stages Left -> Right with dedicated inter-stage bus corridors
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
      if (n.kind === 'machine') {
        const plan = machinePlans.get(n.id);
        if (!plan) continue;
        const recipe = profile.recipes[n.recipeId];
        const blockStartY = cursorY;
        const machX = cursorX + plan.inputBusDepthX;
        const inputsByItem = new Map<string, EndpointRef[]>();
        const outputsByItem = new Map<string, EndpointRef[]>();

        let laneY = blockStartY;
        if (plan.isSummarized) {
          bankBanners.push({
            id: `banner_${n.id}`,
            sourceNodeId: n.id,
            x: cursorX,
            y: blockStartY,
            widthM: plan.totalWidthX,
            heightM: BANNER_HEIGHT_M,
            repeatCount: plan.totalLogicalLanes,
            totalUnits: plan.totalBuildCount,
            unitsPerLane: plan.renderedLanes[0]?.actualUnitsPerLane ?? plan.totalBuildCount,
            machineName: plan.machineName,
            recipeName: plan.recipeName,
          });
          laneY += BANNER_HEIGHT_M + 1.5;
        }

        plan.renderedLanes.forEach((laneSpec) => {
          const lanePlaced: PlacedMachine[] = [];
          const drawnCount = laneSpec.drawnUnits.length;
          const actualCount = laneSpec.actualUnitsPerLane;
          const repeat = laneSpec.repeatLanes;
          const laneBomScale = (actualCount / Math.max(1, drawnCount)) * repeat;

          // Record exact extra 1:1 physical machine count omitted by compact summarization
          const extraUnitsInLane = actualCount * repeat - drawnCount;
          if (extraUnitsInLane > 0) {
            const prev = extraMachCounts.get(plan.machineId);
            if (prev) prev.count += extraUnitsInLane;
            else {
              extraMachCounts.set(plan.machineId, {
                machineId: plan.machineId,
                name: plan.machineName,
                icon: plan.icon,
                count: extraUnitsInLane,
              });
            }
          }

          // Place physical machine instances in this lane along Y
          let my = laneY;
          for (const unit of laneSpec.drawnUnits) {
            const clock = unit.clock;
            const ports: LayoutPort[] = [];

            recipe.inputs.forEach((inp, idx) => {
              const item = profile.items[inp.itemId];
              const form: ItemForm = item?.form ?? 'solid';
              const fracY = (idx + 1) / (recipe.inputs.length + 1);
              const rate = (inp.amount / recipe.durationSec) * 60 * clock;
              ports.push({
                id: `in-${inp.itemId}`,
                direction: 'in',
                itemId: inp.itemId,
                form,
                x: machX,
                y: my + fracY * plan.widthM,
                ratePerMin: rate,
              });
            });

            recipe.outputs.forEach((out, idx) => {
              const item = profile.items[out.itemId];
              const form: ItemForm = item?.form ?? 'solid';
              const fracY = (idx + 1) / (recipe.outputs.length + 1);
              const rate = (out.amount / recipe.durationSec) * 60 * clock * plan.sloopOutMult;
              ports.push({
                id: `out-${out.itemId}`,
                direction: 'out',
                itemId: out.itemId,
                form,
                x: machX + plan.lengthM,
                y: my + fracY * plan.widthM,
                ratePerMin: rate,
              });
            });

            const pm: PlacedMachine = {
              id: `${n.id}_m${unit.instanceIndex}`,
              sourceNodeId: n.id,
              machineId: plan.machineId,
              machineName: plan.machineName,
              recipeId: n.recipeId,
              recipeName: plan.recipeName,
              icon: plan.icon,
              instanceIndex: unit.instanceIndex,
              instanceTotal: plan.totalBuildCount,
              laneIndex: laneSpec.logicalLaneIndex,
              laneCount: plan.totalLogicalLanes,
              clockSpeed: clock,
              somersloops: plan.somersloops,
              x: machX,
              y: my,
              widthM: plan.lengthM,
              heightM: plan.widthM,
              ports,
              status: plan.status,
              ...(repeat > 1 ? { representedLanes: repeat } : {}),
            };
            placedMachines.push(pm);
            lanePlaced.push(pm);
            my += plan.widthM + MACHINE_GAP_Y_M;
          }

          const laneBottomY = my - MACHINE_GAP_Y_M;

          // Synthesize Input Manifolds (or Load-Balanced Splitter Trees for ANY lane count N) per input item for this lane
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
                    placedLogistics.push({ id: `log_${logSeq++}`, ...l });
                  },
                  addBelt: (pts, rate, isLoop = false) => {
                    pushConduit(inp.itemId, rate, pts, isLoop, laneBomScale);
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
                    id: `log_${logSeq++}`,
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
                extraSplitters += Math.max(0, truePlan.splitterCount * repeat - placedSplittersHere);
                extraMergers += Math.max(0, truePlan.mergerCount * repeat - placedMergersHere);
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
                if (isSolid) extraSplitters += extraLog;
                else extraPipeJunctions += extraLog;
              }
            }
          });

          // Synthesize Output Merger Manifolds (or Load-Balanced Merger Trees) per output item for this lane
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
                    placedLogistics.push({ id: `log_${logSeq++}`, ...l });
                  },
                  addBelt: (pts, rate, isLoop = false) => {
                    pushConduit(out.itemId, rate, pts, isLoop, laneBomScale);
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
                    id: `log_${logSeq++}`,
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
                extraMergers += Math.max(0, truePlan.mergerCount * repeat - placedHere);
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
                if (isSolid) extraMergers += extraLog;
                else extraPipeJunctions += extraLog;
              }
            }
          });

          laneY = my - MACHINE_GAP_Y_M + plan.laneGapY;
        });

        const blockEndY = laneY - plan.laneGapY + Math.max(0, plan.laneGapY - LANE_GAP_Y_M);
        anchors.set(n.id, {
          nodeId: n.id,
          stage: st,
          x1: cursorX,
          y1: blockStartY,
          x2: cursorX + plan.totalWidthX,
          y2: blockEndY,
          inputsByItem,
          outputsByItem,
          genericIn: [],
          genericOut: [],
        });

        cursorY = blockEndY + BLOCK_GAP_Y_M;
      } else if (n.kind === 'source') {
        const src = n as SourceNode;
        const item = profile.items[src.itemId];
        const form: ItemForm = item?.form ?? 'solid';
        const solvedOut = solverResult?.nodes[src.id]?.outputRates[src.itemId] ?? src.ratePerMin;
        const w = 6;
        const h = 6;
        const bx = cursorX + 2;
        const by = cursorY;
        placedLogistics.push({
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
        anchors.set(n.id, {
          nodeId: n.id,
          stage: st,
          x1: bx,
          y1: by,
          x2: bx + w,
          y2: by + h,
          inputsByItem: new Map(),
          outputsByItem: new Map([[src.itemId, [ep]]]),
          genericIn: [],
          genericOut: [ep],
        });
        cursorY = by + h + BLOCK_GAP_Y_M;
      } else if (n.kind === 'sink') {
        const sk = n as SinkNode;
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
        placedLogistics.push({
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
        });
        const ep: EndpointRef = {
          x: bx,
          y: by + h / 2,
          itemId: sk.itemId ?? '',
          form: item?.form ?? 'solid',
          ratePerMin: solvedIn,
        };
        anchors.set(n.id, {
          nodeId: n.id,
          stage: st,
          x1: bx,
          y1: by,
          x2: bx + w,
          y2: by + h,
          inputsByItem: sk.itemId ? new Map([[sk.itemId, [ep]]]) : new Map(),
          outputsByItem: new Map(),
          genericIn: [ep],
          genericOut: [],
        });
        cursorY = by + h + BLOCK_GAP_Y_M;
      } else {
        // Explicit splitter / priority_splitter / rate_splitter / merger / priority_merger from Flow Graph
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

        placedLogistics.push({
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
        anchors.set(n.id, {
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
        });
        cursorY = by + sz + BLOCK_GAP_Y_M;
      }
    }

    // Reserve dedicated inter-stage bus corridor width proportional to outgoing forward edges from this stage
    stageRightX.set(st, cursorX + stageWidthX);
    const stageNodeIds = new Set(stageNodes.map((n) => n.id));
    const outgoingEdges = working.edges.filter(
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
    cursorX += stageWidthX + corridorW;
  }

  // Route Inter-Stage Trunks & Cyclic Loopbacks!
  const corridorTrackCounter = new Map<number, number>();
  const corridorNextX = new Map<number, number>();
  let loopbackTrackIdx = 0;

  for (const edge of working.edges) {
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
            placedLogistics.push({ id: `log_${logSeq++}`, ...l });
          },
          addBelt: (pts, rate, isLoop = false) => {
            pushConduit(edge.itemId, rate, pts, isLoop);
          },
        },
      });
      corridorNextX.set(trackKey, built.endX + 4);
      corridorTrackCounter.set(trackKey, baseTrack + 2);
    } else if (srcEndpoints.length === 1 && tgtEndpoints.length > 1) {
      // 1 upstream trunk fanning into multiple downstream manifold lanes -> insert Branch Splitter(s) in corridor!
      const sEp = srcEndpoints[0];
      const splitX = Math.max(curCorridorX + 2, corridorStartX + 4 + baseTrack * 6);
      corridorTrackCounter.set(trackKey, baseTrack + 1);
      corridorNextX.set(trackKey, Math.max(curCorridorX, splitX + 5));

      const logKind: PlacedLogisticsKind = isSolid ? 'splitter' : 'pipe_junction';
      const sz = isSolid ? LOGISTICS_SIZE_M : PIPE_JUNCTION_SIZE_M;

      // Place distribution splitter/junctions along the corridor aligned with each target lane
      let rem = displayRate;
      pushConduit(edge.itemId, displayRate, [
        { x: sEp.x, y: sEp.y },
        { x: splitX - sz / 2, y: sEp.y },
      ]);
      const sortedTargets = [...tgtEndpoints].sort((a, b) => a.y - b.y);
      const firstY = sortedTargets[0].y;
      if (Math.abs(sEp.y - firstY) > 0.5) {
        pushConduit(edge.itemId, displayRate, [
          { x: splitX, y: sEp.y },
          { x: splitX, y: firstY },
        ]);
      }

      for (let i = 0; i < sortedTargets.length; i++) {
        const tEp = sortedTargets[i];
        const laneShare = tEp.ratePerMin > EPS ? Math.min(rem, tEp.ratePerMin) : displayRate / sortedTargets.length;
        if (i < sortedTargets.length - 1 || !isSolid) {
          placedLogistics.push({
            id: `log_${logSeq++}`,
            kind: logKind,
            label: isSolid ? 'Bus Splitter' : 'Pipe Junction',
            itemId: edge.itemId,
            x: splitX - sz / 2,
            y: tEp.y - sz / 2,
            widthM: sz,
            heightM: sz,
            throughputPerMin: rem,
          });
          pushConduit(edge.itemId, laneShare, [
            { x: splitX + sz / 2, y: tEp.y },
            { x: tEp.x, y: tEp.y },
          ]);
        } else {
          pushConduit(edge.itemId, laneShare, [
            { x: splitX, y: tEp.y },
            { x: tEp.x, y: tEp.y },
          ]);
        }
        if (i < sortedTargets.length - 1) {
          const nextRem = Math.max(0, rem - laneShare);
          pushConduit(edge.itemId, nextRem, [
            { x: splitX, y: tEp.y + sz / 2 },
            { x: splitX, y: sortedTargets[i + 1].y - (i + 1 < sortedTargets.length - 1 || !isSolid ? sz / 2 : 0) },
          ]);
          rem = nextRem;
        }
      }
    } else if (srcEndpoints.length > 1 && tgtEndpoints.length === 1 && displayRate <= maxCap + 1e-3) {
      // Multiple upstream lanes merging cleanly into 1 downstream lane (fits within maxCap!) -> insert Bus Merger
      const tEp = tgtEndpoints[0];
      const mergeX = Math.max(curCorridorX + 2, corridorStartX + 4 + baseTrack * 6);
      corridorTrackCounter.set(trackKey, baseTrack + 1);
      corridorNextX.set(trackKey, Math.max(curCorridorX, mergeX + 5));
      const logKind: PlacedLogisticsKind = isSolid ? 'merger' : 'pipe_junction';
      const sz = isSolid ? LOGISTICS_SIZE_M : PIPE_JUNCTION_SIZE_M;

      placedLogistics.push({
        id: `log_${logSeq++}`,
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
        pushConduit(edge.itemId, share, [
          { x: sEp.x, y: sEp.y },
          { x: mergeX - sz / 2 - 2, y: sEp.y },
          { x: mergeX - sz / 2 - 2, y: tEp.y },
          { x: mergeX - sz / 2, y: tEp.y },
        ]);
      }
      pushConduit(edge.itemId, displayRate, [
        { x: mergeX + sz / 2, y: tEp.y },
        { x: tEp.x, y: tEp.y },
      ]);
    } else {
      // Direct parallel lane-to-lane trunks (splitting into `totalLinesNeeded` parallel belts if exceeding maxCap)
      // In mega-factory compact mode, cap drawn parallel corridor belts per edge to 2 representative lines while scaling BOM meters!
      const drawnLines =
        options.megaFactoryCompact && totalLinesNeeded > 4
          ? Math.min(totalLinesNeeded, Math.max(pairCount, 2))
          : totalLinesNeeded;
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
      corridorNextX.set(trackKey, Math.max(curCorridorX, maxTrackX + 4));
      corridorTrackCounter.set(trackKey, baseTrack + drawnLines);
    }
  }

  // Compute tight world bounds snapped to exact 8m x 8m Foundations (+1 foundation margin)
  let maxX = FOUNDATION_M * 4;
  let maxY = FOUNDATION_M * 4;
  for (const m of placedMachines) {
    maxX = Math.max(maxX, m.x + m.widthM);
    maxY = Math.max(maxY, m.y + m.heightM);
  }
  for (const l of placedLogistics) {
    maxX = Math.max(maxX, l.x + l.widthM);
    maxY = Math.max(maxY, l.y + l.heightM);
  }
  for (const c of conduits) {
    for (const p of c.points) {
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
  }

  const foundationsX = Math.max(4, Math.ceil((maxX + FOUNDATION_M) / FOUNDATION_M));
  const foundationsY = Math.max(4, Math.ceil((maxY + FOUNDATION_M) / FOUNDATION_M));
  const widthM = foundationsX * FOUNDATION_M;
  const heightM = foundationsY * FOUNDATION_M;

  // Assemble Physical BOM Summary (including full 1:1 totals for any summarized mega-factory banks!)
  const machCounts = new Map<string, { machineId: string; name: string; icon: string; count: number }>();
  for (const pm of placedMachines) {
    const prev = machCounts.get(pm.machineId);
    if (prev) prev.count++;
    else machCounts.set(pm.machineId, { machineId: pm.machineId, name: pm.machineName, icon: pm.icon, count: 1 });
  }
  for (const extra of extraMachCounts.values()) {
    const prev = machCounts.get(extra.machineId);
    if (prev) prev.count += extra.count;
    else machCounts.set(extra.machineId, { ...extra });
  }

  let splitters = extraSplitters;
  let mergers = extraMergers;
  let prioritySplitters = 0;
  let priorityMergers = 0;
  let rateSplitters = 0;
  let pipeJunctions = extraPipeJunctions;
  for (const l of placedLogistics) {
    if (l.kind === 'splitter') splitters++;
    else if (l.kind === 'merger') mergers++;
    else if (l.kind === 'priority_splitter') prioritySplitters++;
    else if (l.kind === 'priority_merger') priorityMergers++;
    else if (l.kind === 'rate_splitter') rateSplitters++;
    else if (l.kind === 'pipe_junction') pipeJunctions++;
  }

  const beltMap = new Map<string, ConduitLengthEntry>();
  const pipeMap = new Map<string, ConduitLengthEntry>();
  let totalBeltMeters = extraBeltMeters;
  let totalPipeMeters = extraPipeMeters;

  for (const c of conduits) {
    const map = c.form === 'solid' ? beltMap : pipeMap;
    if (c.form === 'solid') totalBeltMeters += c.lengthM;
    else totalPipeMeters += c.lengthM;

    const prev = map.get(c.tierId);
    if (prev) {
      prev.meters += c.lengthM;
      prev.segmentCount++;
    } else {
      map.set(c.tierId, {
        tierId: c.tierId,
        tierName: c.tierName,
        tierIndex: c.tierIndex,
        meters: c.lengthM,
        segmentCount: 1,
      });
    }
  }
  for (const ex of extraBeltMap.values()) {
    const prev = beltMap.get(ex.tierId);
    if (prev) {
      prev.meters += ex.meters;
      prev.segmentCount += ex.segmentCount;
    } else {
      beltMap.set(ex.tierId, { ...ex });
    }
  }
  for (const ex of extraPipeMap.values()) {
    const prev = pipeMap.get(ex.tierId);
    if (prev) {
      prev.meters += ex.meters;
      prev.segmentCount += ex.segmentCount;
    } else {
      pipeMap.set(ex.tierId, { ...ex });
    }
  }

  const drawnFoundations = foundationsX * foundationsY;
  const fullScaleFoundations =
    drawnFoundations + Math.ceil(extraFullScaleAreaM2 / (FOUNDATION_M * FOUNDATION_M));

  const bom: PhysicalBomSummary = {
    foundationsX,
    foundationsY,
    totalFoundations: drawnFoundations,
    fullScaleFoundations,
    machines: Array.from(machCounts.values()).sort((a, b) => b.count - a.count),
    splitters,
    mergers,
    prioritySplitters,
    priorityMergers,
    rateSplitters,
    pipeJunctions,
    beltMetersByTier: Array.from(beltMap.values()).sort((a, b) => a.tierIndex - b.tierIndex),
    pipeMetersByTier: Array.from(pipeMap.values()).sort((a, b) => a.tierIndex - b.tierIndex),
    totalBeltMeters: Math.round(totalBeltMeters),
    totalPipeMeters: Math.round(totalPipeMeters),
  };

  return {
    foundationSizeM: FOUNDATION_M,
    widthM,
    heightM,
    maxBeltTierId: maxBeltTier.id,
    maxBeltTierName: maxBeltTier.name,
    maxBeltRatePerMin: maxBeltTier.ratePerMin,
    maxPipeTierId: maxPipeTier.id,
    maxPipeTierName: maxPipeTier.name,
    maxPipeRatePerMin: maxPipeTier.ratePerMin,
    machines: placedMachines,
    logistics: placedLogistics,
    conduits,
    bankBanners,
    warnings,
    bom,
    stageCount,
    isCompactSummary: summarizedBankCount > 0,
    totalPhysicalMachines,
    summarizedBankCount,
  };
}
