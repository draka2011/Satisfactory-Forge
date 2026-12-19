import type { PlacedLogistics } from './types';

export const BALANCER_BOX_SIZE_M = 4;
export const BALANCER_COL_PITCH_X_M = 6; // 4m splitter/merger + 2m routing gap
const MIN_BOX_CENTER_GAP_Y_M = BALANCER_BOX_SIZE_M + 1.5; // 5.5m min center-to-center Y spacing -> >=1.5m clear gap

export interface BalancerPoint {
  x: number;
  y: number;
  ratePerMin: number;
}

export interface BalancedSplitterPlan {
  targetCount: number;
  /** Smallest 3-smooth capacity C = 2^a * 3^b >= targetCount. */
  capacity: number;
  /** Branching factor per column from root -> leaves (2s first, then 3s to minimize splitter count). */
  factors: number[];
  /** Number of spare outputs looped back into root merger(s) (C - targetCount). */
  loopbackCount: number;
  /** Total columns of logistics boxes (tree columns + loopback merger column(s)). */
  columnCount: number;
  /** Total physical splitters in this tree. */
  splitterCount: number;
  /** Total physical mergers used for prime/non-smooth feedback loopback. */
  mergerCount: number;
}

export interface BalancedMergerPlan {
  targetCount: number;
  /** Group sizes per level from leaves -> root (each group is 2 or 3). */
  levels: number[][];
  /** Total columns of mergers. */
  columnCount: number;
  /** Total physical mergers in this tree. */
  mergerCount: number;
}

export interface BalancerEmitCallbacks {
  addLogistics: (item: Omit<PlacedLogistics, 'id'>) => void;
  addBelt: (
    points: Array<{ x: number; y: number }>,
    ratePerMin: number,
    isLoopback?: boolean
  ) => void;
}

/** Greatest common divisor for M:N belt balancer reduction (e.g. 4->6 becomes two 2->3 balancers). */
export function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

/**
 * Finds the smallest 3-smooth number C = 2^a * 3^b >= n and factors it into
 * optimal Satisfactory 2-way / 3-way splitter stages (2s near root, 3s near leaves
 * to minimize total splitters: e.g. 6 -> [2, 3] = 3 splitters, 12 -> [2, 2, 3] = 7 splitters).
 */
export function planBalancedSplitterTree(n: number): BalancedSplitterPlan {
  const count = Math.max(1, Math.floor(n));
  if (count <= 1) {
    return {
      targetCount: count,
      capacity: 1,
      factors: [],
      loopbackCount: 0,
      columnCount: 0,
      splitterCount: 0,
      mergerCount: 0,
    };
  }

  let bestC = Infinity;
  let bestA = 0;
  let bestB = 0;
  for (let b = 0, p3 = 1; p3 < count * 3; b++, p3 *= 3) {
    let p2 = 1;
    let a = 0;
    while (p2 * p3 < count) {
      p2 *= 2;
      a++;
    }
    const cand = p2 * p3;
    if (cand < bestC || (cand === bestC && a + b < bestA + bestB)) {
      bestC = cand;
      bestA = a;
      bestB = b;
    }
  }

  const factors: number[] = [
    ...Array.from({ length: bestA }, () => 2),
    ...Array.from({ length: bestB }, () => 3),
  ];

  let splitterCount = 0;
  let nodesAtDepth = 1;
  for (const f of factors) {
    splitterCount += nodesAtDepth;
    nodesAtDepth *= f;
  }

  const loopbackCount = bestC - count;
  let mergerCount = 0;
  let loopbackCols = 0;
  if (loopbackCount > 0) {
    if (loopbackCount <= 2) {
      // Single 3-input root Merger takes 1 main feed + 1 or 2 feedback belts!
      mergerCount = 1;
      loopbackCols = 1;
    } else {
      // Cascade feedback belts through a balanced merger tree into the root Merger
      const fbMerge = planBalancedMergerTree(loopbackCount);
      mergerCount = 1 + fbMerge.mergerCount;
      loopbackCols = 1 + fbMerge.columnCount;
    }
  }

  return {
    targetCount: count,
    capacity: bestC,
    factors,
    loopbackCount,
    columnCount: factors.length + loopbackCols,
    splitterCount,
    mergerCount,
  };
}

/**
 * Splits `count` streams into balanced groups of 2 and 3 (never 1 unless count === 1),
 * maximizing 3-way mergers to minimize depth and physical merger count.
 */
function partitionInto2And3(count: number): number[] {
  if (count <= 1) return [count];
  if (count === 2) return [2];
  if (count === 3) return [3];
  if (count === 4) return [2, 2];
  const groups: number[] = [];
  let rem = count;
  while (rem > 0) {
    if (rem === 4) {
      groups.push(2, 2);
      rem = 0;
    } else if (rem === 2) {
      groups.push(2);
      rem = 0;
    } else {
      groups.push(3);
      rem -= 3;
    }
  }
  return groups;
}

