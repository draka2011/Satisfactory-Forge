import type { FactoryGraph } from '../types/graph';
import { MAX_HISTORY } from './persistence';

const MEDIUM_GRAPH_NODE_THRESHOLD = 150;
const LARGE_GRAPH_NODE_THRESHOLD = 500;
const MEDIUM_HISTORY_LIMIT = 25;
const LARGE_HISTORY_LIMIT = 12;

/**
 * Recursively counts all nodes in a FactoryGraph, including nodes nested inside `subgraph` nodes.
 */
export function countGraphNodes(graph: FactoryGraph): number {
  let count = 0;
  for (const node of graph.nodes) {
    count += 1;
    if (node.kind === 'subgraph') {
      count += countGraphNodes({ nodes: node.nodes, edges: node.edges });
    }
  }
  return count;
}

/**
 * Adaptive undo/redo depth guard that bounds retained graph snapshots on very large factories:
 * - <= 150 nodes -> MAX_HISTORY (50)
 * - 151..500 nodes -> 25
 * - > 500 nodes -> 12
 */
export function getAdaptiveHistoryLimit(graph: FactoryGraph): number {
  const nodeCount = countGraphNodes(graph);
  if (nodeCount > LARGE_GRAPH_NODE_THRESHOLD) return LARGE_HISTORY_LIMIT;
  if (nodeCount > MEDIUM_GRAPH_NODE_THRESHOLD) return MEDIUM_HISTORY_LIMIT;
  return MAX_HISTORY;
}

/**
 * Appends `previousGraph` to the undo stack unless the commit is a reference no-op
 * (`previousGraph === nextGraph`), slicing to the adaptive history limit for `nextGraph`.
 */
export function pushUndoSnapshot(
  past: FactoryGraph[],
  previousGraph: FactoryGraph,
  nextGraph: FactoryGraph
): FactoryGraph[] {
  if (previousGraph === nextGraph) return past;
  const limit = getAdaptiveHistoryLimit(nextGraph);
  if (limit <= 0) return [];
  const keepCount = Math.max(0, limit - 1);
  const trimmed = keepCount === 0 ? [] : past.slice(-keepCount);
  return [...trimmed, previousGraph];
}

/**
 * Prepends `currentGraph` to the redo stack and slices to the adaptive history limit.
 */
export function pushRedoSnapshot(
  future: FactoryGraph[],
  currentGraph: FactoryGraph
): FactoryGraph[] {
  const limit = getAdaptiveHistoryLimit(currentGraph);
  if (limit <= 0) return [];
  return [currentGraph, ...future.slice(0, Math.max(0, limit - 1))];
}
