import { snapRational } from '../solver/rational';
import {
  PX_PER_M,
  RULER_PAD,
  columnLabel,
  getConduitStroke,
  logisticsVisual,
  truncateText,
} from './palette';
import type { LayoutHitResult, LayoutSpatialIndex } from './spatialIndex';
import type { LayoutOptions, PhysicalFactoryLayout } from './types';

export interface CanvasIconCache {
  get(url: string, onLoad: () => void): HTMLImageElement | null;
}

export function createCanvasIconCache(): CanvasIconCache {
  const images = new Map<string, HTMLImageElement>();
  const failed = new Set<string>();
  const callbacks = new Map<string, Set<() => void>>();

  return {
    get(url: string, onLoad: () => void): HTMLImageElement | null {
      if (!url || failed.has(url)) return null;
      const existing = images.get(url);
      if (existing) {
        if (existing.complete && existing.naturalWidth > 0) {
          return existing;
        }
        let cbs = callbacks.get(url);
        if (!cbs) {
          cbs = new Set();
          callbacks.set(url, cbs);
        }
        cbs.add(onLoad);
        return null;
      }

      const img = new Image();
      img.decoding = 'async';
      images.set(url, img);
      const cbs = new Set<() => void>([onLoad]);
      callbacks.set(url, cbs);
      img.onload = () => {
        const list = callbacks.get(url);
        callbacks.delete(url);
        if (list) {
          for (const fn of list) fn();
        }
      };
      img.onerror = () => {
        failed.add(url);
        images.delete(url);
        callbacks.delete(url);
      };
      img.src = url;
      return null;
    },
  };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export interface DrawLayoutParams {
  ctx: CanvasRenderingContext2D;
  widthCss: number;
  heightCss: number;
  spatialIndex: LayoutSpatialIndex;
  options: LayoutOptions;
  pan: { x: number; y: number };
  zoom: number;
  isDark: boolean;
  primaryColor: string;
  selectedNodeIds: Set<string>;
  hoverTarget: LayoutHitResult;
  iconCache: CanvasIconCache;
  onIconLoaded: () => void;
  /** When true, skips frustum culling & LOD (used for full-factory PNG export). */
  exportFull?: boolean;
}

/**
 * Hardware-accelerated HTML5 Canvas 2D blueprint renderer.
 * Draws 50,000+ physical 1:1 buildings, splitters, mergers, and belts at 60 FPS
 * using a single DOM node + O(1) Spatial Grid frustum culling + Zoom LOD.
 */
export function drawFactoryLayoutCanvas(params: DrawLayoutParams) {
  const {
    ctx,
    widthCss,
    heightCss,
    spatialIndex,
    options,
    pan,
    zoom,
    isDark,
    primaryColor,
    selectedNodeIds,
    hoverTarget,
    iconCache,
    onIconLoaded,
    exportFull = false,
  } = params;

  const layout = spatialIndex.layout;
  const blueprintBg = isDark ? '#0b1018' : '#f1f5f9';
  const floorBg = isDark ? '#0f1724' : '#ffffff';
  const gridStrokeMajor = isDark ? '#1e293b' : '#cbd5e1';
  const gridStrokeMinor = isDark ? '#131b27' : '#e2e8f0';
  const rulerText = isDark ? '#64748b' : '#475569';
  const machineFill = isDark ? '#161f2e' : '#ffffff';
  const machineHeaderFill = isDark ? '#1e293b' : '#f1f5f9';
  const machineStroke = isDark ? '#334155' : '#94a3b8';

  // Clear viewport background
  ctx.save();
  ctx.fillStyle = blueprintBg;
  ctx.fillRect(0, 0, widthCss, heightCss);

  // Transform into world blueprint pixel space (1m = PX_PER_M px)
  ctx.translate(pan.x, pan.y);
  ctx.scale(zoom, zoom);

  const worldW = layout.widthM * PX_PER_M;
  const worldH = layout.heightM * PX_PER_M;

  // Compute visible world rectangle in Satisfactory meters (with 24m overscan margin)
  const inv = 1 / Math.max(0.05, zoom * PX_PER_M);
  const visX1 = exportFull ? -1e6 : -pan.x * inv - 24;
  const visY1 = exportFull ? -1e6 : -pan.y * inv - 24;
  const visX2 = exportFull ? 1e6 : (widthCss - pan.x) * inv + 24;
  const visY2 = exportFull ? 1e6 : (heightCss - pan.y) * inv + 24;

  const showDetail = exportFull || zoom >= 0.3;
  const showPortSockets = exportFull || zoom >= 0.45;

  // 1. Foundation Floorplate & 8m × 8m Grid + A1/B2 Coordinate Rulers
  if (options.showFoundations) {
    const fM = layout.foundationSizeM;
    const fPx = fM * PX_PER_M;

    ctx.fillStyle = floorBg;
    ctx.fillRect(0, 0, worldW, worldH);

    // Optional 2m sub-grid when zoomed in closely
    if (!exportFull && zoom >= 0.7) {
      const subPx = 2 * PX_PER_M;
      const sx1 = Math.max(0, Math.floor(visX1 / 2) * 2);
      const sx2 = Math.min(layout.widthM, Math.ceil(visX2 / 2) * 2);
      const sy1 = Math.max(0, Math.floor(visY1 / 2) * 2);
      const sy2 = Math.min(layout.heightM, Math.ceil(visY2 / 2) * 2);
      ctx.beginPath();
      ctx.strokeStyle = gridStrokeMinor;
      ctx.lineWidth = 0.6;
      for (let xM = sx1; xM <= sx2; xM += 2) {
        if (xM % fM === 0) continue;
        const x = (xM / 2) * subPx;
        ctx.moveTo(x, Math.max(0, sy1 * PX_PER_M));
        ctx.lineTo(x, Math.min(worldH, sy2 * PX_PER_M));
      }
      for (let yM = sy1; yM <= sy2; yM += 2) {
        if (yM % fM === 0) continue;
        const y = (yM / 2) * subPx;
        ctx.moveTo(Math.max(0, sx1 * PX_PER_M), y);
        ctx.lineTo(Math.min(worldW, sx2 * PX_PER_M), y);
      }
      ctx.stroke();
    }

    // 8m Foundation major lines (culled to visible columns/rows)
    const startCol = exportFull ? 0 : Math.max(0, Math.floor(visX1 / fM));
    const endCol = exportFull
      ? layout.bom.foundationsX
      : Math.min(layout.bom.foundationsX, Math.ceil(visX2 / fM));
    const startRow = exportFull ? 0 : Math.max(0, Math.floor(visY1 / fM));
    const endRow = exportFull
      ? layout.bom.foundationsY
      : Math.min(layout.bom.foundationsY, Math.ceil(visY2 / fM));

    const lineY1 = Math.max(0, startRow * fPx);
    const lineY2 = Math.min(worldH, endRow * fPx);
    const lineX1 = Math.max(0, startCol * fPx);
    const lineX2 = Math.min(worldW, endCol * fPx);

    // Step grid lines when zoomed very far out so 1000+ lines never alias into solid mush
    const gridStep = exportFull ? 1 : zoom >= 0.22 ? 1 : zoom >= 0.12 ? 2 : 4;
    ctx.beginPath();
    ctx.strokeStyle = gridStrokeMajor;
    ctx.lineWidth = 1.2;
    for (let c = Math.floor(startCol / gridStep) * gridStep; c <= endCol; c += gridStep) {
      const x = c * fPx;
      ctx.moveTo(x, lineY1);
      ctx.lineTo(x, lineY2);
    }
    for (let r = Math.floor(startRow / gridStep) * gridStep; r <= endRow; r += gridStep) {
      const y = r * fPx;
      ctx.moveTo(lineX1, y);
      ctx.lineTo(lineX2, y);
    }
    ctx.stroke();

    // Outer border
    ctx.strokeStyle = gridStrokeMajor;
    ctx.lineWidth = 2;
    ctx.strokeRect(0, 0, worldW, worldH);

    // A/B/C and 1/2/3 Coordinate Rulers
    const rulerStep = exportFull ? 1 : zoom >= 0.45 ? 1 : zoom >= 0.25 ? 2 : 5;
    ctx.fillStyle = rulerText;
    ctx.font = '600 11px ui-monospace, SFMono-Regular, monospace';
    ctx.textBaseline = 'alphabetic';

    ctx.textAlign = 'center';
    for (
      let c = Math.floor(startCol / rulerStep) * rulerStep;
      c < Math.min(endCol + 1, layout.bom.foundationsX);
      c += rulerStep
    ) {
      if (c < 0) continue;
      ctx.fillText(columnLabel(c), (c + 0.5) * fPx, -8);
    }

    ctx.textAlign = 'right';
    for (
      let r = Math.floor(startRow / rulerStep) * rulerStep;
      r < Math.min(endRow + 1, layout.bom.foundationsY);
      r += rulerStep
    ) {
      if (r < 0) continue;
      ctx.fillText(String(r + 1), -10, (r + 0.5) * fPx + 4);
    }
  }

  // Query Spatial Grid for visible objects in O(1)
  const visible = exportFull
    ? {
        machines: layout.machines,
        logistics: layout.logistics,
        conduits: layout.conduits,
        banners: layout.bankBanners,
      }
    : spatialIndex.queryRect(visX1, visY1, visX2, visY2);

  // 2. Bank Repeat Banners (Summarized Mega-Banks)
  if (visible.banners.length > 0) {
    for (let i = 0; i < visible.banners.length; i++) {
      const b = visible.banners[i];
      const bx = b.x * PX_PER_M;
      const by = b.y * PX_PER_M;
      const bw = b.widthM * PX_PER_M;
      const bh = b.heightM * PX_PER_M;

      drawRoundedRect(ctx, bx, by, bw, bh, 8);
      ctx.fillStyle = isDark ? '#1e1b4b' : '#eef2ff';
      ctx.fill();
      ctx.save();
      ctx.setLineDash([6, 3]);
      ctx.strokeStyle = '#6366f1';
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.restore();

      if (showDetail) {
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle = isDark ? '#c7d2fe' : '#312e81';
        ctx.font = '800 12px Inter, system-ui, sans-serif';
        ctx.fillText(
          `×${b.repeatCount.toLocaleString()} Parallel Lanes · ${b.totalUnits.toLocaleString()} ${b.machineName}s`,
          bx + 12,
          by + bh * 0.44
        );
        ctx.fillStyle = isDark ? '#a5b4fc' : '#4338ca';
        ctx.font = '600 10px Inter, system-ui, sans-serif';
        ctx.fillText(
          `${b.recipeName} (${b.unitsPerLane}/lane — repeat this lane blueprint ×${b.repeatCount.toLocaleString()})`,
          bx + 12,
          by + bh * 0.78
        );
      }
    }
  }

  // 3. Routed Conveyor Belts & Pipelines
  if (options.showConduits) {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (let i = 0; i < visible.conduits.length; i++) {
      const c = visible.conduits[i];
      if (c.points.length < 2) continue;
      const stroke = getConduitStroke(c, options.colorMode);
      const isFluid = c.form !== 'solid';
      const isHovered = hoverTarget?.kind === 'conduit' && hoverTarget.data.id === c.id;

      const tracePath = () => {
        ctx.beginPath();
        ctx.moveTo(c.points[0].x * PX_PER_M, c.points[0].y * PX_PER_M);
        for (let k = 1; k < c.points.length; k++) {
          ctx.lineTo(c.points[k].x * PX_PER_M, c.points[k].y * PX_PER_M);
        }
      };

      // Loopback purple halo
      if (c.isLoopback) {
        tracePath();
        ctx.strokeStyle = 'rgba(168, 85, 247, 0.35)';
        ctx.lineWidth = 11;
        ctx.setLineDash([]);
        ctx.stroke();
      }

      // Fluid pipe casing
      if (isFluid && showDetail) {
        tracePath();
        ctx.strokeStyle = isDark ? '#0f172a' : '#e2e8f0';
        ctx.lineWidth = isHovered ? 10 : 8;
        ctx.setLineDash([]);
        ctx.stroke();
      }

      // Main belt / pipe line
      tracePath();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = isHovered ? 6 : isFluid ? 4.5 : 4;
      if (c.exceedsMaxTier) ctx.setLineDash([6, 4]);
      else if (c.isLoopback) ctx.setLineDash([10, 5]);
      else if (isFluid) ctx.setLineDash([8, 3]);
      else ctx.setLineDash([]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Directional chevron & trunk rate label on longer segments (when zoomed in)
      if (showDetail) {
        let bestSegIdx = 0;
        let bestSegLen = 0;
        for (let k = 0; k < c.points.length - 1; k++) {
          const segLen = Math.hypot(
            c.points[k + 1].x - c.points[k].x,
            c.points[k + 1].y - c.points[k].y
          );
          if (segLen > bestSegLen) {
            bestSegLen = segLen;
            bestSegIdx = k;
          }
        }
        const pA = c.points[bestSegIdx];
        const pB = c.points[bestSegIdx + 1] ?? pA;
        const midX = ((pA.x + pB.x) / 2) * PX_PER_M;
        const midY = ((pA.y + pB.y) / 2) * PX_PER_M;

        if (bestSegLen >= 3.2) {
          const angle = Math.atan2(pB.y - pA.y, pB.x - pA.x);
          ctx.save();
          ctx.translate(midX, midY);
          ctx.rotate(angle);
          ctx.beginPath();
          ctx.moveTo(-5, -4);
          ctx.lineTo(5, 0);
          ctx.lineTo(-5, 4);
          ctx.lineTo(-2.5, 0);
          ctx.closePath();
          ctx.fillStyle = stroke;
          ctx.fill();
          ctx.strokeStyle = isDark ? '#0b1018' : '#ffffff';
          ctx.lineWidth = 0.8;
          ctx.stroke();
          ctx.restore();
        }

        if (options.showLabels && bestSegLen >= 10 && c.ratePerMin > 0.01) {
          const pillX = midX - 36;
          const pillY = midY - 17;
          drawRoundedRect(ctx, pillX, pillY, 72, 15, 4);
          ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.92)' : 'rgba(255, 255, 255, 0.92)';
          ctx.fill();
          ctx.strokeStyle = stroke;
          ctx.lineWidth = 1;
          ctx.stroke();

          ctx.fillStyle = isDark ? '#f1f5f9' : '#0f172a';
          ctx.font = '700 8.5px ui-monospace, SFMono-Regular, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'alphabetic';
          ctx.fillText(
            `${snapRational(c.ratePerMin).formatted}${isFluid ? 'm³' : '/m'}`,
            midX,
            midY - 6
          );
        }
      }
    }
  }

  // 4. Physical Machine Footprints
  for (let i = 0; i < visible.machines.length; i++) {
    const m = visible.machines[i];
    const x = m.x * PX_PER_M;
    const y = m.y * PX_PER_M;
    const w = m.widthM * PX_PER_M;
    const h = m.heightM * PX_PER_M;
    const isSelected = selectedNodeIds.has(m.sourceNodeId);
    const isHovered = hoverTarget?.kind === 'machine' && hoverTarget.data.id === m.id;
    const statusColor =
      m.status === 'deadlocked' || m.status === 'backed_up'
        ? '#ef4444'
        : m.status === 'starved'
          ? '#f59e0b'
          : m.status === 'idle'
            ? '#64748b'
            : primaryColor;

    // Main chassis
    drawRoundedRect(ctx, x, y, w, h, 6);
    ctx.fillStyle = machineFill;
    ctx.fill();
    ctx.strokeStyle = isSelected ? '#38bdf8' : isHovered ? statusColor : machineStroke;
    ctx.lineWidth = isSelected ? 3 : isHovered ? 2.4 : 1.5;
    ctx.stroke();

    // Header bar
    if (showDetail) {
      drawRoundedRect(ctx, x + 1, y + 1, w - 2, Math.min(18, h * 0.28), 5);
      ctx.fillStyle = machineHeaderFill;
      ctx.fill();
    }

    // Top status stripe
    ctx.beginPath();
    ctx.moveTo(x + 3, y + 1.5);
    ctx.lineTo(x + w - 3, y + 1.5);
    ctx.strokeStyle = statusColor;
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.stroke();

    // Machine icon
    if (showDetail && m.icon && h >= 44 && w >= 60) {
      const img = iconCache.get(m.icon, onIconLoaded);
      if (img) {
        const iconSize = Math.min(34, h * 0.45);
        ctx.drawImage(img, x + 6, y + Math.min(20, h * 0.3) + 2, iconSize, iconSize);
      }
    }

    // Labels
    if (showDetail && options.showLabels) {
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
      ctx.fillStyle = isDark ? '#e2e8f0' : '#0f172a';
      ctx.font = '700 9.5px Inter, system-ui, sans-serif';
      ctx.fillText(`${truncateText(m.machineName, 16)} #${m.instanceIndex}`, x + 6, y + 13);

      if (m.laneCount > 1) {
        ctx.textAlign = 'right';
        ctx.fillStyle = '#38bdf8';
        ctx.font = '700 8.5px Inter, system-ui, sans-serif';
        ctx.fillText(
          m.representedLanes && m.representedLanes > 1
            ? `×${m.representedLanes} Lanes`
            : `L${m.laneIndex + 1}/${m.laneCount}`,
          x + w - 6,
          y + 13
        );
      }

      const textLeft = x + (m.icon && w >= 60 ? Math.min(44, h * 0.45 + 12) : 6);
      ctx.textAlign = 'left';

      if (h >= 48) {
        ctx.fillStyle = isDark ? '#cbd5e1' : '#334155';
        ctx.font = '600 9px Inter, system-ui, sans-serif';
        ctx.fillText(truncateText(m.recipeName, 16), textLeft, y + Math.min(20, h * 0.3) + 15);
      }

      const clockPct = Math.round(m.clockSpeed * 1000) / 10;
      const clockColor =
        m.clockSpeed > 1.001
          ? '#10b981'
          : m.clockSpeed < 0.999
            ? '#f59e0b'
            : isDark
              ? '#94a3b8'
              : '#475569';
      ctx.fillStyle = clockColor;
      ctx.font = '700 9.5px ui-monospace, SFMono-Regular, monospace';
      ctx.fillText(
        `${clockPct}%${m.somersloops > 0 ? ` · 🟣×${m.somersloops}` : ''}`,
        textLeft,
        y + h - 7
      );
    }

    // Physical Input & Output Port Sockets
    if (showPortSockets) {
      for (let pIdx = 0; pIdx < m.ports.length; pIdx++) {
        const p = m.ports[pIdx];
        const px = p.x * PX_PER_M;
        const py = p.y * PX_PER_M;
        if (p.form !== 'solid') {
          ctx.beginPath();
          ctx.arc(px, py, 4.2, 0, Math.PI * 2);
          ctx.fillStyle = '#06b6d4';
          ctx.fill();
          ctx.strokeStyle = isDark ? '#0f172a' : '#ffffff';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        } else {
          drawRoundedRect(ctx, px - 3.5, py - 3.5, 7, 7, 1.5);
          ctx.fillStyle = p.direction === 'in' ? '#f59e0b' : '#22c55e';
          ctx.fill();
          ctx.strokeStyle = isDark ? '#0f172a' : '#ffffff';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
      }
    }
  }

  // 5. Logistics Blocks (Splitters, Mergers, Priority/Rate Splitters, Pipe Junctions, Sources, Sinks)
  if (options.showLogistics) {
    for (let i = 0; i < visible.logistics.length; i++) {
      const l = visible.logistics[i];
      const x = l.x * PX_PER_M;
      const y = l.y * PX_PER_M;
      const w = l.widthM * PX_PER_M;
      const h = l.heightM * PX_PER_M;
      const vis = logisticsVisual(l.kind);
      const isSelected = Boolean(l.sourceNodeId && selectedNodeIds.has(l.sourceNodeId));
      const isHovered = hoverTarget?.kind === 'logistics' && hoverTarget.data.id === l.id;

      if (l.kind === 'pipe_junction') {
        ctx.beginPath();
        ctx.arc(x + w / 2, y + h / 2, w / 2, 0, Math.PI * 2);
        ctx.fillStyle = isDark ? vis.fillDark : vis.fillLight;
        ctx.fill();
        ctx.strokeStyle = isSelected ? '#38bdf8' : vis.stroke;
        ctx.lineWidth = isSelected || isHovered ? 2.5 : 1.8;
        ctx.stroke();

        if (showDetail) {
          ctx.beginPath();
          ctx.moveTo(x + 4, y + h / 2);
          ctx.lineTo(x + w - 4, y + h / 2);
          ctx.moveTo(x + w / 2, y + 4);
          ctx.lineTo(x + w / 2, y + h - 4);
          ctx.strokeStyle = vis.stroke;
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      } else {
        drawRoundedRect(ctx, x, y, w, h, 5);
        ctx.fillStyle = isDark ? vis.fillDark : vis.fillLight;
        ctx.fill();
        ctx.strokeStyle = isSelected ? '#38bdf8' : vis.stroke;
        ctx.lineWidth = isSelected ? 2.8 : isHovered ? 2.4 : 1.6;
        ctx.stroke();

        if (showDetail) {
          const img = l.icon && w >= 60 && h >= 50 ? iconCache.get(l.icon, onIconLoaded) : null;
          if (l.icon && w >= 60 && h >= 50) {
            const iconSz = Math.min(32, h - 14);
            if (img) ctx.drawImage(img, x + 6, y + 6, iconSz, iconSz);
            if (options.showLabels) {
              const tx = x + Math.min(42, h - 8);
              ctx.textAlign = 'left';
              ctx.textBaseline = 'alphabetic';
              ctx.fillStyle = isDark ? '#f8fafc' : '#0f172a';
              ctx.font = '700 9.5px Inter, system-ui, sans-serif';
              ctx.fillText(truncateText(l.label, 14), tx, y + 19);
              ctx.fillStyle = isDark ? vis.text : vis.stroke;
              ctx.font = '700 9px ui-monospace, SFMono-Regular, monospace';
              ctx.fillText(`${snapRational(l.throughputPerMin).formatted}/m`, tx, y + 33);
            }
          } else {
            ctx.textAlign = 'center';
            ctx.textBaseline = 'alphabetic';
            ctx.fillStyle = isDark ? vis.text : vis.stroke;
            ctx.font = `800 ${w >= 44 ? 13 : 10}px ui-monospace, SFMono-Regular, monospace`;
            ctx.fillText(vis.short, x + w / 2, y + h / 2 + 4);
          }

          if (l.badge && options.showLabels) {
            ctx.textAlign = 'center';
            ctx.textBaseline = 'alphabetic';
            ctx.fillStyle = isDark ? '#e2e8f0' : '#0f172a';
            ctx.font = '700 7.5px Inter, system-ui, sans-serif';
            ctx.fillText(l.badge, x + w / 2, y + h - 4);
          }
        }
      }
    }
  }

  ctx.restore();
}

/**
 * Renders the complete 1:1 floorplan (ignoring pan/zoom culling) to a high-DPI PNG Blob
 * directly on an offscreen Canvas 2D — fast, sharp, and browser-safe.
 */
export async function renderFullLayoutToPngBlob(
  spatialIndex: LayoutSpatialIndex,
  options: LayoutOptions,
  isDark: boolean,
  primaryColor: string,
  iconCache: CanvasIconCache
): Promise<Blob | null> {
  const layout: PhysicalFactoryLayout = spatialIndex.layout;
  const fullW = layout.widthM * PX_PER_M + RULER_PAD * 2;
  const fullH = layout.heightM * PX_PER_M + RULER_PAD * 2;
  // Clamp max PNG dimension to 4096px so tablets & browsers never run out of canvas RAM
  const maxDim = Math.max(fullW, fullH);
  const scale = maxDim > 4096 ? 4096 / maxDim : Math.min(2, Math.max(1, 3000 / maxDim));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(fullW * scale));
  canvas.height = Math.max(1, Math.round(fullH * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.scale(scale, scale);
  drawFactoryLayoutCanvas({
    ctx,
    widthCss: fullW,
    heightCss: fullH,
    spatialIndex,
    options,
    pan: { x: RULER_PAD, y: RULER_PAD },
    zoom: 1,
    isDark,
    primaryColor,
    selectedNodeIds: new Set(),
    hoverTarget: null,
    iconCache,
    onIconLoaded: () => {},
    exportFull: true,
  });

  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/png');
  });
}