/**
 * Plans a mirrored 2-way / 3-way Balanced Merger Tree combining `n` streams into 1.
 */
export function planBalancedMergerTree(n: number): BalancedMergerPlan {
  const count = Math.max(1, Math.floor(n));
  if (count <= 1) {
    return { targetCount: count, levels: [], columnCount: 0, mergerCount: 0 };
  }
  const levels: number[][] = [];
  let cur = count;
  let mergerCount = 0;
  while (cur > 1) {
    const groups = partitionInto2And3(cur);
    levels.push(groups);
    mergerCount += groups.length;
    cur = groups.length;
  }
  return {
    targetCount: count,
    levels,
    columnCount: levels.length,
    mergerCount,
  };
}

/**
 * Guaranteed non-overlapping Y placement for box centers inside a single vertical column.
 * Preserves average midpoint while enforcing at least `minGap` center-to-center distance.
 */
export function enforceMinSpacingY(
  rawCenters: number[],
  minGap = MIN_BOX_CENTER_GAP_Y_M
): number[] {
  if (rawCenters.length <= 1) return [...rawCenters];
  const indexed = rawCenters.map((y, idx) => ({ y, idx }));
  indexed.sort((a, b) => a.y - b.y);
  const origMean = indexed.reduce((acc, v) => acc + v.y, 0) / indexed.length;

  const adjusted = indexed.map((v) => v.y);
  for (let i = 1; i < adjusted.length; i++) {
    if (adjusted[i] < adjusted[i - 1] + minGap) {
      adjusted[i] = adjusted[i - 1] + minGap;
    }
  }
  const newMean = adjusted.reduce((acc, v) => acc + v, 0) / adjusted.length;
  const shift = origMean - newMean;

  const result = new Array<number>(rawCenters.length);
  for (let i = 0; i < indexed.length; i++) {
    result[indexed[i].idx] = adjusted[i] + shift;
  }
  return result;
}

/** Width (meters along X) required by a single solid input's balanced splitter tree band. */
export function measureBalancedInputBandWidthM(laneCount: number): number {
  const plan = planBalancedSplitterTree(laneCount);
  if (plan.columnCount === 0) return 6;
  return plan.columnCount * BALANCER_COL_PITCH_X_M + 4;
}

/** Width (meters along X) required by a single solid output's balanced merger tree band. */
export function measureBalancedOutputBandWidthM(laneCount: number): number {
  const plan = planBalancedMergerTree(laneCount);
  if (plan.columnCount === 0) return 6;
  return plan.columnCount * BALANCER_COL_PITCH_X_M + 4;
}

/**
 * Builds a complete, mathematically exact, overlap-free Load-Balanced Splitter Tree
 * (including prime/non-smooth feedback loopback merger(s) when C > N) feeding `targets`
 * from left -> right, with leaf splitters placed at `rightmostColCenterX`.
 */
