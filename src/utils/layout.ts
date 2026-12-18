import dagre from '@dagrejs/dagre';
import type { FactoryGraph, FactoryNode } from '../types/graph';
import { estimateNodeSize } from './alignment';

export interface TidyLayoutOptions {
  /** Building grid spacing to snap nudged positions onto (defaults to 100 px). */
  gridSize?: number;
  /** Whether to snap final tidied coordinates to the building grid (defaults to true). */
  snapToGrid?: boolean;
  /** Optional measured node dimensions from React Flow. */
  measuredDims?: Record<string, { width: number; height: number }>;
  /** Optional subset of node IDs to tidy (e.g. multi-selection); defaults to all non-note nodes. */
  targetNodeIds?: string[];
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function snapCoord(v: number, gridSize: number, enabled: boolean): number {
  if (!enabled || gridSize <= 1) return Math.round(v);
  return Math.round(v / gridSize) * gridSize;
}

/**
 * Arrangement-preserving Tidy / Nudge layout:
 * Keeps every building in the user's existing spatial arrangement, clusters nearly-aligned
 * rows and columns onto crisp grid lines, gently resolves overlaps along the minimum-displacement
 * axis without flipping relative order, and anchors the factory right where it sits.
 */
export function tidyLayoutGraph(
  graph: FactoryGraph,
  options: TidyLayoutOptions = {}
): FactoryGraph {
  const gridSize = Math.max(10, Math.round(options.gridSize ?? 100));
  const snapToGrid = options.snapToGrid !== false;
  const targetSet =
    options.targetNodeIds && options.targetNodeIds.length > 0
      ? new Set(options.targetNodeIds)
      : new Set(graph.nodes.filter((n) => n.kind !== 'note').map((n) => n.id));

  if (targetSet.size === 0) return graph;

  interface WorkItem {
    node: FactoryNode;
    movable: boolean;
    origX: number;
    origY: number;
    x: number;
    y: number;
    w: number;
    h: number;
  }

  const items: WorkItem[] = graph.nodes.map((n) => {
    const sz = estimateNodeSize(n, options.measuredDims);
    return {
      node: n,
      movable: targetSet.has(n.id),
      origX: n.position.x,
      origY: n.position.y,
      x: n.position.x,
      y: n.position.y,
      w: sz.width,
      h: sz.height,
    };
  });

  const movableItems = items.filter((it) => it.movable);
  if (movableItems.length === 0) return graph;

  // 1. Align nearly-vertical Columns (group nodes with close X that are vertically separated)
  const colTol = Math.min(130, Math.max(60, Math.round(gridSize * 0.75)));
  const sortedByX = [...movableItems].sort((a, b) => a.origX - b.origX);
  const colClusters: WorkItem[][] = [];

  for (const item of sortedByX) {
    let bestCluster: WorkItem[] | null = null;
    let bestDist = Infinity;
    for (const cluster of colClusters) {
      const anchorX = median(cluster.map((c) => c.origX));
      const dist = Math.abs(item.origX - anchorX);
      if (dist > colTol) continue;
      // Never pull two side-by-side nodes on the same horizontal row into the same column
      const sharesRow = cluster.some((other) => {
        const dy = Math.abs(
          item.origY + item.h / 2 - (other.origY + other.h / 2)
        );
        return dy < (item.h + other.h) * 0.48;
      });
      if (sharesRow) continue;
      if (dist < bestDist) {
        bestDist = dist;
        bestCluster = cluster;
      }
    }
    if (bestCluster) {
      bestCluster.push(item);
    } else {
      colClusters.push([item]);
    }
  }

  for (const cluster of colClusters) {
    const snappedX = snapCoord(median(cluster.map((c) => c.origX)), gridSize, snapToGrid);
    for (const item of cluster) {
      item.x = snappedX;
    }
  }

  // 2. Align nearly-horizontal Rows (group nodes with close Top or vertical Center that are horizontally separated)
  const rowTol = Math.min(115, Math.max(55, Math.round(gridSize * 0.65)));
  const sortedByY = [...movableItems].sort((a, b) => a.origY - b.origY);
  const rowClusters: WorkItem[][] = [];

  for (const item of sortedByY) {
    let bestCluster: WorkItem[] | null = null;
    let bestDist = Infinity;
    for (const cluster of rowClusters) {
      const anchorTop = median(cluster.map((c) => c.origY));
      const anchorCy = median(cluster.map((c) => c.origY + c.h / 2));
      const distTop = Math.abs(item.origY - anchorTop);
      const distCy = Math.abs(item.origY + item.h / 2 - anchorCy);
      const dist = Math.min(distTop, distCy);
      if (dist > rowTol) continue;
      // Never squash two vertically stacked nodes in the same column onto the same row
      const sharesCol = cluster.some((other) => {
        const dx = Math.abs(
          item.origX + item.w / 2 - (other.origX + other.w / 2)
        );
        return dx < (item.w + other.w) * 0.48;
      });
      if (sharesCol) continue;
      if (dist < bestDist) {
        bestDist = dist;
        bestCluster = cluster;
      }
    }
    if (bestCluster) {
      bestCluster.push(item);
    } else {
      rowClusters.push([item]);
    }
  }

  for (const cluster of rowClusters) {
    const snappedY = snapCoord(median(cluster.map((c) => c.origY)), gridSize, snapToGrid);
    for (const item of cluster) {
      item.y = snappedY;
    }
  }

  // 3. Gentle Overlap Resolution (minimum-displacement axis, preserving original relative ordering)
  const padX = Math.max(36, Math.min(64, Math.round(gridSize * 0.4)));
  const padY = Math.max(32, Math.min(56, Math.round(gridSize * 0.35)));
  const collidable = items.filter((it) => it.movable || it.node.kind !== 'note');

  for (let iter = 0; iter < 32; iter++) {
    let movedAny = false;
    for (let i = 0; i < collidable.length; i++) {
      for (let j = i + 1; j < collidable.length; j++) {
        const a = collidable[i];
        const b = collidable[j];
        if (!a.movable && !b.movable) continue;

        const aCx = a.x + a.w / 2;
        const aCy = a.y + a.h / 2;
        const bCx = b.x + b.w / 2;
        const bCy = b.y + b.h / 2;

        const minDistX = (a.w + b.w) / 2 + padX;
        const minDistY = (a.h + b.h) / 2 + padY;
        const overlapX = minDistX - Math.abs(bCx - aCx);
        const overlapY = minDistY - Math.abs(bCy - aCy);

        if (overlapX > 0.5 && overlapY > 0.5) {
          movedAny = true;
          const origDx = b.origX + b.w / 2 - (a.origX + a.w / 2);
          const origDy = b.origY + b.h / 2 - (a.origY + a.h / 2);

          // Push along axis of minimum penetration (ties broken by user's original separation axis)
          const pushHorizontal =
            Math.abs(overlapX - overlapY) > 8
              ? overlapX < overlapY
              : Math.abs(origDx) >= Math.abs(origDy);

          if (pushHorizontal) {
            const dir = origDx !== 0 ? Math.sign(origDx) : bCx >= aCx ? 1 : -1;
            const shift = overlapX + 2;
            if (a.movable && b.movable) {
              a.x -= dir * shift * 0.5;
              b.x += dir * shift * 0.5;
            } else if (a.movable) {
              a.x -= dir * shift;
            } else {
              b.x += dir * shift;
            }
          } else {
            const dir = origDy !== 0 ? Math.sign(origDy) : bCy >= aCy ? 1 : -1;
            const shift = overlapY + 2;
            if (a.movable && b.movable) {
              a.y -= dir * shift * 0.5;
              b.y += dir * shift * 0.5;
            } else if (a.movable) {
              a.y -= dir * shift;
            } else {
              b.y += dir * shift;
            }
          }
        }
      }
    }
    if (!movedAny) break;
  }

  // 4. Final Overlap-Safe Grid Snap (snap each moved node to gridSize without re-introducing overlaps)
  const boxesOverlap = (
    ax: number,
    ay: number,
    aw: number,
    ah: number,
    bx: number,
    by: number,
    bw: number,
    bh: number
  ) => {
    const clearX = 18;
    const clearY = 16;
    return (
      ax < bx + bw + clearX &&
      ax + aw + clearX > bx &&
      ay < by + bh + clearY &&
      ay + ah + clearY > by
    );
  };

  // Process nodes near their original anchor first so central columns stay rock-solid
  const placed: Array<{ x: number; y: number; w: number; h: number }> = collidable
    .filter((it) => !it.movable)
    .map((it) => ({ x: it.x, y: it.y, w: it.w, h: it.h }));

  const snapOrder = [...movableItems].sort(
    (a, b) => Math.hypot(a.x - a.origX, a.y - a.origY) - Math.hypot(b.x - b.origX, b.y - b.origY)
  );

  for (const item of snapOrder) {
    let sx = snapCoord(item.x, gridSize, snapToGrid);
    let sy = snapCoord(item.y, gridSize, snapToGrid);

    if (snapToGrid && gridSize > 1) {
      const collidesAt = (cx: number, cy: number) =>
        placed.some((p) => boxesOverlap(cx, cy, item.w, item.h, p.x, p.y, p.w, p.h));

      if (collidesAt(sx, sy)) {
        // Search nearby grid cells ordered by distance from relaxed (item.x, item.y)
        const candidates: Array<{ x: number; y: number; dist: number }> = [];
        for (let dy = -3; dy <= 3; dy++) {
          for (let dx = -3; dx <= 3; dx++) {
            if (dx === 0 && dy === 0) continue;
            const cx = sx + dx * gridSize;
            const cy = sy + dy * gridSize;
            candidates.push({ x: cx, y: cy, dist: Math.hypot(cx - item.x, cy - item.y) });
          }
        }
        candidates.sort((a, b) => a.dist - b.dist);
        const free = candidates.find((c) => !collidesAt(c.x, c.y));
        if (free) {
          sx = free.x;
          sy = free.y;
        }
      }
    }

    item.x = sx;
    item.y = sy;
    placed.push({ x: sx, y: sy, w: item.w, h: item.h });
  }

  const nextPosById = new Map<string, { x: number; y: number }>();
  for (const item of movableItems) {
    nextPosById.set(item.node.id, { x: Math.round(item.x), y: Math.round(item.y) });
  }

  return {
    ...graph,
    nodes: graph.nodes.map((n) =>
      nextPosById.has(n.id) ? { ...n, position: nextPosById.get(n.id)! } : n
    ),
  };
}

/**
 * Runs a full left-to-right Dagre rebuild from scratch (ignores prior positions),
 * preserving NoteNodes cleanly. Used for fresh Wizard layouts or explicit "Rebuild LR" resets.
 */
export function autoLayoutGraph(graph: FactoryGraph, gridSize = 100): FactoryGraph {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'LR', nodesep: 65, ranksep: 135, marginx: 40, marginy: 40 });
  g.setDefaultEdgeLabel(() => ({}));

  for (const n of graph.nodes) {
    if (n.kind === 'note') continue;
    const width =
      n.kind === 'machine'
        ? 265
        : n.kind === 'subgraph'
          ? 270
          : n.kind === 'source' || n.kind === 'sink'
            ? 190
            : 165;
    const height =
      n.kind === 'machine' ? 155 : n.kind === 'subgraph' ? 160 : 76;
    g.setNode(n.id, { width, height });
  }

  for (const e of graph.edges) {
    if (g.hasNode(e.source) && g.hasNode(e.target)) {
      g.setEdge(e.source, e.target);
    }
  }

  dagre.layout(g);

  return {
    ...graph,
    nodes: graph.nodes.map((n) => {
      if (n.kind === 'note') return n;
      const pos = g.node(n.id);
      if (!pos) return n;
      const rawX = pos.x - pos.width / 2;
      const rawY = pos.y - pos.height / 2;
      return {
        ...n,
        position: {
          x: gridSize > 1 ? Math.round(rawX / gridSize) * gridSize : Math.round(rawX),
          y: gridSize > 1 ? Math.round(rawY / gridSize) * gridSize : Math.round(rawY),
        },
      };
    }),
  };
}
