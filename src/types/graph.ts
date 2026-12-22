import type { GameRulesSettings } from './gameRules';
import type { PlannerConstraints } from './plannerConstraints';
import {
  machineSupportsPurity,
  type ModProfileId,
  type ProfileMachine,
} from './profile';

export type ResourceNodePurity = 'impure' | 'normal' | 'pure';

export interface PurityNodeCounts {
  impure: number;
  normal: number;
  pure: number;
}

export const PURITY_MULTIPLIER: Record<ResourceNodePurity, number> = {
  impure: 0.5,
  normal: 1.0,
  pure: 2.0,
};

export function sanitizePurityCounts(
  counts?: Partial<PurityNodeCounts> | null
): PurityNodeCounts | undefined {
  if (!counts) return undefined;
  const impure = Math.max(0, Math.floor(Number(counts.impure) || 0));
  const normal = Math.max(0, Math.floor(Number(counts.normal) || 0));
  const pure = Math.max(0, Math.floor(Number(counts.pure) || 0));
  if (impure + normal + pure <= 0) return undefined;
  return { impure, normal, pure };
}

export function getPurityCountsTotal(counts?: Partial<PurityNodeCounts> | null): number {
  const s = sanitizePurityCounts(counts);
  return s ? s.impure + s.normal + s.pure : 0;
}

export function getDominantPurity(counts?: Partial<PurityNodeCounts> | null): ResourceNodePurity {
  const s = sanitizePurityCounts(counts);
  if (!s) return 'normal';
  if (s.pure >= s.normal && s.pure >= s.impure && s.pure > 0) return 'pure';
  if (s.normal >= s.impure && s.normal > 0) return 'normal';
  return 'impure';
}

export function isMixedPurityCluster(
  node: Pick<MachineNode, 'purityCounts'>,
  machine?: ProfileMachine | null
): boolean {
  return machineSupportsPurity(machine) && getPurityCountsTotal(node.purityCounts) > 0;
}

/**
 * Effective average per-machine purity multiplier.
 * For single-purity nodes: 0.5 (impure), 1.0 (normal), or 2.0 (pure).
 * For mixed-purity clusters (e.g. 1 Pure + 2 Normal = 3 physical miners):
 * returns the weighted average (0.5*imp + 1.0*nrm + 2.0*pur) / total so that
 * `totalOutput = baseRate * clock * machineCount * purityMult` stays exact while
 * `machineCount = total` preserves exact physical miner count, power MW, shards & BOM.
 */
export function getNodePurityMultiplier(
  node: Pick<MachineNode, 'purity' | 'purityCounts'>,
  machine?: ProfileMachine | null
): number {
  if (!machineSupportsPurity(machine)) return 1;
  const counts = sanitizePurityCounts(node.purityCounts);
  if (counts) {
    const total = counts.impure + counts.normal + counts.pure;
    return (
      (counts.impure * PURITY_MULTIPLIER.impure +
        counts.normal * PURITY_MULTIPLIER.normal +
        counts.pure * PURITY_MULTIPLIER.pure) /
      total
    );
  }
  return PURITY_MULTIPLIER[node.purity ?? 'normal'] ?? 1;
}

/**
 * Peak per-machine purity multiplier within this node (used for per-port belt cap checks
 * in Schematic Layout so a Pure miner inside a mixed cluster checks against its true 2x rate).
 */
export function getNodePeakPurityMultiplier(
  node: Pick<MachineNode, 'purity' | 'purityCounts'>,
  machine?: ProfileMachine | null
): number {
  if (!machineSupportsPurity(machine)) return 1;
  const counts = sanitizePurityCounts(node.purityCounts);
  if (counts) {
    if (counts.pure > 0) return PURITY_MULTIPLIER.pure;
    if (counts.normal > 0) return PURITY_MULTIPLIER.normal;
    return PURITY_MULTIPLIER.impure;
  }
  return PURITY_MULTIPLIER[node.purity ?? 'normal'] ?? 1;
}

export function formatMixedPurityCompact(counts?: Partial<PurityNodeCounts> | null): string {
  const s = sanitizePurityCounts(counts);
  if (!s) return '';
  const parts: string[] = [];
  if (s.pure > 0) parts.push(`${s.pure}P`);
  if (s.normal > 0) parts.push(`${s.normal}N`);
  if (s.impure > 0) parts.push(`${s.impure}I`);
  return parts.join('·');
}

export function formatMixedPurityVerbose(counts?: Partial<PurityNodeCounts> | null): string {
  const s = sanitizePurityCounts(counts);
  if (!s) return '';
  const parts: string[] = [];
  if (s.pure > 0) parts.push(`${s.pure} Pure`);
  if (s.normal > 0) parts.push(`${s.normal} Normal`);
  if (s.impure > 0) parts.push(`${s.impure} Impure`);
  return parts.join(', ');
}

export type FactoryNodeKind =
  | 'machine'
  | 'source'
  | 'sink'
  | 'splitter'
  | 'priority_splitter'
  | 'rate_splitter'
  | 'merger'
  | 'priority_merger'
  | 'subgraph'
  | 'note';

export interface NodePosition {
  x: number;
  y: number;
}

export interface BaseFactoryNode {
  id: string;
  kind: FactoryNodeKind;
  position: NodePosition;
  label?: string;
}

