import type {
  BankSummaryBanner,
  PhysicalFactoryLayout,
  PlacedLogistics,
  PlacedMachine,
  RoutedConduit,
} from './types';

const CELL_SIZE_M = 64;
const ROW_STRIDE = 131072; // supports up to ±65k cells (±4,000 km!)

function cellKey(cx: number, cy: number): number {
  return cy * ROW_STRIDE + cx;
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-8) {
    const ex = px - ax;
    const ey = py - ay;
    return ex * ex + ey * ey;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  const ex = px - projX;
  const ey = py - projY;
  return ex * ex + ey * ey;
}

export type LayoutHitResult =
  | { kind: 'banner'; data: BankSummaryBanner }
  | { kind: 'logistics'; data: PlacedLogistics }
  | { kind: 'machine'; data: PlacedMachine }
  | { kind: 'conduit'; data: RoutedConduit }
  | null;

export interface SpatialQueryResult {
  machines: PlacedMachine[];
  logistics: PlacedLogistics[];
  conduits: RoutedConduit[];
  banners: BankSummaryBanner[];
}

/**
 * O(1) cell-bucketed spatial hash index over a PhysicalFactoryLayout.
 * Uses reusable Uint32Array visit stamps for zero-GC-pressure 60 FPS viewport queries
 * and instant cursor/touch hit-testing even on 50,000+ building megabases.
 */
export class LayoutSpatialIndex {
  readonly layout: PhysicalFactoryLayout;
  private machineCells = new Map<number, number[]>();
  private logisticsCells = new Map<number, number[]>();
  private conduitCells = new Map<number, number[]>();
  private bannerCells = new Map<number, number[]>();

  private conduitBBox: Float32Array;
  private machineStamp: Uint32Array;
  private logisticsStamp: Uint32Array;
  private conduitStamp: Uint32Array;
  private bannerStamp: Uint32Array;
  private queryEpoch = 0;

