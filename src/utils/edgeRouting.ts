export interface ObstacleRect {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Pt {
  x: number;
  y: number;
}

interface PaddedRect {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function hSegHitsRect(xA: number, xB: number, y: number, r: PaddedRect): boolean {
  const minX = Math.min(xA, xB);
  const maxX = Math.max(xA, xB);
  return y > r.y1 && y < r.y2 && maxX > r.x1 && minX < r.x2;
}

function vSegHitsRect(x: number, yA: number, yB: number, r: PaddedRect): boolean {
  const minY = Math.min(yA, yB);
  const maxY = Math.max(yA, yB);
  return x > r.x1 && x < r.x2 && maxY > r.y1 && minY < r.y2;
}

function pathHitsAny(pts: Pt[], rects: PaddedRect[]): boolean {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const isHoriz = Math.abs(a.y - b.y) < 0.5;
    for (const r of rects) {
      if (isHoriz ? hSegHitsRect(a.x, b.x, a.y, r) : vSegHitsRect(a.x, a.y, b.y, r)) {
        return true;
      }
    }
  }
  return false;
}

function manhattanLength(pts: Pt[]): number {
  let len = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    len += Math.abs(pts[i + 1].x - pts[i].x) + Math.abs(pts[i + 1].y - pts[i].y);
  }
  return len;
}

function simplifyOrthogonalPoints(raw: Pt[]): Pt[] {
  const deduped: Pt[] = [];
  for (const p of raw) {
    const prev = deduped[deduped.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 0.5) {
      deduped.push(p);
    }
  }
  const clean: Pt[] = [];
  for (let i = 0; i < deduped.length; i++) {
    const p = deduped[i];
    if (clean.length >= 2) {
      const a = clean[clean.length - 2];
      const b = clean[clean.length - 1];
      const sameX = Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - p.x) < 0.5;
      const sameY = Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - p.y) < 0.5;
      if (sameX || sameY) {
        clean[clean.length - 1] = p;
        continue;
      }
    }
    clean.push(p);
  }
  return clean;
}

function buildRoundedOrthogonalSvgPath(points: Pt[], radius = 10): string {
  const pts = simplifyOrthogonalPoints(points);
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;

  const cmds: string[] = [`M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`];

  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1];
    const cur = pts[i];
    const next = pts[i + 1];

    const dx1 = cur.x - prev.x;
    const dy1 = cur.y - prev.y;
    const len1 = Math.hypot(dx1, dy1);
    const dx2 = next.x - cur.x;
    const dy2 = next.y - cur.y;
    const len2 = Math.hypot(dx2, dy2);

    const r = Math.min(radius, len1 / 2, len2 / 2);
    if (r < 0.5) {
      cmds.push(`L ${cur.x.toFixed(1)} ${cur.y.toFixed(1)}`);
      continue;
    }

    const startX = cur.x - (dx1 / len1) * r;
    const startY = cur.y - (dy1 / len1) * r;
    const endX = cur.x + (dx2 / len2) * r;
    const endY = cur.y + (dy2 / len2) * r;

    cmds.push(`L ${startX.toFixed(1)} ${startY.toFixed(1)}`);
    cmds.push(
      `Q ${cur.x.toFixed(1)} ${cur.y.toFixed(1)} ${endX.toFixed(1)} ${endY.toFixed(1)}`
    );
  }

  const last = pts[pts.length - 1];
  cmds.push(`L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`);
  return cmds.join(' ');
}