export function buildBalancedSplitterTree(params: {
  targets: BalancerPoint[];
  itemId: string;
  totalRatePerMin: number;
  rightmostColCenterX: number;
  loopbackY: number;
  cb: BalancerEmitCallbacks;
  labelPrefix?: string;
}): {
  entryPoint: { x: number; y: number };
  leftEdgeX: number;
  plan: BalancedSplitterPlan;
} {
  const { targets, itemId, totalRatePerMin, rightmostColCenterX, loopbackY, cb, labelPrefix } = params;
  const sz = BALANCER_BOX_SIZE_M;
  const half = sz / 2;
  const n = targets.length;
  const plan = planBalancedSplitterTree(n);

  if (n === 0) {
    return {
      entryPoint: { x: rightmostColCenterX, y: loopbackY },
      leftEdgeX: rightmostColCenterX,
      plan,
    };
  }
  if (n === 1) {
    const t0 = targets[0];
    cb.addBelt(
      [
        { x: rightmostColCenterX, y: t0.y },
        { x: t0.x, y: t0.y },
      ],
      totalRatePerMin,
      false
    );
    return {
      entryPoint: { x: rightmostColCenterX, y: t0.y },
      leftEdgeX: rightmostColCenterX,
      plan,
    };
  }

  // Sort targets top-to-bottom so branches never cross unnecessarily
  const sortedTargets = [...targets].sort((a, b) => a.y - b.y);
  const depth = plan.factors.length;
  // With loopback, root splitter carries C / N * totalRate so every real leaf gets exact totalRate / N
  const rootThroughput = totalRatePerMin * (plan.capacity / n);
  const perLeafRate = totalRatePerMin / n;

  // Build virtual leaf slots of length C = capacity: first N are real targets, last (C - N) are loopback slots
  const leafSlots: Array<{ kind: 'target'; target: BalancerPoint } | { kind: 'loopback'; y: number }> = [
    ...sortedTargets.map((target) => ({ kind: 'target' as const, target })),
    ...Array.from({ length: plan.loopbackCount }, (_, k) => ({
      kind: 'loopback' as const,
      y: sortedTargets[sortedTargets.length - 1].y + (k + 1) * MIN_BOX_CENTER_GAP_Y_M,
    })),
  ];

  // Build tree columns bottom-up (from leaf splitters at colIdx = depth - 1 back to root at colIdx = 0)
  interface TreeNode {
    x: number;
    y: number;
    rate: number;
    fanout: number;
    children: TreeNode[];
    leafItems?: typeof leafSlots;
  }

  // Level depth - 1 (leaf splitters)
  const leafFanout = plan.factors[depth - 1];
  const numLeafSplitters = plan.capacity / leafFanout;
  let currentLevel: TreeNode[] = [];
  {
    const colX = rightmostColCenterX;
    const rawYs: number[] = [];
    const groups: (typeof leafSlots)[] = [];
    for (let i = 0; i < numLeafSplitters; i++) {
      const slice = leafSlots.slice(i * leafFanout, (i + 1) * leafFanout);
      groups.push(slice);
      const slotY = (s: (typeof leafSlots)[number]) => (s.kind === 'target' ? s.target.y : s.y);
      const yMid = (slotY(slice[0]) + slotY(slice[slice.length - 1])) / 2;
      rawYs.push(yMid);
    }
    const spacedYs = enforceMinSpacingY(rawYs);
    for (let i = 0; i < numLeafSplitters; i++) {
      currentLevel.push({
        x: colX,
        y: spacedYs[i],
        rate: perLeafRate * leafFanout,
        fanout: leafFanout,
        children: [],
        leafItems: groups[i],
      });
    }
  }

  // Upper levels (from depth - 2 down to 0)
  for (let lvl = depth - 2; lvl >= 0; lvl--) {
    const fanout = plan.factors[lvl];
    const colX = rightmostColCenterX - (depth - 1 - lvl) * BALANCER_COL_PITCH_X_M;
    const numNodes = currentLevel.length / fanout;
    const rawYs: number[] = [];
    const childGroups: TreeNode[][] = [];
    for (let i = 0; i < numNodes; i++) {
      const slice = currentLevel.slice(i * fanout, (i + 1) * fanout);
      childGroups.push(slice);
      rawYs.push((slice[0].y + slice[slice.length - 1].y) / 2);
    }
    const spacedYs = enforceMinSpacingY(rawYs);
    const nextLevel: TreeNode[] = [];
    for (let i = 0; i < numNodes; i++) {
      const grp = childGroups[i];
      nextLevel.push({
        x: colX,
        y: spacedYs[i],
        rate: grp.reduce((acc, c) => acc + c.rate, 0),
        fanout,
        children: grp,
      });
    }
    currentLevel = nextLevel;
  }

  const rootNode = currentLevel[0];
  const loopbackSources: Array<{ x: number; y: number; rate: number }> = [];

  // Emit all splitters & connecting belts top-down (root -> leaves)
  const emitNode = (node: TreeNode, isRoot: boolean) => {
    const prefix = labelPrefix ? `${labelPrefix} ` : '';
    const label = isRoot
      ? plan.loopbackCount > 0
        ? `${prefix}Balanced Root (1→${n} via 1:${plan.capacity})`
        : depth === 1
          ? `${prefix}Balanced 1→${n}`
          : `${prefix}Balanced Root (1→${n})`
      : `${prefix}Balanced Sub (1→${node.fanout})`;

    cb.addLogistics({
      kind: 'splitter',
      label,
      itemId,
      x: node.x - half,
      y: node.y - half,
      widthM: sz,
      heightM: sz,
      throughputPerMin: node.rate,
      ...(isRoot && plan.loopbackCount > 0 ? { badge: `1:${n}` } : {}),
    });

    if (node.children.length > 0) {
      const midX = (node.x + node.children[0].x) / 2;
      for (const child of node.children) {
        cb.addBelt(
          [
            { x: node.x + half, y: node.y },
            { x: midX, y: node.y },
            { x: midX, y: child.y },
            { x: child.x - half, y: child.y },
          ],
          child.rate,
          false
        );
        emitNode(child, false);
      }
    } else if (node.leafItems) {
      for (const slot of node.leafItems) {
        if (slot.kind === 'target') {
          const t = slot.target;
          const elbowX = Math.min(t.x - 1.2, node.x + half + 1.4);
          cb.addBelt(
            [
              { x: node.x + half, y: node.y },
              { x: elbowX, y: node.y },
              { x: elbowX, y: t.y },
              { x: t.x, y: t.y },
            ],
            t.ratePerMin > 1e-5 ? t.ratePerMin : perLeafRate,
            false
          );
        } else {
          loopbackSources.push({ x: node.x, y: node.y + half, rate: perLeafRate });
        }
      }
    }
  };

  emitNode(rootNode, true);

  // If prime / non-smooth (e.g. 5, 7, 10, 11), place Loopback Merger(s) immediately left of rootNode!
  let entryX = rootNode.x - half;
  const entryY = rootNode.y;
  let leftEdgeX = rootNode.x - half;

  if (plan.loopbackCount > 0) {
    const rootMergerX = rootNode.x - BALANCER_COL_PITCH_X_M;
    cb.addLogistics({
      kind: 'merger',
      label: `${labelPrefix ? `${labelPrefix} ` : ''}Loopback Merger (1→${n})`,
      itemId,
      x: rootMergerX - half,
      y: rootNode.y - half,
      widthM: sz,
      heightM: sz,
      throughputPerMin: rootThroughput,
      badge: `1:${n} Loop`,
    });

    // Main merger output -> root splitter input
    cb.addBelt(
      [
        { x: rootMergerX + half, y: rootNode.y },
        { x: rootNode.x - half, y: rootNode.y },
      ],
      rootThroughput,
      false
    );

    if (loopbackSources.length <= 2) {
      // Route each spare output cleanly along loopbackY right back into the root Merger!
      loopbackSources.forEach((src, idx) => {
        const ly = loopbackY + idx * 1.4;
        const entrySideY = idx === 0 ? rootNode.y + half : rootNode.y - half;
        cb.addBelt(
          [
            { x: src.x, y: src.y },
            { x: src.x, y: ly },
            { x: rootMergerX, y: ly },
            { x: rootMergerX, y: entrySideY },
          ],
          src.rate,
          true
        );
      });
      entryX = rootMergerX - half;
      leftEdgeX = rootMergerX - half;
    } else {
      // 3+ loopback branches -> merge them cleanly below into 1 feedback belt entering rootMerger
      const fbPlan = planBalancedMergerTree(loopbackSources.length);
      const fbStartX = rootMergerX - fbPlan.columnCount * BALANCER_COL_PITCH_X_M;
      const fbSources: BalancerPoint[] = loopbackSources.map((s, idx) => ({
        x: fbStartX - 3,
        y: loopbackY + idx * MIN_BOX_CENTER_GAP_Y_M,
        ratePerMin: s.rate,
      }));
      const fbTree = buildBalancedMergerTree({
        sources: fbSources,
        itemId,
        leftmostColCenterX: fbStartX,
        cb,
        labelPrefix: 'Loopback',
      });
      loopbackSources.forEach((src, idx) => {
        const ly = fbSources[idx].y;
        cb.addBelt(
          [
            { x: src.x, y: src.y },
            { x: src.x, y: ly },
            { x: fbStartX - 3, y: ly },
          ],
          src.rate,
          true
        );
      });
      cb.addBelt(
        [
          { x: fbTree.exitPoint.x, y: fbTree.exitPoint.y },
          { x: rootMergerX, y: fbTree.exitPoint.y },
          { x: rootMergerX, y: rootNode.y + half },
        ],
        perLeafRate * loopbackSources.length,
        true
      );
      entryX = rootMergerX - half;
      leftEdgeX = Math.min(rootMergerX - half, fbStartX - half);
    }
  }

  return {
    entryPoint: { x: entryX, y: entryY },
    leftEdgeX,
    plan,
  };
}