  constructor(layout: PhysicalFactoryLayout) {
    this.layout = layout;
    this.machineStamp = new Uint32Array(layout.machines.length);
    this.logisticsStamp = new Uint32Array(layout.logistics.length);
    this.conduitStamp = new Uint32Array(layout.conduits.length);
    this.bannerStamp = new Uint32Array(layout.bankBanners.length);
    this.conduitBBox = new Float32Array(layout.conduits.length * 4);

    const insertRect = (
      map: Map<number, number[]>,
      idx: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number
    ) => {
      const cx1 = Math.floor(x1 / CELL_SIZE_M);
      const cy1 = Math.floor(y1 / CELL_SIZE_M);
      const cx2 = Math.floor(x2 / CELL_SIZE_M);
      const cy2 = Math.floor(y2 / CELL_SIZE_M);
      for (let cy = cy1; cy <= cy2; cy++) {
        for (let cx = cx1; cx <= cx2; cx++) {
          const k = cellKey(cx, cy);
          let bucket = map.get(k);
          if (!bucket) {
            bucket = [];
            map.set(k, bucket);
          }
          bucket.push(idx);
        }
      }
    };

    for (let i = 0; i < layout.machines.length; i++) {
      const m = layout.machines[i];
      insertRect(this.machineCells, i, m.x, m.y, m.x + m.widthM, m.y + m.heightM);
    }

    for (let i = 0; i < layout.logistics.length; i++) {
      const l = layout.logistics[i];
      insertRect(this.logisticsCells, i, l.x, l.y, l.x + l.widthM, l.y + l.heightM);
    }

    for (let i = 0; i < layout.bankBanners.length; i++) {
      const b = layout.bankBanners[i];
      insertRect(this.bannerCells, i, b.x, b.y, b.x + b.widthM, b.y + b.heightM);
    }

    for (let i = 0; i < layout.conduits.length; i++) {
      const c = layout.conduits[i];
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const p of c.points) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
      if (!Number.isFinite(minX)) continue;
      const off = i * 4;
      this.conduitBBox[off] = minX;
      this.conduitBBox[off + 1] = minY;
      this.conduitBBox[off + 2] = maxX;
      this.conduitBBox[off + 3] = maxY;
      // Insert per segment so long orthogonal L-shaped return buses don't pollute empty interior cells
      for (let s = 0; s < c.points.length - 1; s++) {
        const a = c.points[s];
        const b = c.points[s + 1];
        insertRect(
          this.conduitCells,
          i,
          Math.min(a.x, b.x) - 1,
          Math.min(a.y, b.y) - 1,
          Math.max(a.x, b.x) + 1,
          Math.max(a.y, b.y) + 1
        );
      }
    }
  }

  private nextEpoch(): number {
    this.queryEpoch = (this.queryEpoch + 1) >>> 0;
    if (this.queryEpoch === 0) {
      this.machineStamp.fill(0);
      this.logisticsStamp.fill(0);
      this.conduitStamp.fill(0);
      this.bannerStamp.fill(0);
      this.queryEpoch = 1;
    }
    return this.queryEpoch;
  }

  queryRect(x1: number, y1: number, x2: number, y2: number): SpatialQueryResult {
    const epoch = this.nextEpoch();
    const cx1 = Math.floor(x1 / CELL_SIZE_M);
    const cy1 = Math.floor(y1 / CELL_SIZE_M);
    const cx2 = Math.floor(x2 / CELL_SIZE_M);
    const cy2 = Math.floor(y2 / CELL_SIZE_M);

    const machines: PlacedMachine[] = [];
    const logistics: PlacedLogistics[] = [];
    const conduits: RoutedConduit[] = [];
    const banners: BankSummaryBanner[] = [];

    for (let cy = cy1; cy <= cy2; cy++) {
      for (let cx = cx1; cx <= cx2; cx++) {
        const k = cellKey(cx, cy);

        const mBucket = this.machineCells.get(k);
        if (mBucket) {
          for (let j = 0; j < mBucket.length; j++) {
            const idx = mBucket[j];
            if (this.machineStamp[idx] === epoch) continue;
            this.machineStamp[idx] = epoch;
            const m = this.layout.machines[idx];
            if (m.x + m.widthM >= x1 && m.x <= x2 && m.y + m.heightM >= y1 && m.y <= y2) {
              machines.push(m);
            }
          }
        }

        const lBucket = this.logisticsCells.get(k);
        if (lBucket) {
          for (let j = 0; j < lBucket.length; j++) {
            const idx = lBucket[j];
            if (this.logisticsStamp[idx] === epoch) continue;
            this.logisticsStamp[idx] = epoch;
            const l = this.layout.logistics[idx];
            if (l.x + l.widthM >= x1 && l.x <= x2 && l.y + l.heightM >= y1 && l.y <= y2) {
              logistics.push(l);
            }
          }
        }

        const cBucket = this.conduitCells.get(k);
        if (cBucket) {
          for (let j = 0; j < cBucket.length; j++) {
            const idx = cBucket[j];
            if (this.conduitStamp[idx] === epoch) continue;
            this.conduitStamp[idx] = epoch;
            const off = idx * 4;
            if (
              this.conduitBBox[off + 2] >= x1 &&
              this.conduitBBox[off] <= x2 &&
              this.conduitBBox[off + 3] >= y1 &&
              this.conduitBBox[off + 1] <= y2
            ) {
              conduits.push(this.layout.conduits[idx]);
            }
          }
        }

        const bBucket = this.bannerCells.get(k);
        if (bBucket) {
          for (let j = 0; j < bBucket.length; j++) {
            const idx = bBucket[j];
            if (this.bannerStamp[idx] === epoch) continue;
            this.bannerStamp[idx] = epoch;
            const b = this.layout.bankBanners[idx];
            if (b.x + b.widthM >= x1 && b.x <= x2 && b.y + b.heightM >= y1 && b.y <= y2) {
              banners.push(b);
            }
          }
        }
      }
    }

    return { machines, logistics, conduits, banners };
  }

  hitTest(
    worldX: number,
    worldY: number,
    opts: { showLogistics: boolean; showConduits: boolean; conduitToleranceM?: number }
  ): LayoutHitResult {
    const cx = Math.floor(worldX / CELL_SIZE_M);
    const cy = Math.floor(worldY / CELL_SIZE_M);
    const k = cellKey(cx, cy);

    // 1. Bank Repeat Banners (highest priority)
    const bBucket = this.bannerCells.get(k);
    if (bBucket) {
      for (let i = bBucket.length - 1; i >= 0; i--) {
        const b = this.layout.bankBanners[bBucket[i]];
        if (
          worldX >= b.x &&
          worldX <= b.x + b.widthM &&
          worldY >= b.y &&
          worldY <= b.y + b.heightM
        ) {
          return { kind: 'banner', data: b };
        }
      }
    }

    // 2. Logistics Blocks (Splitters, Mergers, Sources, Sinks)
    if (opts.showLogistics) {
      const lBucket = this.logisticsCells.get(k);
      if (lBucket) {
        for (let i = lBucket.length - 1; i >= 0; i--) {
          const l = this.layout.logistics[lBucket[i]];
          if (
            worldX >= l.x &&
            worldX <= l.x + l.widthM &&
            worldY >= l.y &&
            worldY <= l.y + l.heightM
          ) {
            return { kind: 'logistics', data: l };
          }
        }
      }
    }

    // 3. Machines
    const mBucket = this.machineCells.get(k);
    if (mBucket) {
      for (let i = mBucket.length - 1; i >= 0; i--) {
        const m = this.layout.machines[mBucket[i]];
        if (
          worldX >= m.x &&
          worldX <= m.x + m.widthM &&
          worldY >= m.y &&
          worldY <= m.y + m.heightM
        ) {
          return { kind: 'machine', data: m };
        }
      }
    }

    // 4. Conduits (check all 64m cells overlapping [worldX ± tol, worldY ± tol] so zoomed-out taps never miss across cell boundaries)
    if (opts.showConduits) {
      const tol = opts.conduitToleranceM ?? 1.25;
      const tolSq = tol * tol;
      const cx1 = Math.floor((worldX - tol) / CELL_SIZE_M);
      const cy1 = Math.floor((worldY - tol) / CELL_SIZE_M);
      const cx2 = Math.floor((worldX + tol) / CELL_SIZE_M);
      const cy2 = Math.floor((worldY + tol) / CELL_SIZE_M);
      const epoch = this.nextEpoch();

      let bestConduit: RoutedConduit | null = null;
      let bestDistSq = tolSq;

      for (let cellY = cy1; cellY <= cy2; cellY++) {
        for (let cellX = cx1; cellX <= cx2; cellX++) {
          const cBucket = this.conduitCells.get(cellKey(cellX, cellY));
          if (!cBucket) continue;
          for (let i = 0; i < cBucket.length; i++) {
            const idx = cBucket[i];
            if (this.conduitStamp[idx] === epoch) continue;
            this.conduitStamp[idx] = epoch;
            const off = idx * 4;
            if (
              worldX + tol < this.conduitBBox[off] ||
              worldX - tol > this.conduitBBox[off + 2] ||
              worldY + tol < this.conduitBBox[off + 1] ||
              worldY - tol > this.conduitBBox[off + 3]
            ) {
              continue;
            }
            const c = this.layout.conduits[idx];
            for (let s = 0; s < c.points.length - 1; s++) {
              const a = c.points[s];
              const b = c.points[s + 1];
              const dSq = pointToSegmentDistSq(worldX, worldY, a.x, a.y, b.x, b.y);
              if (dSq <= bestDistSq) {
                bestDistSq = dSq;
                bestConduit = c;
              }
            }
          }
        }
      }

      if (bestConduit) {
        return { kind: 'conduit', data: bestConduit };
      }
    }

    return null;
  }
}
