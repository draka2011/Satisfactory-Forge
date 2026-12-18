import type {
  FactoryEdge,
  FactoryGraph,
  FactoryNode,
  NoteNode,
  SubGraphNode,
} from '../types/graph';

export type FlatLeafNode = Exclude<FactoryNode, SubGraphNode | NoteNode>;

export interface FlatEdge {
  /** Original edge ID (preserved for UI mapping). */
  id: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
  itemId: string;
  logisticsTierId?: string;
  priority?: 'primary' | 'secondary';
  rateLimitPerMin?: number;
  /** Which SubGraph boundary inputs this edge crosses into. */
  entersSubGraphs: Array<{ subGraphId: string; portId: string }>;
  /** Which SubGraph boundary outputs this edge exits from. */
  exitsSubGraphs: Array<{ subGraphId: string; portId: string }>;
}

export interface FlattenedGraph {
  leafNodes: Map<string, FlatLeafNode>;
  edges: FlatEdge[];
  /** Every SubGraphNode encountered (at any nesting depth). */
  subGraphs: Map<string, SubGraphNode>;
  /** Map from leaf node ID -> array of ancestor SubGraph IDs (outermost to innermost). */
  nodeAncestors: Map<string, string[]>;
  /** Map from SubGraph ID -> all descendant leaf node IDs. */
  subGraphDescendants: Map<string, string[]>;
}

interface SubGraphLookup {
  subGraphs: Map<string, SubGraphNode>;
  localNodeById: Map<string, FactoryNode>;
}

/**
 * Recursively flattens all nested SubGraphNodes into leaf nodes and direct leaf-to-leaf edges,
 * while preserving original node/edge IDs and tracking boundary crossings for SubGraph aggregation.
 */
export function flattenFactoryGraph(graph: FactoryGraph): FlattenedGraph {
  const leafNodes = new Map<string, FlatLeafNode>();
  const subGraphs = new Map<string, SubGraphNode>();
  const nodeAncestors = new Map<string, string[]>();
  const subGraphDescendants = new Map<string, string[]>();
  const allRawEdges: FactoryEdge[] = [];
  const localNodeById = new Map<string, FactoryNode>();

  function collect(nodes: FactoryNode[], edges: FactoryEdge[], ancestors: string[]) {
    for (const node of nodes) {
      if (node.kind === 'note') continue;
      localNodeById.set(node.id, node);
      if (node.kind === 'subgraph') {
        subGraphs.set(node.id, node);
        subGraphDescendants.set(node.id, []);
        collect(node.nodes, node.edges, [...ancestors, node.id]);
      } else {
        leafNodes.set(node.id, node);
        nodeAncestors.set(node.id, ancestors);
        for (const sgId of ancestors) {
          subGraphDescendants.get(sgId)!.push(node.id);
        }
      }
    }
    for (const edge of edges) {
      allRawEdges.push(edge);
    }
  }

  collect(graph.nodes, graph.edges, []);

  const lookup: SubGraphLookup = { subGraphs, localNodeById };

  function resolveOutputEndpoint(
    nodeId: string,
    handle: string | undefined,
    itemId: string,
    exits: Array<{ subGraphId: string; portId: string }>,
    depth = 0
  ): { nodeId: string; handle?: string } | null {
    if (depth > 32) return null;
    const node = lookup.localNodeById.get(nodeId);
    if (!node) return null;
    if (node.kind !== 'subgraph') {
      return { nodeId: node.id, handle };
    }
    const port =
      node.outputPorts.find((p) => p.id === handle) ??
      node.outputPorts.find((p) => p.itemId === itemId) ??
      node.outputPorts[0];
    if (!port) return null;
    exits.push({ subGraphId: node.id, portId: port.id });
    return resolveOutputEndpoint(
      port.internalNodeId,
      port.internalHandleId,
      itemId,
      exits,
      depth + 1
    );
  }

  function resolveInputEndpoint(
    nodeId: string,
    handle: string | undefined,
    itemId: string,
    enters: Array<{ subGraphId: string; portId: string }>,
    depth = 0
  ): { nodeId: string; handle?: string } | null {
    if (depth > 32) return null;
    const node = lookup.localNodeById.get(nodeId);
    if (!node) return null;
    if (node.kind !== 'subgraph') {
      return { nodeId: node.id, handle };
    }
    const port =
      node.inputPorts.find((p) => p.id === handle) ??
      node.inputPorts.find((p) => p.itemId === itemId) ??
      node.inputPorts[0];
    if (!port) return null;
    enters.push({ subGraphId: node.id, portId: port.id });
    return resolveInputEndpoint(
      port.internalNodeId,
      port.internalHandleId,
      itemId,
      enters,
      depth + 1
    );
  }

  const flatEdges: FlatEdge[] = [];
  for (const edge of allRawEdges) {
    const exits: Array<{ subGraphId: string; portId: string }> = [];
    const enters: Array<{ subGraphId: string; portId: string }> = [];
    const src = resolveOutputEndpoint(edge.source, edge.sourceHandle, edge.itemId, exits);
    const tgt = resolveInputEndpoint(edge.target, edge.targetHandle, edge.itemId, enters);
    if (!src || !tgt) continue;
    flatEdges.push({
      id: edge.id,
      source: src.nodeId,
      target: tgt.nodeId,
      sourceHandle: src.handle,
      targetHandle: tgt.handle,
      itemId: edge.itemId,
      logisticsTierId: edge.logisticsTierId,
      priority: edge.priority,
      rateLimitPerMin: edge.rateLimitPerMin,
      entersSubGraphs: enters,
      exitsSubGraphs: exits,
    });
  }

  return {
    leafNodes,
    edges: flatEdges,
    subGraphs,
    nodeAncestors,
    subGraphDescendants,
  };
}