/**
 * Builds a complete, overlap-free 2-way / 3-way Load-Balanced Merger Tree
 * combining `sources` from left -> right into a single balanced exit belt.
 */
export function buildBalancedMergerTree(params: {
  sources: BalancerPoint[];
  itemId: string;
  leftmostColCenterX: number;
  cb: BalancerEmitCallbacks;
  labelPrefix?: string;
}): {
  exitPoint: { x: number; y: number };
  rightEdgeX: number;
  plan: BalancedMergerPlan;
} {
  const { sources, itemId, leftmostColCenterX, cb, labelPrefix } = params;
  const sz = BALANCER_BOX_SIZE_M;
  const half = sz / 2;
  const n = sources.length;
  const plan = planBalancedMergerTree(n);

  if (n === 0) {
    return {
      exitPoint: { x: leftmostColCenterX, y: 0 },
      rightEdgeX: leftmostColCenterX,
      plan,
    };
  }
  if (n === 1) {
    const s0 = sources[0];
    cb.addBelt(
      [
        { x: s0.x, y: s0.y },
        { x: leftmostColCenterX, y: s0.y },
      ],
      s0.ratePerMin,
      false
    );
    return {
      exitPoint: { x: leftmostColCenterX, y: s0.y },
      rightEdgeX: leftmostColCenterX,
      plan,
    };
  }

  const sortedSources = [...sources].sort((a, b) => a.y - b.y);
  const prefix = labelPrefix ? `${labelPrefix} ` : '';

  // Each active stream starts at the source ports and gets merged level-by-level left -> right
  let activeStreams: Array<{ x: number; y: number; rate: number }> = sortedSources.map((s) => ({
    x: s.x,
    y: s.y,
    rate: s.ratePerMin,
  }));

  for (let lvl = 0; lvl < plan.levels.length; lvl++) {
    const groups = plan.levels[lvl];
    const colX = leftmostColCenterX + lvl * BALANCER_COL_PITCH_X_M;
    const isFinalLevel = lvl === plan.levels.length - 1;

    const rawYs: number[] = [];
    const groupedStreams: Array<Array<{ x: number; y: number; rate: number }>> = [];
    let cursor = 0;
    for (const gSize of groups) {
      const slice = activeStreams.slice(cursor, cursor + gSize);
      cursor += gSize;
      groupedStreams.push(slice);
      rawYs.push((slice[0].y + slice[slice.length - 1].y) / 2);
    }

    const spacedYs = enforceMinSpacingY(rawYs);
    const nextStreams: Array<{ x: number; y: number; rate: number }> = [];

    for (let i = 0; i < groupedStreams.length; i++) {
      const slice = groupedStreams[i];
      const my = spacedYs[i];
      const sumRate = slice.reduce((acc, s) => acc + s.rate, 0);
      const label = isFinalLevel
        ? `${prefix}Balanced Merge (${n}→1)`
        : `${prefix}Balanced Sub-Merge (${slice.length}→1)`;

      cb.addLogistics({
        kind: 'merger',
        label,
        itemId,
        x: colX - half,
        y: my - half,
        widthM: sz,
        heightM: sz,
        throughputPerMin: sumRate,
      });

      for (const s of slice) {
        const elbowX = Math.max(s.x + 1.2, colX - half - 1.4);
        cb.addBelt(
          [
            { x: s.x, y: s.y },
            { x: elbowX, y: s.y },
            { x: elbowX, y: my },
            { x: colX - half, y: my },
          ],
          s.rate,
          false
        );
      }

      nextStreams.push({ x: colX + half, y: my, rate: sumRate });
    }

    activeStreams = nextStreams;
  }

  const finalOut = activeStreams[0];
  return {
    exitPoint: { x: finalOut.x, y: finalOut.y },
    rightEdgeX: finalOut.x,
    plan,
  };
}

