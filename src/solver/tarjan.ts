export interface TarjanScc {
  id: number;
  nodeIds: string[];
  isCyclic: boolean;
}

export interface WeakComponent {
  id: number;
  nodeIds: string[];
  edgeIndices: number[];
}

/**
 * Computes Strongly Connected Components via iterative Tarjan's algorithm,
 * returned in topological order (upstream SCCs before downstream SCCs).
 */
export function computeTarjanSccs(
  nodeIds: string[],
  edges: Array<{ source: string; target: string }>
): { sccs: TarjanScc[]; nodeToScc: Map<string, number> } {
  const adj = new Map<string, string[]>();
  const selfLoop = new Set<string>();
  for (const id of nodeIds) {
    adj.set(id, []);
  }
  for (const e of edges) {
    if (e.source === e.target) {
      selfLoop.add(e.source);
    }
    const list = adj.get(e.source);
    if (list && adj.has(e.target)) {
      list.push(e.target);
    }
  }

  let indexCounter = 0;
  const index = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const rawSccs: Array<{ nodeIds: string[]; isCyclic: boolean }> = [];

  // Iterative Tarjan avoids stack overflow on large deep graphs
  for (const startNode of nodeIds) {
    if (index.has(startNode)) continue;

    const callStack: Array<{ v: string; nextIdx: number }> = [{ v: startNode, nextIdx: 0 }];
    index.set(startNode, indexCounter);
    lowlink.set(startNode, indexCounter);
    indexCounter++;
    stack.push(startNode);
    onStack.add(startNode);

    while (callStack.length > 0) {
      const frame = callStack[callStack.length - 1];
      const neighbors = adj.get(frame.v) ?? [];

      if (frame.nextIdx < neighbors.length) {
        const w = neighbors[frame.nextIdx++];
        if (!index.has(w)) {
          index.set(w, indexCounter);
          lowlink.set(w, indexCounter);
          indexCounter++;
          stack.push(w);
          onStack.add(w);
          callStack.push({ v: w, nextIdx: 0 });
        } else if (onStack.has(w)) {
          lowlink.set(frame.v, Math.min(lowlink.get(frame.v)!, index.get(w)!));
        }
      } else {
        callStack.pop();
        if (callStack.length > 0) {
          const parent = callStack[callStack.length - 1].v;
          lowlink.set(parent, Math.min(lowlink.get(parent)!, lowlink.get(frame.v)!));
        }

        if (lowlink.get(frame.v) === index.get(frame.v)) {
          const comp: string[] = [];
          while (true) {
            const w = stack.pop()!;
            onStack.delete(w);
            comp.push(w);
            if (w === frame.v) break;
          }
          const isCyclic = comp.length > 1 || selfLoop.has(comp[0]);
          rawSccs.push({ nodeIds: comp, isCyclic });
        }
      }
    }
  }

  // Tarjan emits SCCs in reverse topological order -> reverse for upstream-first order
  rawSccs.reverse();

  const sccs: TarjanScc[] = [];
  const nodeToScc = new Map<string, number>();
  rawSccs.forEach((c, idx) => {
    sccs.push({ id: idx, nodeIds: c.nodeIds, isCyclic: c.isCyclic });
    for (const n of c.nodeIds) {
      nodeToScc.set(n, idx);
    }
  });

  return { sccs, nodeToScc };
}

/**
 * Splits graph into weakly connected sub-factories so completely disconnected
 * factories solve in complete isolation.
 */
export function computeWeakComponents(
  nodeIds: string[],
  edges: Array<{ source: string; target: string }>
): WeakComponent[] {
  const undirected = new Map<string, string[]>();
  for (const id of nodeIds) undirected.set(id, []);
  for (const e of edges) {
    if (undirected.has(e.source) && undirected.has(e.target)) {
      undirected.get(e.source)!.push(e.target);
      undirected.get(e.target)!.push(e.source);
    }
  }

  const visited = new Set<string>();
  const nodeToComp = new Map<string, number>();
  const comps: WeakComponent[] = [];

  for (const start of nodeIds) {
    if (visited.has(start)) continue;
    const compId = comps.length;
    const queue = [start];
    visited.add(start);
    const compNodes: string[] = [];

    while (queue.length > 0) {
      const u = queue.shift()!;
      compNodes.push(u);
      nodeToComp.set(u, compId);
      for (const v of undirected.get(u) ?? []) {
        if (!visited.has(v)) {
          visited.add(v);
          queue.push(v);
        }
      }
    }

    comps.push({ id: compId, nodeIds: compNodes, edgeIndices: [] });
  }

  edges.forEach((e, idx) => {
    const cid = nodeToComp.get(e.source);
    if (cid !== undefined && cid === nodeToComp.get(e.target)) {
      comps[cid].edgeIndices.push(idx);
    }
  });

  return comps;
}
