import type { ItemForm } from '../types/profile';

export type LayoutClockMode = 'underclock_last' | 'balanced_even';
export type LayoutDistributionMode = 'manifold' | 'load_balanced';
export type LayoutBeltTierStrategy = 'optimize_per_segment' | 'uniform_max';
export type LayoutScopeMode = 'active' | 'flattened';
export type LayoutColorMode = 'by_item' | 'by_tier';

export interface LayoutOptions {
  clockMode: LayoutClockMode;
  distributionMode: LayoutDistributionMode;
  beltTierStrategy: LayoutBeltTierStrategy;
  scopeMode: LayoutScopeMode;
  colorMode: LayoutColorMode;
  includeIdleMachines: boolean;
  showFoundations: boolean;
  showConduits: boolean;
  showLogistics: boolean;
  showLabels: boolean;
  /** Automatically summarize giant banks (> 4 lanes or > 64 units) into representative lanes while preserving exact 1:1 BOM counts. */
  megaFactoryCompact: boolean;
}

export const DEFAULT_LAYOUT_OPTIONS: LayoutOptions = {
  clockMode: 'underclock_last',
  distributionMode: 'manifold',
  beltTierStrategy: 'optimize_per_segment',
  scopeMode: 'flattened',
  colorMode: 'by_item',
  includeIdleMachines: true,
  showFoundations: true,
  showConduits: true,
  showLogistics: true,
  showLabels: true,
  megaFactoryCompact: true,
};

export interface LayoutPort {
  id: string;
  direction: 'in' | 'out';
  itemId: string;
  form: ItemForm;
  /** Absolute floorplan coordinate in meters. */
  x: number;
  y: number;
  ratePerMin: number;
}

export interface PlacedMachine {
  id: string;
  sourceNodeId: string;
  machineId: string;
  machineName: string;
  recipeId: string;
  recipeName: string;
  icon: string;
  /** 1-based index within the expanded bank (e.g. #1, #2, #3). */
  instanceIndex: number;
  /** Total physical instances expanded from this node. */
  instanceTotal: number;
  /** Manifold sub-lane index (0-based) created due to belt/pipe tier limits. */
  laneIndex: number;
  /** Total parallel lanes for this bank. */
  laneCount: number;
  /** Effective clock speed multiplier for this physical unit (e.g. 1.0 = 100%, 0.5 = 50%). */
  clockSpeed: number;
  somersloops: number;
  /** Top-left coordinate in Satisfactory meters. */
  x: number;
  y: number;
  /** Length along X (belt flow axis) in meters. */
  widthM: number;
  /** Width along Y (stacking axis) in meters. */
  heightM: number;
  ports: LayoutPort[];
  status: 'ok' | 'starved' | 'backed_up' | 'deadlocked' | 'idle' | 'over_capacity';
  /** Number of identical parallel lanes this rendered unit represents (1 for normal 1:1 layouts). */
  representedLanes?: number;
}

export interface BankSummaryBanner {
  id: string;
  sourceNodeId: string;
  x: number;
  y: number;
  widthM: number;
  heightM: number;
  repeatCount: number;
  totalUnits: number;
  unitsPerLane: number;
  machineName: string;
  recipeName: string;
}

export type PlacedLogisticsKind =
  | 'splitter'
  | 'merger'
  | 'priority_splitter'
  | 'priority_merger'
  | 'rate_splitter'
  | 'pipe_junction'
  | 'source_port'
  | 'sink_building';

export interface PlacedLogistics {
  id: string;
  sourceNodeId?: string;
  kind: PlacedLogisticsKind;
  label: string;
  itemId?: string;
  icon?: string;
  /** Top-left coordinate in Satisfactory meters. */
  x: number;
  y: number;
  widthM: number;
  heightM: number;
  throughputPerMin: number;
  /** Optional metadata e.g. Rate Splitter L/C/R limits or Source locked badge. */
  badge?: string;
  /** Optional profile machineId (e.g. awesome_sink / storage_container) for exact buildCost lookup. */
  machineId?: string;
}

export interface RoutedConduit {
  id: string;
  itemId: string;
  itemName: string;
  form: ItemForm;
  ratePerMin: number;
  tierId: string;
  tierName: string;
  tierIndex: number;
  tierCapacityPerMin: number;
  exceedsMaxTier: boolean;
  isLoopback: boolean;
  /** Orthogonal polyline vertices in Satisfactory meters. */
  points: Array<{ x: number; y: number }>;
  lengthM: number;
}

export interface LayoutWarning {
  id: string;
  code:
    | 'BELT_TIER_TOO_LOW'
    | 'IDLE_OR_DEADLOCKED'
    | 'EMPTY_GRAPH'
    | 'MEGA_FACTORY_COMPACT'
    | 'BALANCER_LOOPBACK_OVERHEAD'
    | 'BALANCER_FALLBACK_MANIFOLD';
  severity: 'warning' | 'error' | 'info';
  message: string;
  nodeId?: string;
}

export interface ConduitLengthEntry {
  tierId: string;
  tierName: string;
  tierIndex: number;
  meters: number;
  segmentCount: number;
}

export interface BuildCostEntry {
  itemId: string;
  name: string;
  icon: string;
  amount: number;
  /** Number of inventory stacks needed (ceil(amount / stackSize)). */
  stacks: number;
}

export interface PhysicalBomSummary {
  foundationsX: number;
  foundationsY: number;
  totalFoundations: number;
  /** True 1:1 foundation area when mega-factory bank summarization is active. */
  fullScaleFoundations: number;
  machines: Array<{ machineId: string; name: string; icon: string; count: number }>;
  splitters: number;
  mergers: number;
  prioritySplitters: number;
  priorityMergers: number;
  rateSplitters: number;
  pipeJunctions: number;
  beltMetersByTier: ConduitLengthEntry[];
  pipeMetersByTier: ConduitLengthEntry[];
  totalBeltMeters: number;
  totalPipeMeters: number;
  /** Total proper interior crossings between distinct routed conduits (belts and pipes). */
  conduitCrossings: number;
  /** Proper interior crossings involving at least one solid conveyor belt. */
  beltCrossings: number;
  /** Aggregated material build cost for all placed buildings, sinks, splitters, mergers & pipe junctions. */
  buildCost: BuildCostEntry[];
  /** Aggregated material build cost for the floorplan's 8m × 8m foundations. */
  foundationBuildCost: BuildCostEntry[];
}

export interface PhysicalFactoryLayout {
  /** Foundation size in meters (always 8 m in Satisfactory). */
  foundationSizeM: number;
  /** Total floorplan bounds in meters (exact multiple of 8 m). */
  widthM: number;
  heightM: number;
  maxBeltTierId: string;
  maxBeltTierName: string;
  maxBeltRatePerMin: number;
  maxPipeTierId: string;
  maxPipeTierName: string;
  maxPipeRatePerMin: number;
  machines: PlacedMachine[];
  logistics: PlacedLogistics[];
  conduits: RoutedConduit[];
  bankBanners: BankSummaryBanner[];
  warnings: LayoutWarning[];
  bom: PhysicalBomSummary;
  stageCount: number;
  /** True when at least one giant bank was summarized into representative lanes. */
  isCompactSummary: boolean;
  /** True 1:1 physical machine count across the entire factory (including summarized lanes). */
  totalPhysicalMachines: number;
  /** Number of giant machine banks summarized in compact mode. */
  summarizedBankCount: number;
}
