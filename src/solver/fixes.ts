import type {
  FactoryEdge,
  FactoryGraph,
  FactoryNode,
  PriorityMergerNode,
  SinkNode,
  SplitterNode,
} from '../types/graph';

let fixCounter = 1;
function nextFixId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${fixCounter++}`;
}

/**
 * Pure graph transformation for 1-click fix: INSERT_PRIORITY_MERGER.
 * - If the target edge enters a regular Merger, upgrades that Merger into a PriorityMerger
 *   and marks the target (recycled) edge as priority: 'primary'.
 * - Otherwise inserts a new PriorityMerger directly in front of the target node.
 */
export function applyInsertPriorityMerger(
  graph: FactoryGraph,
  targetEdgeId: string,
  targetNodeId?: string
): FactoryGraph {
  function mutateScope(nodes: FactoryNode[], edges: FactoryEdge[]): {
    nodes: FactoryNode[];
    edges: FactoryEdge[];
    mutated: boolean;
  } {
    const edgeIdx = edges.findIndex((e) => e.id === targetEdgeId);
    if (edgeIdx !== -1) {
      const targetEdge = edges[edgeIdx];
      const mergerId = targetNodeId ?? targetEdge.target;
      const mergerNode = nodes.find((n) => n.id === mergerId);

      if (mergerNode && (mergerNode.kind === 'merger' || mergerNode.kind === 'priority_merger')) {
        const upgraded: PriorityMergerNode = {
          id: mergerNode.id,
          kind: 'priority_merger',
          position: { ...mergerNode.position },
          label: mergerNode.label ?? 'Priority Merger',
          itemId: mergerNode.itemId ?? targetEdge.itemId,
          priorityEdgeId: targetEdge.id,
        };
        const newNodes = nodes.map((n) => (n.id === mergerId ? upgraded : n));
        const newEdges = edges.map((e) => {
          if (e.target !== mergerId) return e;
          if (e.id === targetEdge.id) {
            return { ...e, priority: 'primary' as const, targetHandle: 'in-priority' };
          }
          return { ...e, priority: 'secondary' as const, targetHandle: 'in-secondary' };
        });
        return { nodes: newNodes, edges: newEdges, mutated: true };
      }

      // Otherwise splice a new PriorityMerger onto targetEdge
      const srcNode = nodes.find((n) => n.id === targetEdge.source);
      const tgtNode = nodes.find((n) => n.id === targetEdge.target);
      const midX = ((srcNode?.position.x ?? 0) + (tgtNode?.position.x ?? 240)) / 2;
      const midY = ((srcNode?.position.y ?? 0) + (tgtNode?.position.y ?? 0)) / 2;
      const pmId = nextFixId('pm');
      const pm: PriorityMergerNode = {
        id: pmId,
        kind: 'priority_merger',
        position: { x: midX, y: midY },
        label: 'Priority Merger',
        itemId: targetEdge.itemId,
        priorityEdgeId: targetEdge.id,
      };
      const outEdge: FactoryEdge = {
        id: nextFixId('edge_pm_out'),
        source: pmId,
        target: targetEdge.target,
        targetHandle: targetEdge.targetHandle,
        itemId: targetEdge.itemId,
      };
      const newEdges = edges.map((e) =>
        e.id === targetEdge.id
          ? { ...e, target: pmId, targetHandle: 'in-priority', priority: 'primary' as const }
          : e
      );
      newEdges.push(outEdge);
      return { nodes: [...nodes, pm], edges: newEdges, mutated: true };
    }

    // Recurse into SubGraphs
    let mutated = false;
    const newNodes = nodes.map((n) => {
      if (n.kind !== 'subgraph') return n;
      const res = mutateScope(n.nodes, n.edges);
      if (res.mutated) {
        mutated = true;
        return { ...n, nodes: res.nodes, edges: res.edges };
      }
      return n;
    });
    return { nodes: newNodes, edges, mutated };
  }

  const res = mutateScope(graph.nodes, graph.edges);
  return { nodes: res.nodes, edges: res.edges };
}

/**
 * Pure graph transformation for 1-click fix: INSERT_OVERFLOW_SINK.
 * - If `itemId` is an unconnected byproduct on `targetNodeId`, attaches an Overflow Sink directly.
 * - Otherwise splices a Splitter + Overflow Sink onto `targetEdgeId` so excess drains cleanly.
 */
export function applyInsertOverflowSink(
  graph: FactoryGraph,
  targetEdgeId: string,
  itemId: string,
  targetNodeId?: string
): FactoryGraph {
  function mutateScope(nodes: FactoryNode[], edges: FactoryEdge[]): {
    nodes: FactoryNode[];
    edges: FactoryEdge[];
    mutated: boolean;
  } {
    const edgeIdx = edges.findIndex((e) => e.id === targetEdgeId);
    if (edgeIdx !== -1) {
      const edge = edges[edgeIdx];
      const srcNode = nodes.find((n) => n.id === (targetNodeId ?? edge.source));

      // Case 1: The backed-up byproduct item is a DIFFERENT (unconnected) output of srcNode!
      if (srcNode && edge.itemId !== itemId) {
        const sinkId = nextFixId('overflow_sink');
        const sinkNode: SinkNode = {
          id: sinkId,
          kind: 'sink',
          position: {
            x: srcNode.position.x + 280,
            y: srcNode.position.y + 130,
          },
          label: 'Overflow Sink',
          itemId,
          isOverflowSink: true,
        };
        const sinkEdge: FactoryEdge = {
          id: nextFixId('edge_overflow'),
          source: srcNode.id,
          sourceHandle: `out-${itemId}`,
          target: sinkId,
          itemId,
        };
        return {
          nodes: [...nodes, sinkNode],
          edges: [...edges, sinkEdge],
          mutated: true,
        };
      }

      // Case 2: Splice a Splitter + Overflow Sink onto the congested/recycled edge
      const tgtNode = nodes.find((n) => n.id === edge.target);
      const midX = ((srcNode?.position.x ?? 0) + (tgtNode?.position.x ?? 260)) / 2;
      const midY = ((srcNode?.position.y ?? 0) + (tgtNode?.position.y ?? 0)) / 2;

      const splitterId = nextFixId('overflow_split');
      const sinkId = nextFixId('overflow_sink');

      const splitterNode: SplitterNode = {
        id: splitterId,
        kind: 'splitter',
        position: { x: midX, y: midY },
        label: 'Overflow Splitter',
        itemId: edge.itemId,
      };
      const sinkNode: SinkNode = {
        id: sinkId,
        kind: 'sink',
        position: { x: midX + 40, y: midY + 130 },
        label: 'Overflow Sink',
        itemId: edge.itemId,
        isOverflowSink: true,
      };

      const continueEdge: FactoryEdge = {
        id: nextFixId('edge_cont'),
        source: splitterId,
        target: edge.target,
        targetHandle: edge.targetHandle,
        itemId: edge.itemId,
        priority: edge.priority,
        logisticsTierId: edge.logisticsTierId,
      };
      const sinkEdge: FactoryEdge = {
        id: nextFixId('edge_overflow'),
        source: splitterId,
        target: sinkId,
        itemId: edge.itemId,
      };

      const newEdges = edges.map((e) =>
        e.id === edge.id ? { ...e, target: splitterId, targetHandle: undefined } : e
      );
      newEdges.push(continueEdge, sinkEdge);

      return {
        nodes: [...nodes, splitterNode, sinkNode],
        edges: newEdges,
        mutated: true,
      };
    }

    let mutated = false;
    const newNodes = nodes.map((n) => {
      if (n.kind !== 'subgraph') return n;
      const res = mutateScope(n.nodes, n.edges);
      if (res.mutated) {
        mutated = true;
        return { ...n, nodes: res.nodes, edges: res.edges };
      }
      return n;
    });
    return { nodes: newNodes, edges, mutated };
  }

  const res = mutateScope(graph.nodes, graph.edges);
  return { nodes: res.nodes, edges: res.edges };
}
