/**
 * Physical Factory Layout compiler — thin orchestrator over the pass modules in `./compiler/`:
 *
 *  1. `stages.ts`          flatten outposts, cycle-safe topological stages, per-stage node groups
 *  2. `planMachines.ts`    per-bank sizing: clocks, belt/pipe lane caps (`laneMath.ts`), band offsets
 *  3. `placeStages.ts`     left→right stage columns: machine banks (`placeMachineBank.ts` +
 *                          `laneManifolds.ts`), sources, sinks, explicit logistics, corridor widths
 *  4. `routeCorridors.ts`  inter-stage trunks: balanced M:N transfers, bus splitters/mergers,
 *                          parallel trunks and top return-bus loopbacks
 *  5. `bom.ts`             foundation grid, physical BOM and final layout assembly
 *
 * Shared mutable state (emitted primitives, id sequences, hidden-BOM extras) lives in `context.ts`.
 */
import type { FactoryGraph } from '../types/graph';
import type { ModProfile } from '../types/profile';
import type { SolverResult } from '../types/solver';
import type { PlannerConstraints } from '../types/plannerConstraints';
import { DEFAULT_LAYOUT_OPTIONS, type LayoutOptions, type PhysicalFactoryLayout } from './types';
import { assembleLayout, buildEmptyLayout } from './compiler/bom';
import { resolveTierCap } from './compiler/conduitGeometry';
import { createCompileContext } from './compiler/context';
import { placeStages } from './compiler/placeStages';
import { planMachines } from './compiler/planMachines';
import { routeCorridors } from './compiler/routeCorridors';
import { assignTopologicalStages, buildWorkingGraph, groupNodesByStage } from './compiler/stages';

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

  const working = buildWorkingGraph(graph);
  const ctx = createCompileContext({
    profile,
    solverResult,
    options,
    constraints,
    maxBeltTier,
    maxBeltIdx,
    maxPipeTier,
    maxPipeIdx,
  });

  if (working.nodes.length === 0) return buildEmptyLayout(ctx);

  // Determine topological stages & detect cyclic loopback edges
  const { stageByNode, loopbackEdgeIds, stageCount } = assignTopologicalStages(
    working.nodes,
    working.edges,
    profile
  );
  const nodesByStage = groupNodesByStage(working.nodes, stageByNode, stageCount);

  const { machinePlans, totalPhysicalMachines, summarizedBankCount } = planMachines(
    ctx,
    working.nodes
  );

  const { anchors, stageRightX } = placeStages(ctx, {
    nodesByStage,
    stageCount,
    edges: working.edges,
    loopbackEdgeIds,
    machinePlans,
  });

  routeCorridors(ctx, { edges: working.edges, anchors, stageRightX, loopbackEdgeIds });

  return assembleLayout(ctx, { stageCount, totalPhysicalMachines, summarizedBankCount });
}