/**
 * Peak belt load (items/min) on the root of a balanced 1 -> n splitter tree fed with `ratePerMin`.
 * Non-3-smooth n (5, 7, 10, ...) loop (C - n) spare outputs back, so the root carries C / n x rate.
 */
export function balancedSplitterRootRate(n: number, ratePerMin: number): number {
  const count = Math.max(1, Math.floor(n));
  if (count <= 1) return ratePerMin;
  const plan = planBalancedSplitterTree(count);
  return ratePerMin * (plan.capacity / count);
}

/**
 * Peak belt load created INSIDE a balanced M -> N corridor transfer (the loopback root of each 1->sn tree).
 * Equals the per-source rate when no loopback is needed. The compiler falls back to a bus manifold
 * only when this internal peak exceeds both the belt cap and the already-incoming per-source rate.
 */
export function balancedTransferPeakBeltRate(
  srcCount: number,
  tgtCount: number,
  totalRatePerMin: number
): number {
  const m = Math.max(1, srcCount);
  const n = Math.max(1, tgtCount);
  const g = gcd(m, n);
  const sm = m / g;
  const sn = n / g;
  const perSource = totalRatePerMin / m;
  if (sm === 1 || (sm > 1 && sn > 1 && (sm > 3 || sn > 3))) {
    return balancedSplitterRootRate(sn, perSource);
  }
  return perSource;
}

const CROSS_TRACK_PITCH_X_M = 1.4;

/** Vertical band (meters) reserved by one balanced 1 -> n splitter tree laid out on fixed slots. */
function splitterTreeBandHeightM(n: number): number {
  const plan = planBalancedSplitterTree(n);
  const slots = Math.max(n, plan.capacity);
  const loopAisle =
    plan.loopbackCount === 0 ? 0 : plan.loopbackCount <= 2 ? 5 : plan.loopbackCount * MIN_BOX_CENTER_GAP_Y_M + 5;
  return slots * MIN_BOX_CENTER_GAP_Y_M + loopAisle;
}

