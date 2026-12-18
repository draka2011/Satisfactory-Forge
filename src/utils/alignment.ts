import type { FactoryGraph, FactoryNode } from '../types/graph';

export interface NodeRect {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AlignmentGuide {
  orientation: 'horizontal' | 'vertical';
  /** Coordinate in React Flow space (y for horizontal, x for vertical). */
  coord: number;
  /** Whether start (top/left), center (middle), or end (bottom/right) aligned. */
  alignType: 'start' | 'center' | 'end';
  /** Flow-space span from minimum to maximum aligned box along the perpendicular axis. */
  spanStart: number;
  spanEnd: number;
  /** Reference points on stationary matched boxes for visual markers. */
  matchedAnchors: Array<{ x: number; y: number }>;
  matchedNodeIds: string[];
}

export interface AlignmentComputationResult {
  snappedX: number;
  snappedY: number;
  guides: AlignmentGuide[];
}

export function estimateNodeSize(
  node: FactoryNode,
  measuredDims?: Record<string, { width: number; height: number }>
): { width: number; height: number } {
  const m = measuredDims?.[node.id];
  if (m && m.width > 0 && m.height > 0) return m;
  const width =
    node.kind === 'machine'
      ? 250
      : node.kind === 'subgraph'
        ? 255
        : node.kind === 'note'
          ? 200
          : node.kind === 'source' || node.kind === 'sink'
            ? 180
            : 155;
  const height =
    node.kind === 'machine'
      ? 140
      : node.kind === 'subgraph'
        ? 145
        : node.kind === 'note'
          ? 90
          : 66;
  return { width, height };
}

/**
 * Computes full-canvas horizontal & vertical alignment guidelines (and optional magnetic snap)
 * between a dragged node rectangle and all stationary nodes in the active scope, regardless of
 * how far apart they sit on the canvas.
 */
export function computeAlignmentGuides(
  dragged: NodeRect,
  others: NodeRect[],
  options: {
    /** When true, applies magnetic snapping to the closest aligned guide within threshold. */
    magneticSnap: boolean;
    /** Max pixel delta to magnetically pull/highlight alignment. */
    threshold?: number;
  }
): AlignmentComputationResult {
  const threshold = options.threshold ?? (options.magneticSnap ? 10 : 3);
  if (others.length === 0) {
    return { snappedX: dragged.x, snappedY: dragged.y, guides: [] };
  }

  const dragXs: Array<{ type: 'start' | 'center' | 'end'; val: number; offset: number }> = [
    { type: 'start', val: dragged.x, offset: 0 },
    { type: 'center', val: dragged.x + dragged.width / 2, offset: dragged.width / 2 },
    { type: 'end', val: dragged.x + dragged.width, offset: dragged.width },
  ];

  const dragYs: Array<{ type: 'start' | 'center' | 'end'; val: number; offset: number }> = [
    { type: 'start', val: dragged.y, offset: 0 },
    { type: 'center', val: dragged.y + dragged.height / 2, offset: dragged.height / 2 },
    { type: 'end', val: dragged.y + dragged.height, offset: dragged.height },
  ];

  // Find best vertical (X) alignment match
  let bestXDelta = Infinity;
  let bestXCoord: number | null = null;
  let bestXOffset = 0;
  let bestXType: 'start' | 'center' | 'end' = 'start';

  for (const other of others) {
    const oXs = [other.x, other.x + other.width / 2, other.x + other.width];
    for (const dx of dragXs) {
      for (const ox of oXs) {
        const delta = Math.abs(dx.val - ox);
        if (delta <= threshold) {
          // Prefer exact match, then start/center over end on ties
          const pri = dx.type === 'start' ? 0 : dx.type === 'center' ? 0.01 : 0.02;
          const score = delta + pri;
          if (score < bestXDelta) {
            bestXDelta = score;
            bestXCoord = ox;
            bestXOffset = dx.offset;
            bestXType = dx.type;
          }
        }
      }
    }
  }

  // Find best horizontal (Y) alignment match
  let bestYDelta = Infinity;
  let bestYCoord: number | null = null;
  let bestYOffset = 0;
  let bestYType: 'start' | 'center' | 'end' = 'start';

  for (const other of others) {
    const oYs = [other.y, other.y + other.height / 2, other.y + other.height];
    for (const dy of dragYs) {
      for (const oy of oYs) {
        const delta = Math.abs(dy.val - oy);
        if (delta <= threshold) {
          const pri = dy.type === 'start' ? 0 : dy.type === 'center' ? 0.01 : 0.02;
          const score = delta + pri;
          if (score < bestYDelta) {
            bestYDelta = score;
            bestYCoord = oy;
            bestYOffset = dy.offset;
            bestYType = dy.type;
          }
        }
      }
    }
  }

  const snappedX =
    options.magneticSnap && bestXCoord !== null ? Math.round(bestXCoord - bestXOffset) : dragged.x;
  const snappedY =
    options.magneticSnap && bestYCoord !== null ? Math.round(bestYCoord - bestYOffset) : dragged.y;

  const guides: AlignmentGuide[] = [];
  const matchEps = options.magneticSnap ? 1.5 : threshold;

  if (bestXCoord !== null) {
    const matchedNodeIds: string[] = [];
    const matchedAnchors: Array<{ x: number; y: number }> = [];
    let minY = snappedY;
    let maxY = snappedY + dragged.height;

    for (const other of others) {
      const oXs = [other.x, other.x + other.width / 2, other.x + other.width];
      if (oXs.some((ox) => Math.abs(ox - bestXCoord!) <= matchEps)) {
        matchedNodeIds.push(other.id);
        matchedAnchors.push({ x: bestXCoord, y: other.y + other.height / 2 });
        if (other.y < minY) minY = other.y;
        if (other.y + other.height > maxY) maxY = other.y + other.height;
      }
    }

    if (matchedNodeIds.length > 0) {
      guides.push({
        orientation: 'vertical',
        coord: bestXCoord,
        alignType: bestXType,
        spanStart: minY,
        spanEnd: maxY,
        matchedAnchors,
        matchedNodeIds,
      });
    }
  }

  if (bestYCoord !== null) {
    const matchedNodeIds: string[] = [];
    const matchedAnchors: Array<{ x: number; y: number }> = [];
    let minX = snappedX;
    let maxX = snappedX + dragged.width;

    for (const other of others) {
      const oYs = [other.y, other.y + other.height / 2, other.y + other.height];
      if (oYs.some((oy) => Math.abs(oy - bestYCoord!) <= matchEps)) {
        matchedNodeIds.push(other.id);
        matchedAnchors.push({ x: other.x + other.width / 2, y: bestYCoord });
        if (other.x < minX) minX = other.x;
        if (other.x + other.width > maxX) maxX = other.x + other.width;
      }
    }

    if (matchedNodeIds.length > 0) {
      guides.push({
        orientation: 'horizontal',
        coord: bestYCoord,
        alignType: bestYType,
        spanStart: minX,
        spanEnd: maxX,
        matchedAnchors,
        matchedNodeIds,
      });
    }
  }

  return { snappedX, snappedY, guides };
}

export type AlignMode =
  | 'left'
  | 'centerX'
  | 'right'
  | 'top'
  | 'centerY'
  | 'bottom'
  | 'distributeH'
  | 'distributeV';

/**
 * Aligns or evenly distributes a selection of 2+ nodes cleanly without rearranging unrelated nodes.
 */
export function alignNodesInScope(
  scope: FactoryGraph,
  nodeIds: string[],
  mode: AlignMode,
  gridSize: number,
  snapToGrid: boolean,
  measuredDims?: Record<string, { width: number; height: number }>
): FactoryGraph {
  const idSet = new Set(nodeIds);
  const targets = scope.nodes.filter((n) => idSet.has(n.id));
  if (targets.length < 2) return scope;

  const snap = (v: number) =>
    snapToGrid && gridSize > 1 ? Math.round(v / gridSize) * gridSize : Math.round(v);

  const rects = targets.map((n) => {
    const sz = estimateNodeSize(n, measuredDims);
    return { node: n, x: n.position.x, y: n.position.y, w: sz.width, h: sz.height };
  });

  const nextPos = new Map<string, { x: number; y: number }>();

  if (mode === 'left') {
    const targetX = snap(Math.min(...rects.map((r) => r.x)));
    for (const r of rects) nextPos.set(r.node.id, { x: targetX, y: r.y });
  } else if (mode === 'right') {
    const maxRight = Math.max(...rects.map((r) => r.x + r.w));
    for (const r of rects) nextPos.set(r.node.id, { x: snap(maxRight - r.w), y: r.y });
  } else if (mode === 'centerX') {
    const avgCx = rects.reduce((s, r) => s + r.x + r.w / 2, 0) / rects.length;
    for (const r of rects) nextPos.set(r.node.id, { x: snap(avgCx - r.w / 2), y: r.y });
  } else if (mode === 'top') {
    const targetY = snap(Math.min(...rects.map((r) => r.y)));
    for (const r of rects) nextPos.set(r.node.id, { x: r.x, y: targetY });
  } else if (mode === 'bottom') {
    const maxBot = Math.max(...rects.map((r) => r.y + r.h));
    for (const r of rects) nextPos.set(r.node.id, { x: r.x, y: snap(maxBot - r.h) });
  } else if (mode === 'centerY') {
    const avgCy = rects.reduce((s, r) => s + r.y + r.h / 2, 0) / rects.length;
    for (const r of rects) nextPos.set(r.node.id, { x: r.x, y: snap(avgCy - r.h / 2) });
  } else if (mode === 'distributeH' && rects.length >= 3) {
    const sorted = [...rects].sort((a, b) => a.x - b.x);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const totalSpan = last.x - first.x;
    const minNeeded = sorted.slice(0, -1).reduce((s, r) => s + r.w + 40, 0);
    const span = Math.max(totalSpan, minNeeded);
    const step = span / (sorted.length - 1);
    sorted.forEach((r, idx) => {
      nextPos.set(r.node.id, { x: snap(first.x + step * idx), y: r.y });
    });
  } else if (mode === 'distributeV' && rects.length >= 3) {
    const sorted = [...rects].sort((a, b) => a.y - b.y);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const totalSpan = last.y - first.y;
    const minNeeded = sorted.slice(0, -1).reduce((s, r) => s + r.h + 36, 0);
    const span = Math.max(totalSpan, minNeeded);
    const step = span / (sorted.length - 1);
    sorted.forEach((r, idx) => {
      nextPos.set(r.node.id, { x: r.x, y: snap(first.y + step * idx) });
    });
  }

  if (nextPos.size === 0) return scope;

  return {
    ...scope,
    nodes: scope.nodes.map((n) =>
      nextPos.has(n.id) ? { ...n, position: nextPos.get(n.id)! } : n
    ),
  };
}

/**
 * Returns IDs of all nodes whose bounding box intersects a flow-space marquee rectangle
 * (partial intersection, matching React Flow's SelectionMode.Partial).
 */
export function selectNodesInRect(
  nodes: FactoryNode[],
  rect: { x1: number; y1: number; x2: number; y2: number },
  measuredDims?: Record<string, { width: number; height: number }>
): string[] {
  const minX = Math.min(rect.x1, rect.x2);
  const maxX = Math.max(rect.x1, rect.x2);
  const minY = Math.min(rect.y1, rect.y2);
  const maxY = Math.max(rect.y1, rect.y2);
  const hits: string[] = [];

  for (const n of nodes) {
    const { width, height } = estimateNodeSize(n, measuredDims);
    const nx1 = n.position.x;
    const ny1 = n.position.y;
    const nx2 = nx1 + width;
    const ny2 = ny1 + height;
    if (nx2 >= minX && nx1 <= maxX && ny2 >= minY && ny1 <= maxY) {
      hits.push(n.id);
    }
  }
  return hits;
}
