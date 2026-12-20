import type { RoutedConduit } from '../types';

const EPS = 1e-3;

const SEG_HORIZONTAL = 0;
const SEG_VERTICAL = 1;
const SEG_GENERAL = 2;

type SegmentKind = typeof SEG_HORIZONTAL | typeof SEG_VERTICAL | typeof SEG_GENERAL;

interface ConduitSegment {
  conduitId: string;
  isBelt: boolean;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  kind: SegmentKind;
}

export interface ConduitCrossingCounts {
  beltCrossings: number;
  conduitCrossings: number;
}

/**
 * Returns true iff two segments from distinct conduits cross strictly in the interior of both segments.
 * Shared endpoints, T-junctions at endpoints, and parallel/collinear overlaps return false.
 */
function segmentsStrictlyCross(a: ConduitSegment, b: ConduitSegment): boolean {
  // Fast paths for axis-aligned orthogonal routing (the vast majority of factory conduits)
  if (a.kind === SEG_HORIZONTAL && b.kind === SEG_HORIZONTAL) return false;
  if (a.kind === SEG_VERTICAL && b.kind === SEG_VERTICAL) return false;

  if (a.kind === SEG_HORIZONTAL && b.kind === SEG_VERTICAL) {
    const hy = 0.5 * (a.y1 + a.y2);
    const vx = 0.5 * (b.x1 + b.x2);
    return (
      a.minX + EPS < vx &&
      vx < a.maxX - EPS &&
      b.minY + EPS < hy &&
      hy < b.maxY - EPS
    );
  }

  if (a.kind === SEG_VERTICAL && b.kind === SEG_HORIZONTAL) {
    const hy = 0.5 * (b.y1 + b.y2);
    const vx = 0.5 * (a.x1 + a.x2);
    return (
      b.minX + EPS < vx &&
      vx < b.maxX - EPS &&
      a.minY + EPS < hy &&
      hy < a.maxY - EPS
    );
  }

  // General non-collinear segment-segment strict interior intersection (handles diagonals)
  const rx = a.x2 - a.x1;
  const ry = a.y2 - a.y1;
  const sx = b.x2 - b.x1;
  const sy = b.y2 - b.y1;

  const lenR = Math.hypot(rx, ry);
  const lenS = Math.hypot(sx, sy);
  if (lenR <= EPS || lenS <= EPS) return false;

  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) <= 1e-9 * lenR * lenS) {
    // Parallel or collinear
    return false;
  }

  const qpx = b.x1 - a.x1;
  const qpy = b.y1 - a.y1;
  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * ry - qpy * rx) / denom;

  const epsT = EPS / lenR;
  const epsU = EPS / lenS;

  return t > epsT && t < 1 - epsT && u > epsU && u < 1 - epsU;
}

/**
 * Counts proper interior crossings between segments belonging to distinct routed conduits.
 * Uses an X-sorted sweep-line with bounding-box pre-filtering for fast megabase performance.
 */
export function countConduitCrossings(conduits: RoutedConduit[]): ConduitCrossingCounts {
  const segments: ConduitSegment[] = [];

  for (const conduit of conduits) {
    const pts = conduit.points;
    if (pts.length < 2) continue;
    const isBelt = conduit.form === 'solid';

    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      const dx = Math.abs(p1.x - p0.x);
      const dy = Math.abs(p1.y - p0.y);

      // Skip degenerate / zero-length segments
      if (dx <= EPS && dy <= EPS) continue;

      const kind: SegmentKind =
        dy <= EPS ? SEG_HORIZONTAL : dx <= EPS ? SEG_VERTICAL : SEG_GENERAL;

      segments.push({
        conduitId: conduit.id,
        isBelt,
        x1: p0.x,
        y1: p0.y,
        x2: p1.x,
        y2: p1.y,
        minX: p0.x < p1.x ? p0.x : p1.x,
        maxX: p0.x > p1.x ? p0.x : p1.x,
        minY: p0.y < p1.y ? p0.y : p1.y,
        maxY: p0.y > p1.y ? p0.y : p1.y,
        kind,
      });
    }
  }

  if (segments.length < 2) {
    return { beltCrossings: 0, conduitCrossings: 0 };
  }

  // Sort by minX ascending for X sweep-line pruning
  segments.sort((a, b) => a.minX - b.minX);

  let conduitCrossings = 0;
  let beltCrossings = 0;

  for (let i = 0; i < segments.length; i++) {
    const a = segments[i];
    const aMaxX = a.maxX;
    const aMinY = a.minY;
    const aMaxY = a.maxY;

    for (let j = i + 1; j < segments.length; j++) {
      const b = segments[j];

      // All subsequent segments have minX >= b.minX > aMaxX -> cannot intersect a
      if (b.minX > aMaxX) break;

      // Only count crossings between distinct conduits
      if (a.conduitId === b.conduitId) continue;

      // Y bounding-box pre-filter
      if (aMaxY < b.minY || b.maxY < aMinY) continue;

      if (segmentsStrictlyCross(a, b)) {
        conduitCrossings++;
        if (a.isBelt || b.isBelt) {
          beltCrossings++;
        }
      }
    }
  }

  return { beltCrossings, conduitCrossings };
}