/**
 * Computes exact X width (meters) needed in an inter-stage corridor to render a
 * balanced M -> N solid transfer without overlapping Stage st+1!
 */
export function measureBalancedCorridorWidthM(srcCount: number, tgtCount: number): number {
  const m = Math.max(1, srcCount);
  const n = Math.max(1, tgtCount);
  if (m === n) return 8;
  const g = gcd(m, n);
  const sm = m / g;
  const sn = n / g;
  if (sm === 1) {
    return planBalancedSplitterTree(sn).columnCount * BALANCER_COL_PITCH_X_M + 10;
  }
  if (sn === 1) {
    return planBalancedMergerTree(sm).columnCount * BALANCER_COL_PITCH_X_M + 10;
  }
  if (sm <= 3 && sn <= 3) {
    const crossTracksW = Math.max(6, Math.min(18, sm * sn * 1.4 + 4));
    return 2 * BALANCER_COL_PITCH_X_M + crossTracksW + 10;
  }
  // General composed cross-balancer: per-source 1->sn splitter trees + transpose tracks + per-target sm->1 merger trees
  const splitCols = planBalancedSplitterTree(sn).columnCount;
  const mergeCols = planBalancedMergerTree(sm).columnCount;
  const crossW = sm * sn * CROSS_TRACK_PITCH_X_M + 2;
  return 4 + (splitCols - 1) * BALANCER_COL_PITCH_X_M + 5 + crossW + 4 + (mergeCols - 1) * BALANCER_COL_PITCH_X_M + 5 + 4;
}

/**
 * Builds a complete, overlap-free Load-Balanced Inter-Stage Corridor transfer for solid belts:
 * - 1 -> N: Balanced Splitter Tree (with loopback merger if N has prime factors >= 5)
 * - M -> 1: Balanced Merger Tree (for any M >= 2)
 * - M -> N (M !== N): Reduces by gcd(M, N) into independent sub-balancers; for coprime m -> n
 *   places exact m-to-n cross-connected Splitter & Merger banks so all N outputs receive exact equal share!
 */
