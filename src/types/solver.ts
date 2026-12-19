import type { PlannerConstraints } from './plannerConstraints';

export interface RationalValue {
  value: number;
  numerator: number;
  denominator: number;
  formatted: string;
}

export type EdgeDiagnosticCode =
  | 'STARVED_INPUT'
  | 'BACKED_UP_BYPRODUCT'
  | 'CYCLIC_DEADLOCK'
  | 'BELT_PIPE_EXCEEDED';

export type SuggestedFixAction =
  | 'INSERT_PRIORITY_MERGER'
  | 'INSERT_OVERFLOW_SINK';

export interface EdgeDiagnostic {
  code: EdgeDiagnosticCode;
  severity: 'error' | 'warning';
  message: string;
  explanation: string;
  sccId?: number;
  suggestedFix?: {
    action: SuggestedFixAction;
    label: string;
    targetNodeId?: string;
    targetEdgeId: string;
    itemId: string;
  };
}

export interface SolvedEdgeState {
  edgeId: string;
  itemId: string;
  /** Actual steady-state flow rate per minute. */
  flowPerMin: number;
  flowRational: RationalValue;
  /** Expected nominal flow if upstream/downstream ran at 100%. */
  nominalPerMin: number;
  /** Utilization ratio relative to nominal (0..1+). */
  utilization: number;
  /** Selected logistics tier rate cap (belt or pipe). */
  capacityPerMin: number;
  /** Number of parallel belts/pipes needed if exceeding capacity. */
  requiredLines: number;
  exceedsLogistics: boolean;
  diagnostics: EdgeDiagnostic[];
}

export interface SolvedNodeState {
  nodeId: string;
  /** Effective utilization fraction of configured capacity (0.0 to 1.0). */
  utilization: number;
  utilizationRational: RationalValue;
  /** Effective active machine-equivalents (machineCount * overclock * utilization). */
  effectiveSpeed: number;
  /** For autoScale machines: solved machine count needed to match connected supply/demand. */
  computedMachineCount?: number;
  /** Output multiplier from Somersloops (1.0 to 2.0). */
  somersloopOutputMultiplier: number;
  /** Power multiplier from Somersloops: (1 + sloopRatio)^2 (1.0 to 4.0). */
  somersloopPowerMultiplier: number;
  /** Power consumed in MW (min/avg/max for variable power machines). */
  powerConsumedMW: {
    min: number;
    avg: number;
    max: number;
  };
  /** Power generated in MW (for power/boiler machines). */
  powerGeneratedMW: number;
  /** Aggregated input/output rates (especially useful for SubGraphNodes). */
  inputRates: Record<string, number>;
  outputRates: Record<string, number>;
  /** Health status for badges & collapsed SubGraph macro-nodes. */
  status: 'ok' | 'starved' | 'backed_up' | 'deadlocked' | 'over_capacity' | 'idle';
  sccId?: number;
  /** For SubGraphNodes: aggregated power across all nested nodes. */
  nestedPowerConsumedMW?: { min: number; avg: number; max: number };
  nestedPowerGeneratedMW?: number;
}

export interface PowerSummary {
  consumedMinMW: number;
  consumedAvgMW: number;
  consumedMaxMW: number;
  generatedMW: number;
  /** Total Alien Power Augmenter grid-wide boost percentage (e.g. 10 or 30). */
  powerBoostPercent: number;
  /** Effective generated MW after applying powerBoostPercent. */
  boostedGeneratedMW: number;
  boilerGeneratedMW: number;
  netAvgMW: number;
  totalSomersloops: number;
  totalPowerShards: number;
}

export interface BomEntry {
  itemId: string;
  amount: number;
}

export interface MachineSummaryEntry {
  machineId: string;
  exactCount: number;
  buildCount: number;
}

export interface FactoryIoEntry {
  itemId: string;
  ratePerMin: number;
}

export interface MissingInputEntry {
  itemId: string;
  missingPerMin: number;
  nodeIds: string[];
}

export interface FactoryIoSummary {
  inputs: FactoryIoEntry[];
  outputs: FactoryIoEntry[];
  missingInputs: MissingInputEntry[];
}

export interface SccSummary {
  id: number;
  nodeIds: string[];
  isCyclic: boolean;
  hasDeadlock: boolean;
  recycleRatio?: number;
  reason?: string;
}

export interface SolverOptions {
  selectedBeltTierId?: string;
  selectedPipeTierId?: string;
  /** Maximum iterations for bounded splitter fairness clamping (default 16). */
  maxFairnessIterations?: number;
  /** Planner preferences (No Underclock / No Overclock / No Somersloops) applied to every machine. */
  constraints?: PlannerConstraints;
}

export interface SolverResult {
  solveTimeMs: number;
  status: 'optimal' | 'suboptimal' | 'error';
  error?: string;
  nodes: Record<string, SolvedNodeState>;
  edges: Record<string, SolvedEdgeState>;
  sccs: SccSummary[];
  power: PowerSummary;
  bom: BomEntry[];
  machineSummary: MachineSummaryEntry[];
  factoryIO: FactoryIoSummary;
  /** Total AWESOME Sink / Tribute Altar points per minute across all sinks. */
  sinkPointsPerMin: number;
  /** Any diagnostics across the graph for quick inspector lookup. */
  diagnosticsByEdge: Record<string, EdgeDiagnostic[]>;
}
