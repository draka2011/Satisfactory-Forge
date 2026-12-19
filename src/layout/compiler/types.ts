import type { FactoryEdge, FactoryNode, MachineNode } from '../../types/graph';
import type { ItemForm } from '../../types/profile';
import type { PlacedMachine } from '../types';

/** Flattened (outpost-expanded) leaf graph the compiler passes operate on. */
export interface WorkingGraph {
  nodes: FactoryNode[];
  edges: FactoryEdge[];
}

export interface EndpointRef {
  x: number;
  y: number;
  itemId: string;
  form: ItemForm;
  ratePerMin: number;
}

export interface PlacedNodeAnchor {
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

/** One rendered manifold lane of a machine bank (may represent `repeatLanes` identical lanes). */
export interface RenderedLaneSpec {
  drawnUnits: Array<{ instanceIndex: number; clock: number }>;
  repeatLanes: number;
  actualUnitsPerLane: number;
  logicalLaneIndex: number;
}

/** A machine node's physical expansion plan (count, clocks, lane chunking based on beltCap / pipeCap). */
export interface ExpandedMachinePlan {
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