export function buildBalancedCorridorTransfer(params: {
  sources: BalancerPoint[];
  targets: BalancerPoint[];
  itemId: string;
  totalRatePerMin: number;
  startX: number;
  cb: BalancerEmitCallbacks;
}): { endX: number } {
  const { sources, targets, itemId, totalRatePerMin, startX, cb } = params;
  const sz = BALANCER_BOX_SIZE_M;
  const half = sz / 2;
  const sortedSrc = [...sources].sort((a, b) => a.y - b.y);
  const sortedTgt = [...targets].sort((a, b) => a.y - b.y);
  const m = sortedSrc.length;
  const n = sortedTgt.length;

  if (m === 0 || n === 0) return { endX: startX };

  const g = gcd(m, n);
  const sm = m / g;
  const sn = n / g;

  // Enforce global Y separation across all groups so adjacent sub-balancers never touch vertically
  const globalSplitYs = enforceMinSpacingY(sortedSrc.map((s) => s.y));
  const globalMergeYs = enforceMinSpacingY(sortedTgt.map((t) => t.y));
  let maxEndX = startX;

  for (let grp = 0; grp < g; grp++) {
    const grpSrc = sortedSrc.slice(grp * sm, (grp + 1) * sm);
    const grpTgt = sortedTgt.slice(grp * sn, (grp + 1) * sn);
    const grpSplitYs = globalSplitYs.slice(grp * sm, (grp + 1) * sm);
    const grpMergeYs = globalMergeYs.slice(grp * sn, (grp + 1) * sn);
    const grpRate = totalRatePerMin / g;

    if (sm === 1 && sn > 1) {
      // 1 -> sn Balanced Splitter Tree in corridor!
      const s0 = grpSrc[0];
      const plan = planBalancedSplitterTree(sn);
      const rightmostColX = startX + 4 + (plan.columnCount - 1) * BALANCER_COL_PITCH_X_M;
      const bottomY = Math.max(s0.y, grpTgt[grpTgt.length - 1].y) + 4.5 + grp * 1.4;
      const built = buildBalancedSplitterTree({
        targets: grpTgt.map((t, k) => ({ ...t, y: grpMergeYs[k] })),
        itemId,
        totalRatePerMin: grpRate,
        rightmostColCenterX: rightmostColX,
        loopbackY: bottomY,
        cb,
        labelPrefix: 'Bus',
      });
      // Reconnect any shifted Y targets back to exact target Y
      grpTgt.forEach((t, k) => {
        if (Math.abs(t.y - grpMergeYs[k]) > 0.2) {
          cb.addBelt(
            [
              { x: t.x, y: grpMergeYs[k] },
              { x: t.x, y: t.y },
            ],
            grpRate / sn,
            false
          );
        }
      });
      const elbowX = Math.max(s0.x + 1.5, built.entryPoint.x - 2);
      cb.addBelt(
        [
          { x: s0.x, y: s0.y },
          { x: elbowX, y: s0.y },
          { x: elbowX, y: built.entryPoint.y },
          { x: built.entryPoint.x, y: built.entryPoint.y },
        ],
        grpRate,
        false
      );
      maxEndX = Math.max(maxEndX, rightmostColX + half + 3);
    } else if (sm > 1 && sn === 1) {
      // sm -> 1 Balanced Merger Tree in corridor!
      const t0 = grpTgt[0];
      const built = buildBalancedMergerTree({
        sources: grpSrc.map((s, k) => ({ ...s, y: grpSplitYs[k] })),
        itemId,
        leftmostColCenterX: startX + 4,
        cb,
        labelPrefix: 'Bus',
      });
      const elbowX = Math.min(t0.x - 1.5, built.exitPoint.x + 2);
      cb.addBelt(
        [
          { x: built.exitPoint.x, y: built.exitPoint.y },
          { x: elbowX, y: built.exitPoint.y },
          { x: elbowX, y: t0.y },
          { x: t0.x, y: t0.y },
        ],
        grpRate,
        false
      );
      maxEndX = Math.max(maxEndX, built.rightEdgeX + 3);
    } else if (sm > 1 && sn > 1 && (sm > 3 || sn > 3)) {
      // General exact sm -> sn Cross-Balancer composed only from real 3-way-max parts:
      // each source -> its own balanced 1->sn Splitter Tree, transpose tracks, each target <- its own sm->1 Merger Tree.
      const splitPlan = planBalancedSplitterTree(sn);
      const mergePlan = planBalancedMergerTree(sm);
      const perSourceRate = grpRate / sm;
      const shareRate = grpRate / (sm * sn);
      const slot = MIN_BOX_CENTER_GAP_Y_M;

      const leftBandH = splitterTreeBandHeightM(sn);
      const rightBandH = sm * slot + 2;
      const leftTotalH = sm * leftBandH;
      const rightTotalH = sn * rightBandH;
      const allYs = [...grpSrc.map((s) => s.y), ...grpTgt.map((t) => t.y)];
      const centerY = allYs.reduce((a, b) => a + b, 0) / allYs.length;
      const leftTop = Math.max(4, centerY - leftTotalH / 2);
      const rightTop = Math.max(4, centerY - rightTotalH / 2);

      const rightmostSplitColX = startX + 4 + (splitPlan.columnCount - 1) * BALANCER_COL_PITCH_X_M;
      const crossLeftX = rightmostSplitColX + half + 3;
      const crossW = sm * sn * CROSS_TRACK_PITCH_X_M + 2;
      const crossRightX = crossLeftX + crossW;
      const mergeLeftColX = crossRightX + 4;

      // Left: one splitter tree per source, each in its own disjoint vertical band
      const leftSlotY: number[][] = [];
      for (let i = 0; i < sm; i++) {
        const bandTop = leftTop + i * leftBandH;
        const ys = Array.from({ length: sn }, (_, k) => bandTop + slot / 2 + k * slot);
        leftSlotY.push(ys);
        const built = buildBalancedSplitterTree({
          targets: ys.map((y) => ({ x: crossLeftX, y, ratePerMin: shareRate })),
          itemId,
          totalRatePerMin: perSourceRate,
          rightmostColCenterX: rightmostSplitColX,
          loopbackY: bandTop + Math.max(sn, splitPlan.capacity) * slot + 1.5,
          cb,
          labelPrefix: `Balancer ${sm}→${sn}`,
        });
        const s = grpSrc[i];
        const elbowX = Math.min(built.leftEdgeX - 1, startX + 0.6 + (i / Math.max(1, sm)) * 1.2);
        cb.addBelt(
          [
            { x: s.x, y: s.y },
            { x: elbowX, y: s.y },
            { x: elbowX, y: built.entryPoint.y },
            { x: built.entryPoint.x, y: built.entryPoint.y },
          ],
          perSourceRate,
          false
        );
      }

      // Right: one merger tree per target, each in its own disjoint vertical band
      let mergeRightEdge = mergeLeftColX;
      const rightSlotY: number[][] = [];
      for (let j = 0; j < sn; j++) {
        const bandTop = rightTop + j * rightBandH;
        const ys = Array.from({ length: sm }, (_, k) => bandTop + slot / 2 + k * slot);
        rightSlotY.push(ys);
        const built = buildBalancedMergerTree({
          sources: ys.map((y) => ({ x: crossRightX, y, ratePerMin: shareRate })),
          itemId,
          leftmostColCenterX: mergeLeftColX,
          cb,
          labelPrefix: `Balancer ${sm}→${sn}`,
        });
        mergeRightEdge = Math.max(mergeRightEdge, built.rightEdgeX);
        const t = grpTgt[j];
        const elbowX = Math.max(built.exitPoint.x + 1.5, Math.min(t.x - 1.5, built.exitPoint.x + 2 + j * 0.6));
        cb.addBelt(
          [
            { x: built.exitPoint.x, y: built.exitPoint.y },
            { x: elbowX, y: built.exitPoint.y },
            { x: elbowX, y: t.y },
            { x: t.x, y: t.y },
          ],
          grpRate / sn,
          false
        );
      }

      // Transpose: source i share j -> target j input i, each on its own vertical track
      let trackIdx = 0;
      for (let i = 0; i < sm; i++) {
        for (let j = 0; j < sn; j++) {
          const trackX = crossLeftX + 1 + trackIdx * CROSS_TRACK_PITCH_X_M;
          trackIdx++;
          cb.addBelt(
            [
              { x: crossLeftX, y: leftSlotY[i][j] },
              { x: trackX, y: leftSlotY[i][j] },
              { x: trackX, y: rightSlotY[j][i] },
              { x: crossRightX, y: rightSlotY[j][i] },
            ],
            shareRate,
            false
          );
        }
      }

      void mergePlan;
      maxEndX = Math.max(maxEndX, mergeRightEdge + 4);
    } else if (sm > 1 && sn > 1) {
      // Compact exact sm -> sn Cross-Balancer (both <= 3): 1 splitter per source, 1 merger per target
      const splitColX = startX + 4;
      const crossW = Math.max(6, Math.min(18, sm * sn * 1.4 + 4));
      const mergeColX = splitColX + BALANCER_COL_PITCH_X_M + crossW;

      const splitYs = grpSplitYs;
      const mergeYs = grpMergeYs;
      const shareRate = grpRate / (sm * sn);

      const splitExitLists: Array<Array<{ x: number; y: number }>> = [];
      for (let i = 0; i < sm; i++) {
        const s = grpSrc[i];
        const sy = splitYs[i];
        const inRate = grpRate / sm;
        cb.addLogistics({
          kind: 'splitter',
          label: `Balancer ${sm}→${sn}`,
          itemId,
          x: splitColX - half,
          y: sy - half,
          widthM: sz,
          heightM: sz,
          throughputPerMin: inRate,
          badge: `${sm}:${sn}`,
        });
        cb.addBelt(
          [
            { x: s.x, y: s.y },
            { x: splitColX - half - 1.5, y: s.y },
            { x: splitColX - half - 1.5, y: sy },
            { x: splitColX - half, y: sy },
          ],
          inRate,
          false
        );
        splitExitLists.push(
          Array.from({ length: sn }, () => ({ x: splitColX + half, y: sy }))
        );
      }

      // Emit right Merger column
      for (let j = 0; j < sn; j++) {
        const t = grpTgt[j];
        const my = mergeYs[j];
        const outRate = grpRate / sn;
        cb.addLogistics({
          kind: 'merger',
          label: `Balancer ${sm}→${sn} Merge`,
          itemId,
          x: mergeColX - half,
          y: my - half,
          widthM: sz,
          heightM: sz,
          throughputPerMin: outRate,
          badge: `${sm}:${sn}`,
        });
        cb.addBelt(
          [
            { x: mergeColX + half, y: my },
            { x: mergeColX + half + 1.5, y: my },
            { x: mergeColX + half + 1.5, y: t.y },
            { x: t.x, y: t.y },
          ],
          outRate,
          false
        );
      }

      // Cross-connect every splitter i to every merger j on clean staggered X tracks
      let trackIdx = 0;
      const totalTracks = sm * sn;
      for (let i = 0; i < sm; i++) {
        for (let j = 0; j < sn; j++) {
          const sp = splitExitLists[i][j];
          const my = mergeYs[j];
          const frac = (trackIdx + 1) / (totalTracks + 1);
          const trackX = splitColX + half + 1 + frac * (mergeColX - half - (splitColX + half) - 2);
          trackIdx++;
          cb.addBelt(
            [
              { x: sp.x, y: sp.y },
              { x: trackX, y: sp.y },
              { x: trackX, y: my },
              { x: mergeColX - half, y: my },
            ],
            shareRate,
            false
          );
        }
      }

      maxEndX = Math.max(maxEndX, mergeColX + half + 3);
    }
  }

  return { endX: maxEndX };
}
