import type { FactoryEdge, FactoryGraph, FactoryNode } from '../../types/graph';
import type { ModProfile } from '../../types/profile';
import { flattenFactoryGraph } from '../../solver/flatten';
import type { WorkingGraph } from './types';

/**
 * Flatten the provided scope graph so any Outposts (SubGraphNodes) within the active or root scope
 * expand cleanly into physical buildings and connected boundary belts instead of vanishing.
 */
export function buildWorkingGraph(graph: FactoryGraph): WorkingGraph {
  const flat = flattenFactoryGraph(graph);
  return {
    nodes: Array.from(flat.leafNodes.values()),
    edges: flat.edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceHandle,
      targetHandle: e.targetHandle,
      itemId: e.itemId,
      logisticsTierId: e.logisticsTierId,
      priority: e.priority,
      rateLimitPerMin: e.rateLimitPerMin,
    })),
  };
}

/**
 * Cycle-safe topological stage assignment:
 * Sources/extractors sit in Stage 0; production stages advance left-to-right;
 * Sinks sit in the rightmost stage; backward edges in cyclic SCCs are flagged as loopbacks.
 */
export function assignTopologicalStages(
  nodes: FactoryNode[],
  edges: FactoryEdge[],
  profile: ModProfile
): { stageByNode: Map<string, number>; loopbackEdgeIds: Set<string>; stageCount: number } {
  const activeNodes = nodes.filter((n) => n.kind !== 'note' && n.kind !== 'subgraph');
  const nodeById = new Map(activeNodes.map((n) => [n.id, n]));
  const stageByNode = new Map<string, number>();

  // Break cycles cleanly via DFS back-edge detection starting from sources/0-indegree nodes
  const outAdj = new Map<string, FactoryEdge[]>();
  const inDegree = new Map<string, number>();
  for (const n of activeNodes) {
    outAdj.set(n.id, []);
    inDegree.set(n.id, 0);
  }
  for (const e of edges) {
    if (!nodeById.has(e.source) || !nodeById.has(e.target)) continue;
    outAdj.get(e.source)!.push(e);
    inDegree.set(e.target, (inDegree.get(e.target) ?? 0) + 1);
  }

  const loopbackEdgeIds = new Set<string>();
  const color = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=done

  // Prioritize sources & 0-indegree nodes as DFS roots so forward flow stays left-to-right
  const roots = [...activeNodes].sort((a, b) => {
    const aSrc = a.kind === 'source' ? 0 : (inDegree.get(a.id) ?? 0) === 0 ? 1 : 2;
    const bSrc = b.kind === 'source' ? 0 : (inDegree.get(b.id) ?? 0) === 0 ? 1 : 2;
    if (aSrc !== bSrc) return aSrc - bSrc;
    return a.position.x - b.position.x;
  });

  function dfs(u: string) {
    color.set(u, 1);
    for (const e of outAdj.get(u) ?? []) {
      const v = e.target;
      const c = color.get(v) ?? 0;
      if (c === 1) {
        loopbackEdgeIds.add(e.id);
      } else if (c === 0) {
        dfs(v);
      }
    }
    color.set(u, 2);
  }

  for (const r of roots) {
    if ((color.get(r.id) ?? 0) === 0) dfs(r.id);
  }

  // Kahn's longest-path topological leveling on the acyclic edges
  const dagIn = new Map<string, number>();
  const dagOut = new Map<string, string[]>();
  for (const n of activeNodes) {
    dagIn.set(n.id, 0);
    dagOut.set(n.id, []);
  }
  for (const e of edges) {
    if (loopbackEdgeIds.has(e.id)) continue;
    if (!nodeById.has(e.source) || !nodeById.has(e.target)) continue;
    dagOut.get(e.source)!.push(e.target);
    dagIn.set(e.target, (dagIn.get(e.target) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const n of activeNodes) {
    if ((dagIn.get(n.id) ?? 0) === 0) {
      const isExtractor =
        n.kind === 'machine' &&
        profile.machines[profile.recipes[n.recipeId]?.machineId ?? '']?.category === 'extraction';
      stageByNode.set(n.id, n.kind === 'source' || isExtractor ? 0 : 1);
      queue.push(n.id);
    }
  }

  while (queue.length > 0) {
    const u = queue.shift()!;
    const su = stageByNode.get(u) ?? 0;
    for (const v of dagOut.get(u) ?? []) {
      const nextStage = Math.max(stageByNode.get(v) ?? 0, su + 1);
      stageByNode.set(v, nextStage);
      const rem = (dagIn.get(v) ?? 1) - 1;
      dagIn.set(v, rem);
      if (rem === 0) queue.push(v);
    }
  }

  // Normalize stages so minimum stage is 0, and push terminal sinks cleanly to the right of their feeders
  let minStage = Infinity;
  for (const s of stageByNode.values()) {
    if (s < minStage) minStage = s;
  }
  if (!Number.isFinite(minStage)) minStage = 0;

  let maxStage = 0;
  for (const [id, s] of stageByNode.entries()) {
    const norm = s - minStage;
    stageByNode.set(id, norm);
    if (norm > maxStage) maxStage = norm;
  }

  return {
    stageByNode,
    loopbackEdgeIds,
    stageCount: activeNodes.length > 0 ? maxStage + 1 : 0,
  };
}

/** Group nodes by stage, preserving user's vertical ordering from Flow View. */
export function groupNodesByStage(
  nodes: FactoryNode[],
  stageByNode: Map<string, number>,
  stageCount: number
): FactoryNode[][] {
  const nodesByStage: FactoryNode[][] = Array.from({ length: stageCount }, () => []);
  for (const n of nodes) {
    const st = stageByNode.get(n.id) ?? 0;
    nodesByStage[st].push(n);
  }
  for (const list of nodesByStage) {
    list.sort((a, b) => a.position.y - b.position.y);
  }
  return nodesByStage;
}