function pickLabelPosition(points: Pt[]): Pt {
  const pts = simplifyOrthogonalPoints(points);
  if (pts.length < 2) return pts[0] ?? { x: 0, y: 0 };

  // Prefer the midpoint of the longest interior segment (usually the clear bypass/horizontal run)
  let bestIdx = 0;
  let bestScore = -1;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const isInterior = i > 0 && i < pts.length - 2;
    const isHoriz = Math.abs(a.y - b.y) < 0.5;
    const score = len * (isInterior ? 1.35 : 1.0) * (isHoriz ? 1.15 : 1.0);
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  const a = pts[bestIdx];
  const b = pts[bestIdx + 1];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * Computes an obstacle-avoiding orthogonal SVG path (with rounded corners) between two handles,
 * dodging intermediate building rectangles and routing loopback edges cleanly above/below machine rows.
 */
export function computeObstacleAvoidingPath(params: {
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  sourceId: string;
  targetId: string;
  obstacles: ObstacleRect[];
  stub?: number;
  padding?: number;
  borderRadius?: number;
}): [string, number, number] {
  const {
    sourceX: sx,
    sourceY: sy,
    targetX: tx,
    targetY: ty,
    sourceId,
    targetId,
    obstacles,
    stub = 24,
    padding = 18,
    borderRadius = 10,
  } = params;

  const otherRects: PaddedRect[] = [];
  const allRects: PaddedRect[] = [];
  for (const o of obstacles) {
    const pr: PaddedRect = {
      id: o.id,
      x1: o.x - padding,
      y1: o.y - padding,
      x2: o.x + o.width + padding,
      y2: o.y + o.height + padding,
    };
    allRects.push(pr);
    if (o.id !== sourceId && o.id !== targetId) {
      otherRects.push(pr);
    }
  }

  const p1x = sx + stub;
  const p2x = tx - stub;

  // Helper: find clearest top or bottom horizontal bypass lane spanning [minX, maxX]
  const findBypassLaneY = (
    xLeft: number,
    xRight: number,
    rects: PaddedRect[],
    direction: 'top' | 'bottom',
    seedY: number
  ): number => {
    let y = seedY;
    for (let iter = 0; iter < 12; iter++) {
      let blocker: PaddedRect | null = null;
      for (const r of rects) {
        if (hSegHitsRect(xLeft, xRight, y, r)) {
          if (!blocker) {
            blocker = r;
          } else if (direction === 'top' && r.y1 < blocker.y1) {
            blocker = r;
          } else if (direction === 'bottom' && r.y2 > blocker.y2) {
            blocker = r;
          }
        }
      }
      if (!blocker) break;
      y = direction === 'top' ? blocker.y1 - 8 : blocker.y2 + 8;
    }
    return y;
  };

  let chosenPoints: Pt[];

  if (p1x <= p2x) {
    // Forward edge (left -> right)
    const midX = (p1x + p2x) / 2;
    const direct3Seg: Pt[] = [
      { x: sx, y: sy },
      { x: midX, y: sy },
      { x: midX, y: ty },
      { x: tx, y: ty },
    ];

    if (!pathHitsAny(direct3Seg, otherRects)) {
      chosenPoints = direct3Seg;
    } else {
      // Try shifting the vertical column X around obstacles inside [p1x, p2x]
      const candidateXs = new Set<number>([p1x, p2x]);
      for (const r of otherRects) {
        if (r.x1 - 6 >= p1x && r.x1 - 6 <= p2x) candidateXs.add(r.x1 - 6);
        if (r.x2 + 6 >= p1x && r.x2 + 6 <= p2x) candidateXs.add(r.x2 + 6);
      }

      let bestClear: Pt[] | null = null;
      let bestLen = Infinity;

      for (const cx of candidateXs) {
        const cand: Pt[] = [
          { x: sx, y: sy },
          { x: cx, y: sy },
          { x: cx, y: ty },
          { x: tx, y: ty },
        ];
        if (!pathHitsAny(cand, otherRects)) {
          const len = manhattanLength(cand);
          if (len < bestLen) {
            bestLen = len;
            bestClear = cand;
          }
        }
      }

      if (bestClear) {
        chosenPoints = bestClear;
      } else {
        // Horizontal corridor is blocked -> route cleanly ABOVE or BELOW all blocking obstacles
        const avgY = (sy + ty) / 2;
        const topY = findBypassLaneY(p1x, p2x, otherRects, 'top', Math.min(sy, ty));
        const botY = findBypassLaneY(p1x, p2x, otherRects, 'bottom', Math.max(sy, ty));

        const topPath: Pt[] = [
          { x: sx, y: sy },
          { x: p1x, y: sy },
          { x: p1x, y: topY },
          { x: p2x, y: topY },
          { x: p2x, y: ty },
          { x: tx, y: ty },
        ];
        const botPath: Pt[] = [
          { x: sx, y: sy },
          { x: p1x, y: sy },
          { x: p1x, y: botY },
          { x: p2x, y: botY },
          { x: p2x, y: ty },
          { x: tx, y: ty },
        ];

        const topLen = manhattanLength(topPath) + Math.abs(topY - avgY) * 0.01;
        const botLen = manhattanLength(botPath) + Math.abs(botY - avgY) * 0.01;
        chosenPoints = topLen <= botLen ? topPath : botPath;
      }
    }
  } else {
    // Backward / Loopback edge (right -> left): clear source, target, AND intermediate nodes!
    const xLeft = Math.min(p1x, p2x);
    const xRight = Math.max(p1x, p2x);

    const topY = findBypassLaneY(xLeft, xRight, allRects, 'top', Math.min(sy, ty));
    const botY = findBypassLaneY(xLeft, xRight, allRects, 'bottom', Math.max(sy, ty));

    const topPath: Pt[] = [
      { x: sx, y: sy },
      { x: p1x, y: sy },
      { x: p1x, y: topY },
      { x: p2x, y: topY },
      { x: p2x, y: ty },
      { x: tx, y: ty },
    ];
    const botPath: Pt[] = [
      { x: sx, y: sy },
      { x: p1x, y: sy },
      { x: p1x, y: botY },
      { x: p2x, y: botY },
      { x: p2x, y: ty },
      { x: tx, y: ty },
    ];

    chosenPoints = manhattanLength(topPath) <= manhattanLength(botPath) ? topPath : botPath;
  }

  const svgPath = buildRoundedOrthogonalSvgPath(chosenPoints, borderRadius);
  const label = pickLabelPosition(chosenPoints);
  return [svgPath, label.x, label.y];
}
