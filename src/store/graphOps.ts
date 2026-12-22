import type {
  FactoryEdge,
  FactoryGraph,
  FactoryNode,
  SubGraphNode,
  SubGraphPort,
} from '../types/graph';

let idSeq = 1;
export function genId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${idSeq++}`;
}

export function collectUpstreamNodeIds(scope: FactoryGraph, startNodeId: string): Set<string> {
  const upstream = new Set<string>();
  const queue: string[] = [startNodeId];
  const visited = new Set<string>([startNodeId]);

  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const e of scope.edges) {
      if (e.target === cur && !visited.has(e.source)) {
        visited.add(e.source);
        upstream.add(e.source);
        queue.push(e.source);
      }
    }
  }
  return upstream;
}

export function collectDownstreamNodeIds(scope: FactoryGraph, startNodeId: string): Set<string> {
  const downstream = new Set<string>();
  const queue: string[] = [startNodeId];
  const visited = new Set<string>([startNodeId]);

  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const e of scope.edges) {
      if (e.source === cur && !visited.has(e.target)) {
        visited.add(e.target);
        downstream.add(e.target);
        queue.push(e.target);
      }
    }
  }
  return downstream;
}

export function getScopeAtPath(graph: FactoryGraph, path: string[]): FactoryGraph {
  let current: FactoryGraph = graph;
  for (const sgId of path) {
    const sg = current.nodes.find(
      (n): n is SubGraphNode => n.kind === 'subgraph' && n.id === sgId
    );
    if (!sg) return current;
    current = { nodes: sg.nodes, edges: sg.edges };
  }
  return current;
}

export function findNodeScopePath(
  graph: FactoryGraph,
  nodeId: string,
  prefix: string[] = [],
  outpostLabels: string[] = []
): { node: FactoryNode; path: string[]; outpostLabels: string[] } | null {
  const direct = graph.nodes.find((n) => n.id === nodeId);
  if (direct) {
    return { node: direct, path: prefix, outpostLabels };
  }
  for (const n of graph.nodes) {
    if (n.kind === 'subgraph') {
      const found = findNodeScopePath(
        { nodes: n.nodes, edges: n.edges },
        nodeId,
        [...prefix, n.id],
        [...outpostLabels, n.label]
      );
      if (found) return found;
    }
  }
  return null;
}

export function findEdgeScopePath(
  graph: FactoryGraph,
  edgeId: string,
  prefix: string[] = []
): { edge: FactoryEdge; path: string[] } | null {
  const direct = graph.edges.find((e) => e.id === edgeId);
  if (direct) {
    return { edge: direct, path: prefix };
  }
  for (const n of graph.nodes) {
    if (n.kind === 'subgraph') {
      const found = findEdgeScopePath({ nodes: n.nodes, edges: n.edges }, edgeId, [...prefix, n.id]);
      if (found) return found;
    }
  }
  return null;
}

export function getBreadcrumbLabels(
  graph: FactoryGraph,
  path: string[]
): Array<{ id: string | null; label: string }> {
  const crumbs: Array<{ id: string | null; label: string }> = [
    { id: null, label: 'Root Factory' },
  ];
  let current: FactoryGraph = graph;
  for (const sgId of path) {
    const sg = current.nodes.find(
      (n): n is SubGraphNode => n.kind === 'subgraph' && n.id === sgId
    );
    if (!sg) break;
    crumbs.push({ id: sg.id, label: sg.label });
    current = { nodes: sg.nodes, edges: sg.edges };
  }
  return crumbs;
}

export function updateScopeAtPath(
  graph: FactoryGraph,
  path: string[],
  updater: (scope: FactoryGraph) => FactoryGraph
): FactoryGraph {
  if (path.length === 0) {
    return updater(graph);
  }
  const [head, ...rest] = path;
  return {
    ...graph,
    nodes: graph.nodes.map((n) => {
      if (n.kind !== 'subgraph' || n.id !== head) return n;
      const updatedChild = updateScopeAtPath({ nodes: n.nodes, edges: n.edges }, rest, updater);
      return {
        ...n,
        nodes: updatedChild.nodes,
        edges: updatedChild.edges,
      };
    }),
  };
}

export function sanitizeSubGraphPath(graph: FactoryGraph, path: string[]): string[] {
  const valid: string[] = [];
  let current: FactoryGraph = graph;
  for (const sgId of path) {
    const sg = current.nodes.find(
      (n): n is SubGraphNode => n.kind === 'subgraph' && n.id === sgId
    );
    if (!sg) break;
    valid.push(sgId);
    current = { nodes: sg.nodes, edges: sg.edges };
  }
  return valid;
}

export function cloneFragmentWithFreshIds(fragment: FactoryGraph, offset = 48): FactoryGraph {
  const nodeIdMap = new Map<string, string>();
  const portIdMap = new Map<string, string>();
  const edgeIdMap = new Map<string, string>();

  function assignIds(nodes: FactoryNode[], edges: FactoryEdge[]) {
    for (const n of nodes) {
      nodeIdMap.set(n.id, genId(n.kind));
      if (n.kind === 'subgraph') {
        for (const p of n.inputPorts) portIdMap.set(p.id, genId('inport'));
        for (const p of n.outputPorts) portIdMap.set(p.id, genId('outport'));
        assignIds(n.nodes, n.edges);
      }
    }
    for (const e of edges) {
      edgeIdMap.set(e.id, genId('edge'));
    }
  }

  assignIds(fragment.nodes, fragment.edges);

  function buildScope(nodes: FactoryNode[], edges: FactoryEdge[], shift: number): FactoryGraph {
    const clonedNodes: FactoryNode[] = nodes.map((n) => {
      const newId = nodeIdMap.get(n.id)!;
      const nextPos = { x: n.position.x + shift, y: n.position.y + shift };

      if (n.kind === 'subgraph') {
        const inner = buildScope(n.nodes, n.edges, 0);
        const remapPort = (p: SubGraphPort): SubGraphPort => ({
          ...p,
          id: portIdMap.get(p.id) ?? p.id,
          internalNodeId: nodeIdMap.get(p.internalNodeId) ?? p.internalNodeId,
          ...(p.internalHandleId && portIdMap.has(p.internalHandleId)
            ? { internalHandleId: portIdMap.get(p.internalHandleId) }
            : {}),
        });
        return {
          ...n,
          id: newId,
          position: nextPos,
          nodes: inner.nodes,
          edges: inner.edges,
          inputPorts: n.inputPorts.map(remapPort),
          outputPorts: n.outputPorts.map(remapPort),
        };
      }

      if (
        (n.kind === 'priority_merger' || n.kind === 'priority_splitter') &&
        n.priorityEdgeId !== undefined
      ) {
        return {
          ...n,
          id: newId,
          position: nextPos,
          priorityEdgeId: edgeIdMap.get(n.priorityEdgeId),
        };
      }

      return {
        ...n,
        id: newId,
        position: nextPos,
      };
    });

    const clonedEdges: FactoryEdge[] = edges
      .filter((e) => nodeIdMap.has(e.source) && nodeIdMap.has(e.target))
      .map((e) => ({
        ...e,
        id: edgeIdMap.get(e.id)!,
        source: nodeIdMap.get(e.source)!,
        target: nodeIdMap.get(e.target)!,
        ...(e.sourceHandle && portIdMap.has(e.sourceHandle)
          ? { sourceHandle: portIdMap.get(e.sourceHandle) }
          : {}),
        ...(e.targetHandle && portIdMap.has(e.targetHandle)
          ? { targetHandle: portIdMap.get(e.targetHandle) }
          : {}),
      }));

    return { nodes: clonedNodes, edges: clonedEdges };
  }

  return buildScope(fragment.nodes, fragment.edges, offset);
}