export interface MachineNode extends BaseFactoryNode {
  kind: 'machine';
  recipeId: string;
  /** Number of identical machines stacked in this node (default 1). */
  machineCount: number;
  /** Clock speed multiplier (0.01 to 2.5, default 1.0 = 100%). */
  overclock: number;
  /** Somersloops inserted per machine (0 to machine.somersloopSlots). */
  somersloops: number;
  /** Resource node purity for extractors supporting purity (default 'normal' = 1x; 'impure' = 0.5x; 'pure' = 2x). */
  purity?: ResourceNodePurity;
  /**
   * Optional mixed-purity node breakdown for purity-capable extractors (e.g. 1 Pure + 2 Normal).
   * When set with total > 0, machineCount represents the total physical miners (impure + normal + pure).
   */
  purityCounts?: PurityNodeCounts;
  /** When true, solver automatically scales effective machine count to match connected supply/demand. */
  autoScale?: boolean;
}

export interface SourceNode extends BaseFactoryNode {
  kind: 'source';
  itemId: string;
  /** Available supply rate in items or m³ per minute. */
  ratePerMin: number;
  /** When true, this resource is locked to its ratePerMin limit and untouched by Auto-Size All Upstream. */
  locked?: boolean;
  /** When true (and not locked), supplies unlimited demand-driven items so downstream machines never starve. */
  autoSupply?: boolean;
}

export interface SinkNode extends BaseFactoryNode {
  kind: 'sink';
  /** Optional item filter; if omitted accepts any item connected. */
  itemId?: string;
  /** True when inserted as an overflow sink / relief valve. */
  isOverflowSink?: boolean;
  /** 'storage' (default, 0 MW target output / fluid drain) vs 'awesome' (30 MW AWESOME Sink + points). */
  sinkMode?: 'storage' | 'awesome';
  /** Optional profile machineId (e.g. 'faxit_storage_nexus', 'industrial_storage_container') for exact BOM/power/icon. */
  machineId?: string;
  /** Optional throughput cap in items or m³ per minute. */
  rateCapPerMin?: number;
}

export interface SplitterNode extends BaseFactoryNode {
  kind: 'splitter';
  itemId?: string;
}

export interface PrioritySplitterNode extends BaseFactoryNode {
  kind: 'priority_splitter';
  itemId?: string;
  /** Optional explicit primary output edge ID (otherwise uses sourceHandle 'out-priority' / edge.priority === 'primary'). */
  priorityEdgeId?: string;
}

export interface RateSplitterNode extends BaseFactoryNode {
  kind: 'rate_splitter';
  itemId?: string;
  /** Optional profile machineId (e.g. 'conveyor_rate_splitter') for exact BOM/icon. */
  machineId?: string;
  /** Exact per-output max rate limits [Left (out-0), Center (out-1), Right (out-2)]; null = unlimited overflow. */
  outputLimits: [number | null, number | null, number | null];
}

export interface MergerNode extends BaseFactoryNode {
  kind: 'merger';
  itemId?: string;
}

export interface PriorityMergerNode extends BaseFactoryNode {
  kind: 'priority_merger';
  itemId?: string;
  /** Edge ID (or handle 'in-priority') prioritized over secondary inputs. */
  priorityEdgeId?: string;
}

export interface NoteNode extends BaseFactoryNode {
  kind: 'note';
  title?: string;
  text: string;
  color?: string;
}

export interface SubGraphPort {
  id: string;
  label: string;
  itemId: string;
  /** Internal node ID that this boundary port connects to. */
  internalNodeId: string;
  /** Internal handle on that node (optional). */
  internalHandleId?: string;
}

export interface SubGraphNode extends BaseFactoryNode {
  kind: 'subgraph';
  label: string;
  /** Optional accent color key for Outpost header coding (e.g. 'emerald', 'sky', 'amber', 'violet', 'rose'). */
  color?: string;
  nodes: FactoryNode[];
  edges: FactoryEdge[];
  inputPorts: SubGraphPort[];
  outputPorts: SubGraphPort[];
}

export type FactoryNode =
  | MachineNode
  | SourceNode
  | SinkNode
  | SplitterNode
  | PrioritySplitterNode
  | RateSplitterNode
  | MergerNode
  | PriorityMergerNode
  | SubGraphNode
  | NoteNode;

export interface FactoryEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
  itemId: string;
  /** Optional explicit belt/pipe tier ID override for this edge. */
  logisticsTierId?: string;
  /** Explicit priority role when connected to a priority_merger or priority_splitter. */
  priority?: 'primary' | 'secondary';
  /** Optional manual throughput cap / Valve limit in items or m³ per minute. */
  rateLimitPerMin?: number;
}

export interface FactoryGraph {
  nodes: FactoryNode[];
  edges: FactoryEdge[];
}

export const SAVE_SCHEMA_VERSION = 1;

export interface SavedFactoryDocument {
  schemaVersion: number;
  profileId: ModProfileId;
  name: string;
  savedAt: string;
  selectedBeltTierId?: string;
  selectedPipeTierId?: string;
  maxUnlockedTier?: number;
  allowAlternates?: boolean;
  gameRules?: GameRulesSettings;
  plannerConstraints?: PlannerConstraints;
  /** Toggleable Additional Mod layer IDs active when the factory was saved. */
  modLayerIds?: string[];
  graph: FactoryGraph;
}
