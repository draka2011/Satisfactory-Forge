import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  AlertTriangle,
  Boxes,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  Grid3x3,
  Image as ImageIcon,
  Info,
  Maximize2,
  Minus,
  Plus,
  Sparkles,
  Workflow,
} from 'lucide-react';
import { compileFactoryLayout } from '../../layout/compiler';
import type {
  PlacedLogistics,
  PlacedMachine,
  RoutedConduit,
} from '../../layout/types';
import { getScopeAtPath, useFactoryStore } from '../../store/factoryStore';
import { snapRational } from '../../solver/rational';

const PX_PER_M = 12;

const TIER_COLORS_SOLID = [
  '#94a3b8', // Mk.1
  '#3b82f6', // Mk.2
  '#06b6d4', // Mk.3
  '#10b981', // Mk.4
  '#f59e0b', // Mk.5
  '#a855f7', // Mk.6
  '#ec4899', // Mk.7+
];

const TIER_COLORS_FLUID = [
  '#38bdf8', // Pipe Mk.1
  '#0ea5e9', // Pipe Mk.2
  '#6366f1', // Pipe Mk.3
  '#8b5cf6', // Pipe Mk.4+
];

function hashItemColor(itemId: string, isFluid: boolean): string {
  let h = 2166136261;
  for (let i = 0; i < itemId.length; i++) {
    h ^= itemId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const hue = isFluid
    ? 185 + (Math.abs(h) % 55) // cool cyan-blue range for fluids/gases
    : Math.abs(h) % 360;
  const sat = isFluid ? 82 : 74;
  const light = 54;
  return `hsl(${hue}, ${sat}%, ${light}%)`;
}

function getConduitStroke(
  conduit: RoutedConduit,
  colorMode: 'by_item' | 'by_tier'
): string {
  if (conduit.exceedsMaxTier) return '#ef4444';
  if (colorMode === 'by_tier') {
    if (conduit.form !== 'solid') {
      return TIER_COLORS_FLUID[
        Math.min(TIER_COLORS_FLUID.length - 1, Math.max(0, conduit.tierIndex))
      ];
    }
    return TIER_COLORS_SOLID[
      Math.min(TIER_COLORS_SOLID.length - 1, Math.max(0, conduit.tierIndex))
    ];
  }
  return hashItemColor(conduit.itemId, conduit.form !== 'solid');
}

function columnLabel(idx: number): string {
  let n = idx;
  let out = '';
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

function foundationCoordLabel(xM: number, yM: number, foundationM: number): string {
  const col = Math.max(0, Math.floor(xM / foundationM));
  const row = Math.max(0, Math.floor(yM / foundationM)) + 1;
  return `${columnLabel(col)}${row}`;
}

function logisticsVisual(kind: PlacedLogistics['kind']): {
  short: string;
  fillDark: string;
  fillLight: string;
  stroke: string;
  text: string;
} {
  switch (kind) {
    case 'splitter':
      return {
        short: 'S',
        fillDark: '#134e4a',
        fillLight: '#ccfbf1',
        stroke: '#14b8a6',
        text: '#2dd4bf',
      };
    case 'merger':
      return {
        short: 'M',
        fillDark: '#78350f',
        fillLight: '#fef3c7',
        stroke: '#f59e0b',
        text: '#fbbf24',
      };
    case 'priority_splitter':
      return {
        short: 'PS',
        fillDark: '#0c4a6e',
        fillLight: '#e0f2fe',
        stroke: '#0ea5e9',
        text: '#38bdf8',
      };
    case 'priority_merger':
      return {
        short: 'PM',
        fillDark: '#4c1d95',
        fillLight: '#ede9fe',
        stroke: '#a855f7',
        text: '#c084fc',
      };
    case 'rate_splitter':
      return {
        short: 'RS',
        fillDark: '#064e3b',
        fillLight: '#d1fae5',
        stroke: '#10b981',
        text: '#34d399',
      };
    case 'pipe_junction':
      return {
        short: 'J',
        fillDark: '#083344',
        fillLight: '#cffafe',
        stroke: '#06b6d4',
        text: '#22d3ee',
      };
    case 'source_port':
      return {
        short: 'IN',
        fillDark: '#14532d',
        fillLight: '#dcfce7',
        stroke: '#22c55e',
        text: '#4ade80',
      };
    case 'sink_building':
      return {
        short: 'OUT',
        fillDark: '#7c2d12',
        fillLight: '#ffedd5',
        stroke: '#f97316',
        text: '#fb923c',
      };
  }
}

type HoverTarget =
  | { kind: 'machine'; data: PlacedMachine }
  | { kind: 'logistics'; data: PlacedLogistics }
  | { kind: 'conduit'; data: RoutedConduit }
  | null;

export function FactoryLayoutView() {
  const graph = useFactoryStore((s) => s.graph);
  const activeSubGraphPath = useFactoryStore((s) => s.activeSubGraphPath);
  const profile = useFactoryStore((s) => s.profile);
  const solverResult = useFactoryStore((s) => s.solverResult);
  const selectedBeltTierId = useFactoryStore((s) => s.selectedBeltTierId);
  const selectedPipeTierId = useFactoryStore((s) => s.selectedPipeTierId);
  const setSelectedBeltTierId = useFactoryStore((s) => s.setSelectedBeltTierId);
  const setSelectedPipeTierId = useFactoryStore((s) => s.setSelectedPipeTierId);
  const layoutOptions = useFactoryStore((s) => s.layoutOptions);
  const updateLayoutOptions = useFactoryStore((s) => s.updateLayoutOptions);
  const selectedNodeIds = useFactoryStore((s) => s.selectedNodeIds);
  const selectNodes = useFactoryStore((s) => s.setSelectedNodeIds);
  const setActiveView = useFactoryStore((s) => s.setActiveView);
  const setWizardOpen = useFactoryStore((s) => s.setWizardOpen);
  const colorMode = useFactoryStore((s) => s.colorMode);

  const isDark = colorMode === 'dark';

  const layout = useMemo(() => {
    if (!profile) return null;
    const scopeGraph =
      layoutOptions.scopeMode === 'active'
        ? getScopeAtPath(graph, activeSubGraphPath)
        : graph;
    return compileFactoryLayout(
      scopeGraph,
      profile,
      solverResult,
      selectedBeltTierId,
      selectedPipeTierId,
      layoutOptions
    );
  }, [
    graph,
    activeSubGraphPath,
    profile,
    solverResult,
    selectedBeltTierId,
    selectedPipeTierId,
    layoutOptions,
  ]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const [zoom, setZoom] = useState(0.85);
  const [pan, setPan] = useState({ x: 36, y: 36 });
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{
    dist: number;
    midX: number;
    midY: number;
    zoom: number;
    panX: number;
    panY: number;
  } | null>(null);
  const zoomRef = useRef(zoom);
  const panRef = useRef(pan);
  zoomRef.current = zoom;
  panRef.current = pan;

  const [hoverTarget, setHoverTarget] = useState<HoverTarget>(null);
  const [bomOpen, setBomOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1280 : true
  );
  const [layersMenuOpen, setLayersMenuOpen] = useState(false);
  const [viewportSize, setViewportSize] = useState({ w: 1200, h: 800 });
  const [exportingFull, setExportingFull] = useState(false);
  const lastFitSigRef = useRef<string>('');

  // Track viewport size for fast frustum/viewport culling
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        setViewportSize({ w: r.width, h: r.height });
      }
    };
    updateSize();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Precompute conduit bounding boxes once per layout compile for O(1) viewport culling
  const conduitBounds = useMemo(() => {
    if (!layout) return [];
    return layout.conduits.map((c) => {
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
      return { conduit: c, minX, minY, maxX, maxY };
    });
  }, [layout]);

  const worldW = (layout?.widthM ?? 32) * PX_PER_M;
  const worldH = (layout?.heightM ?? 32) * PX_PER_M;
  const rulerPad = 24;

  // Visible world bounds in Satisfactory meters (with 24m overscan margin for smooth panning)
  const visBounds = useMemo(() => {
    if (exportingFull) {
      return { x1: -1e6, y1: -1e6, x2: 1e6, y2: 1e6 };
    }
    const marginM = 24;
    const inv = 1 / Math.max(0.05, zoom * PX_PER_M);
    return {
      x1: -pan.x * inv - marginM,
      y1: -pan.y * inv - marginM,
      x2: (viewportSize.w - pan.x) * inv + marginM,
      y2: (viewportSize.h - pan.y) * inv + marginM,
    };
  }, [exportingFull, pan.x, pan.y, zoom, viewportSize.w, viewportSize.h]);

  const visibleMachines = useMemo(() => {
    if (!layout) return [];
    if (exportingFull) return layout.machines;
    const { x1, y1, x2, y2 } = visBounds;
    return layout.machines.filter(
      (m) => m.x + m.widthM >= x1 && m.x <= x2 && m.y + m.heightM >= y1 && m.y <= y2
    );
  }, [layout, exportingFull, visBounds]);

  const visibleLogistics = useMemo(() => {
    if (!layout) return [];
    if (exportingFull) return layout.logistics;
    const { x1, y1, x2, y2 } = visBounds;
    return layout.logistics.filter(
      (l) => l.x + l.widthM >= x1 && l.x <= x2 && l.y + l.heightM >= y1 && l.y <= y2
    );
  }, [layout, exportingFull, visBounds]);

  const visibleConduits = useMemo(() => {
    if (!layout) return [];
    if (exportingFull) return layout.conduits;
    const { x1, y1, x2, y2 } = visBounds;
    const out: RoutedConduit[] = [];
    for (let i = 0; i < conduitBounds.length; i++) {
      const b = conduitBounds[i];
      if (b.maxX >= x1 && b.minX <= x2 && b.maxY >= y1 && b.minY <= y2) {
        out.push(b.conduit);
      }
    }
    return out;
  }, [layout, exportingFull, conduitBounds, visBounds]);

  const visibleBanners = useMemo(() => {
    if (!layout) return [];
    if (exportingFull) return layout.bankBanners;
    const { x1, y1, x2, y2 } = visBounds;
    return layout.bankBanners.filter(
      (b) => b.x + b.widthM >= x1 && b.x <= x2 && b.y + b.heightM >= y1 && b.y <= y2
    );
  }, [layout, exportingFull, visBounds]);

  const showDetail = exportingFull || zoom >= 0.3;
  const showPortSockets = exportingFull || zoom >= 0.45;

  const fitToView = useCallback(() => {
    const el = containerRef.current;
    if (!el || !layout) return;
    const rect = el.getBoundingClientRect();
    const availW = Math.max(200, rect.width - 48);
    const availH = Math.max(200, rect.height - 96);
    const totalW = layout.widthM * PX_PER_M + rulerPad * 2;
    const totalH = layout.heightM * PX_PER_M + rulerPad * 2;
    const nextZoom = Math.max(0.18, Math.min(1.6, Math.min(availW / totalW, availH / totalH)));
    const nextPanX = (rect.width - totalW * nextZoom) / 2;
    const nextPanY = (rect.height - totalH * nextZoom) / 2 + 18;
    setZoom(nextZoom);
    setPan({ x: nextPanX, y: nextPanY });
  }, [layout]);

  // Auto-fit when profile changes or factory transitions from empty -> populated
  useEffect(() => {
    if (!layout || !profile) return;
    const sig = `${profile.id}:${layout.machines.length > 0 ? 'nonempty' : 'empty'}:${layout.bom.foundationsX}x${layout.bom.foundationsY}`;
    if (lastFitSigRef.current === '' || lastFitSigRef.current.split(':')[0] !== profile.id || lastFitSigRef.current.split(':')[1] !== (layout.machines.length > 0 ? 'nonempty' : 'empty')) {
      lastFitSigRef.current = sig;
      fitToView();
    }
  }, [layout, profile, fitToView]);

  // Mouse wheel zoom centered on cursor
  const handleWheel = useCallback((e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
    setZoom((prevZoom) => {
      const nextZoom = Math.max(0.15, Math.min(4.5, prevZoom * factor));
      const ratio = nextZoom / prevZoom;
      setPan((prevPan) => ({
        x: mx - (mx - prevPan.x) * ratio,
        y: my - (my - prevPan.y) * ratio,
      }));
      return nextZoom;
    });
  }, []);

  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return;
    // Ignore clicks on floating controls
    if ((e.target as HTMLElement).closest('[data-layout-ui="true"]')) return;
    const pointers = activePointersRef.current;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 1) {
      setIsPanning(true);
      pinchStartRef.current = null;
      panStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        panX: panRef.current.x,
        panY: panRef.current.y,
      };
    } else if (pointers.size === 2) {
      const el = containerRef.current;
      const rect = el?.getBoundingClientRect();
      const [p1, p2] = Array.from(pointers.values());
      const dist = Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      const midX = (p1.x + p2.x) / 2 - (rect?.left ?? 0);
      const midY = (p1.y + p2.y) / 2 - (rect?.top ?? 0);
      pinchStartRef.current = {
        dist,
        midX,
        midY,
        zoom: zoomRef.current,
        panX: panRef.current.x,
        panY: panRef.current.y,
      };
      setIsPanning(true);
    }
  }, []);

  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const pointers = activePointersRef.current;
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 2 && pinchStartRef.current) {
      const el = containerRef.current;
      const rect = el?.getBoundingClientRect();
      const [p1, p2] = Array.from(pointers.values());
      const dist = Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      const midX = (p1.x + p2.x) / 2 - (rect?.left ?? 0);
      const midY = (p1.y + p2.y) / 2 - (rect?.top ?? 0);
      const start = pinchStartRef.current;
      const nextZoom = Math.max(0.15, Math.min(4.5, start.zoom * (dist / start.dist)));
      const ratio = nextZoom / start.zoom;
      const nextPanX = midX - (start.midX - start.panX) * ratio;
      const nextPanY = midY - (start.midY - start.panY) * ratio;
      setZoom(nextZoom);
      setPan({ x: nextPanX, y: nextPanY });
    } else if (pointers.size === 1 && isPanning) {
      const dx = e.clientX - panStartRef.current.x;
      const dy = e.clientY - panStartRef.current.y;
      setPan({ x: panStartRef.current.panX + dx, y: panStartRef.current.panY + dy });
    }
  }, [isPanning]);

  const handlePointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const pointers = activePointersRef.current;
    pointers.delete(e.pointerId);
    if (pointers.size < 2) {
      pinchStartRef.current = null;
    }
    if (pointers.size === 1) {
      const [rem] = Array.from(pointers.values());
      panStartRef.current = {
        x: rem.x,
        y: rem.y,
        panX: panRef.current.x,
        panY: panRef.current.y,
      };
      setIsPanning(true);
    } else if (pointers.size === 0) {
      setIsPanning(false);
    }
  }, []);

  // Build standalone SVG string for SVG/PNG export (temporarily disables culling so export captures 100% of factory!)
  const buildExportSvgString = useCallback((): string | null => {
    if (!layout) return null;
    flushSync(() => setExportingFull(true));
    try {
      const svg = svgRef.current;
      if (!svg) return null;
      const clone = svg.cloneNode(true) as SVGSVGElement;
      const fullW = worldW + rulerPad * 2;
      const fullH = worldH + rulerPad * 2;
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      clone.setAttribute('width', String(fullW));
      clone.setAttribute('height', String(fullH));
      clone.setAttribute('viewBox', `${-rulerPad} ${-rulerPad} ${fullW} ${fullH}`);
      // Remove pan/zoom transform on root viewport group so export captures whole factory at 1:1
      const rootG = clone.querySelector('[data-blueprint-root="true"]');
      if (rootG) rootG.removeAttribute('transform');
      // Prepend solid background rect so exported SVG/PNG isn't transparent
      const bgRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      bgRect.setAttribute('x', String(-rulerPad));
      bgRect.setAttribute('y', String(-rulerPad));
      bgRect.setAttribute('width', String(fullW));
      bgRect.setAttribute('height', String(fullH));
      bgRect.setAttribute('fill', isDark ? '#0b1018' : '#f1f5f9');
      clone.insertBefore(bgRect, clone.firstChild);
      return new XMLSerializer().serializeToString(clone);
    } finally {
      flushSync(() => setExportingFull(false));
    }
  }, [layout, worldW, worldH, isDark]);

  const handleExportSvg = useCallback(() => {
    const str = buildExportSvgString();
    if (!str || !profile) return;
    const blob = new Blob([str], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `satisfactory_layout_${profile.id}_${Date.now()}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  }, [buildExportSvgString, profile]);

  const handleExportPng = useCallback(() => {
    const str = buildExportSvgString();
    if (!str || !profile) return;
    const fullW = worldW + rulerPad * 2;
    const fullH = worldH + rulerPad * 2;
    const scale = Math.min(2, Math.max(1, 3200 / Math.max(fullW, fullH)));
    const img = new Image();
    const svgBlob = new Blob([str], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(fullW * scale);
      canvas.height = Math.round(fullH * scale);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0);
        canvas.toBlob((pngBlob) => {
          if (!pngBlob) return;
          const pngUrl = URL.createObjectURL(pngBlob);
          const a = document.createElement('a');
          a.href = pngUrl;
          a.download = `satisfactory_layout_${profile.id}_${Date.now()}.png`;
          a.click();
          URL.revokeObjectURL(pngUrl);
        }, 'image/png');
      }
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      // Fallback to SVG download if external icons taint canvas
      handleExportSvg();
    };
    img.src = url;
  }, [buildExportSvgString, profile, worldW, worldH, handleExportSvg]);

  const selectedSet = useMemo(() => new Set(selectedNodeIds), [selectedNodeIds]);

  if (!profile || !layout) {
    return (
      <div
        className="flex-1 flex items-center justify-center text-sm"
        style={{ backgroundColor: 'var(--theme-bg)', color: 'var(--theme-text-muted)' }}
      >
        Loading Factory Layout…
      </div>
    );
  }

  const isEmpty = layout.machines.length === 0 && layout.logistics.length === 0;
  const gridStrokeMajor = isDark ? '#1e293b' : '#cbd5e1';
  const gridStrokeMinor = isDark ? '#131b27' : '#e2e8f0';
  const blueprintBg = isDark ? '#0b1018' : '#f1f5f9';
  const rulerText = isDark ? '#64748b' : '#475569';
  const machineFill = isDark ? '#161f2e' : '#ffffff';
  const machineHeaderFill = isDark ? '#1e293b' : '#f1f5f9';
  const machineStroke = isDark ? '#334155' : '#94a3b8';

  const warnings = layout.warnings.filter((w) => w.code !== 'EMPTY_GRAPH');

  return (
    <div
      ref={containerRef}
      className="flex-1 relative overflow-hidden select-none touch-none"
      style={{
        backgroundColor: blueprintBg,
        cursor: isPanning ? 'grabbing' : 'grab',
      }}
      onWheel={handleWheel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onPointerLeave={handlePointerUp}
    >
      {/* Top Floating Layout Control Bar */}
      <div
        data-layout-ui="true"
        className="absolute top-3 left-3 right-3 z-20 flex flex-wrap items-center justify-between gap-2 pointer-events-none"
      >
        {/* Left: Footprint & Belt/Pipe Cap Pill + Mode Toggles */}
        <div
          className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-xl border px-3 py-1.5 shadow-lg text-xs"
          style={{
            backgroundColor: 'var(--theme-surface)',
            borderColor: 'var(--theme-border)',
            color: 'var(--theme-text)',
          }}
        >
          <div className="flex items-center gap-1.5 font-semibold pr-2 border-r" style={{ borderColor: 'var(--theme-border)' }}>
            <Grid3x3 className="w-3.5 h-3.5" style={{ color: 'var(--theme-primary)' }} />
            <span>
              {layout.bom.foundationsX} × {layout.bom.foundationsY} Foundations
            </span>
            <span className="text-[11px] font-normal text-[var(--theme-text-muted)]">
              ({layout.widthM}m × {layout.heightM}m)
            </span>
          </div>

          {/* Inline Belt & Pipe Cap Pickers (live drives lane splitting!) */}
          <label className="flex items-center gap-1">
            <span className="text-[11px] text-[var(--theme-text-muted)]">Max Belt:</span>
            <select
              value={selectedBeltTierId}
              onChange={(e) => setSelectedBeltTierId(e.target.value)}
              className="rounded border px-1.5 py-0.5 text-[11px] font-semibold outline-none"
              style={{
                backgroundColor: 'var(--theme-surface-alt)',
                borderColor: 'var(--theme-border)',
                color: 'var(--theme-text)',
              }}
            >
              {profile.logistics.belts.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.ratePerMin}/m)
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center gap-1">
            <span className="text-[11px] text-[var(--theme-text-muted)]">Pipe:</span>
            <select
              value={selectedPipeTierId}
              onChange={(e) => setSelectedPipeTierId(e.target.value)}
              className="rounded border px-1.5 py-0.5 text-[11px] font-semibold outline-none"
              style={{
                backgroundColor: 'var(--theme-surface-alt)',
                borderColor: 'var(--theme-border)',
                color: 'var(--theme-text)',
              }}
            >
              {profile.logistics.pipes.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.ratePerMin})
                </option>
              ))}
            </select>
          </label>

          {/* Distribution Mode: Manifold | Load-Balanced (desktop inline, inside Options menu on tablet/mobile) */}
          <div
            className="hidden lg:flex items-center rounded-md border p-0.5 text-[11px]"
            style={{ backgroundColor: 'var(--theme-bg)', borderColor: 'var(--theme-border)' }}
            title="Switch between Manifold lines and 1→2 / 1→3 Load-Balanced splitter trees (≤6 machines)"
          >
            <button
              type="button"
              onClick={() => updateLayoutOptions({ distributionMode: 'manifold' })}
              className={`px-2 py-0.5 rounded font-medium cursor-pointer transition ${
                layoutOptions.distributionMode === 'manifold'
                  ? 'text-white'
                  : 'text-[var(--theme-text-muted)] hover:opacity-80'
              }`}
              style={
                layoutOptions.distributionMode === 'manifold'
                  ? { backgroundColor: 'var(--theme-primary)' }
                  : undefined
              }
            >
              Manifold
            </button>
            <button
              type="button"
              onClick={() => updateLayoutOptions({ distributionMode: 'load_balanced' })}
              className={`px-2 py-0.5 rounded font-medium cursor-pointer transition ${
                layoutOptions.distributionMode === 'load_balanced'
                  ? 'text-white'
                  : 'text-[var(--theme-text-muted)] hover:opacity-80'
              }`}
              style={
                layoutOptions.distributionMode === 'load_balanced'
                  ? { backgroundColor: 'var(--theme-primary)' }
                  : undefined
              }
            >
              Balanced
            </button>
          </div>

          {/* Clock Mode: Underclock Last | Balanced Even */}
          <div
            className="hidden lg:flex items-center rounded-md border p-0.5 text-[11px]"
            style={{ backgroundColor: 'var(--theme-bg)', borderColor: 'var(--theme-border)' }}
            title="How fractional machine counts are distributed across physical buildings"
          >
            <button
              type="button"
              onClick={() => updateLayoutOptions({ clockMode: 'underclock_last' })}
              className={`px-2 py-0.5 rounded font-medium cursor-pointer transition ${
                layoutOptions.clockMode === 'underclock_last'
                  ? 'text-white'
                  : 'text-[var(--theme-text-muted)] hover:opacity-80'
              }`}
              style={
                layoutOptions.clockMode === 'underclock_last'
                  ? { backgroundColor: 'var(--theme-primary)' }
                  : undefined
              }
            >
              Underclock Last
            </button>
            <button
              type="button"
              onClick={() => updateLayoutOptions({ clockMode: 'balanced_even' })}
              className={`px-2 py-0.5 rounded font-medium cursor-pointer transition ${
                layoutOptions.clockMode === 'balanced_even'
                  ? 'text-white'
                  : 'text-[var(--theme-text-muted)] hover:opacity-80'
              }`}
              style={
                layoutOptions.clockMode === 'balanced_even'
                  ? { backgroundColor: 'var(--theme-primary)' }
                  : undefined
              }
            >
              Even Clocks
            </button>
          </div>

          {/* Belt Tier Strategy */}
          <div
            className="hidden xl:flex items-center rounded-md border p-0.5 text-[11px]"
            style={{ backgroundColor: 'var(--theme-bg)', borderColor: 'var(--theme-border)' }}
            title="Step down belt tiers on low-flow segments or use the highest selected tier everywhere"
          >
            <button
              type="button"
              onClick={() => updateLayoutOptions({ beltTierStrategy: 'optimize_per_segment' })}
              className={`px-2 py-0.5 rounded font-medium cursor-pointer transition ${
                layoutOptions.beltTierStrategy === 'optimize_per_segment'
                  ? 'text-white'
                  : 'text-[var(--theme-text-muted)] hover:opacity-80'
              }`}
              style={
                layoutOptions.beltTierStrategy === 'optimize_per_segment'
                  ? { backgroundColor: 'var(--theme-primary)' }
                  : undefined
              }
            >
              Opt. Belts
            </button>
            <button
              type="button"
              onClick={() => updateLayoutOptions({ beltTierStrategy: 'uniform_max' })}
              className={`px-2 py-0.5 rounded font-medium cursor-pointer transition ${
                layoutOptions.beltTierStrategy === 'uniform_max'
                  ? 'text-white'
                  : 'text-[var(--theme-text-muted)] hover:opacity-80'
              }`}
              style={
                layoutOptions.beltTierStrategy === 'uniform_max'
                  ? { backgroundColor: 'var(--theme-primary)' }
                  : undefined
              }
            >
              All Max
            </button>
          </div>

          {/* Coloring: By Item | By Belt Tier */}
          <div
            className="hidden 2xl:flex items-center rounded-md border p-0.5 text-[11px]"
            style={{ backgroundColor: 'var(--theme-bg)', borderColor: 'var(--theme-border)' }}
            title="Color belts/pipes by carried item or by Mk. belt/pipe tier"
          >
            <button
              type="button"
              onClick={() => updateLayoutOptions({ colorMode: 'by_item' })}
              className={`px-2 py-0.5 rounded font-medium cursor-pointer transition ${
                layoutOptions.colorMode === 'by_item'
                  ? 'text-white'
                  : 'text-[var(--theme-text-muted)] hover:opacity-80'
              }`}
              style={
                layoutOptions.colorMode === 'by_item'
                  ? { backgroundColor: 'var(--theme-primary)' }
                  : undefined
              }
            >
              By Item
            </button>
            <button
              type="button"
              onClick={() => updateLayoutOptions({ colorMode: 'by_tier' })}
              className={`px-2 py-0.5 rounded font-medium cursor-pointer transition ${
                layoutOptions.colorMode === 'by_tier'
                  ? 'text-white'
                  : 'text-[var(--theme-text-muted)] hover:opacity-80'
              }`}
              style={
                layoutOptions.colorMode === 'by_tier'
                  ? { backgroundColor: 'var(--theme-primary)' }
                  : undefined
              }
            >
              By Tier
            </button>
          </div>
        </div>

        {/* Right: Layers Dropdown, Export SVG/PNG, Zoom Controls */}
        <div
          className="pointer-events-auto flex items-center gap-1.5 rounded-xl border px-2 py-1.5 shadow-lg text-xs"
          style={{
            backgroundColor: 'var(--theme-surface)',
            borderColor: 'var(--theme-border)',
            color: 'var(--theme-text)',
          }}
        >
          <div className="relative">
            <button
              type="button"
              onClick={() => setLayersMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1 px-2 py-1.5 lg:py-1 rounded-md border text-[11px] font-medium cursor-pointer hover:opacity-85"
              style={{
                backgroundColor: 'var(--theme-surface-alt)',
                borderColor: 'var(--theme-border)',
              }}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Options</span>
            </button>
            {layersMenuOpen && (
              <div
                className="absolute right-0 mt-1.5 w-60 max-w-[85vw] max-h-[70dvh] overflow-y-auto rounded-lg border p-2.5 shadow-xl z-30 space-y-2 text-xs"
                style={{
                  backgroundColor: 'var(--theme-surface)',
                  borderColor: 'var(--theme-border)',
                }}
              >
                {/* Distribution & Clock modes for tablet/mobile (< lg) */}
                <div className="lg:hidden space-y-1.5 pb-2 border-b" style={{ borderColor: 'var(--theme-border)' }}>
                  <div className="text-[10px] uppercase tracking-wider text-[var(--theme-text-muted)]">
                    Distribution
                  </div>
                  <div className="flex gap-1">
                    {(['manifold', 'load_balanced'] as const).map((dm) => (
                      <button
                        key={dm}
                        type="button"
                        onClick={() => updateLayoutOptions({ distributionMode: dm })}
                        className={`flex-1 py-1.5 rounded text-[11px] font-semibold cursor-pointer ${
                          layoutOptions.distributionMode === dm
                            ? 'text-white'
                            : 'bg-[var(--theme-surface-alt)] text-[var(--theme-text-muted)]'
                        }`}
                        style={
                          layoutOptions.distributionMode === dm
                            ? { backgroundColor: 'var(--theme-primary)' }
                            : undefined
                        }
                      >
                        {dm === 'manifold' ? 'Manifold' : 'Balanced'}
                      </button>
                    ))}
                  </div>
                  <div className="text-[10px] uppercase tracking-wider text-[var(--theme-text-muted)] pt-1">
                    Fractional Clocks
                  </div>
                  <div className="flex gap-1">
                    {(['underclock_last', 'balanced_even'] as const).map((cm) => (
                      <button
                        key={cm}
                        type="button"
                        onClick={() => updateLayoutOptions({ clockMode: cm })}
                        className={`flex-1 py-1.5 rounded text-[11px] font-semibold cursor-pointer ${
                          layoutOptions.clockMode === cm
                            ? 'text-white'
                            : 'bg-[var(--theme-surface-alt)] text-[var(--theme-text-muted)]'
                        }`}
                        style={
                          layoutOptions.clockMode === cm
                            ? { backgroundColor: 'var(--theme-primary)' }
                            : undefined
                        }
                      >
                        {cm === 'underclock_last' ? 'Underclock Last' : 'Even Clocks'}
                      </button>
                    ))}
                  </div>
                  <div className="text-[10px] uppercase tracking-wider text-[var(--theme-text-muted)] pt-1">
                    Belt Tiering
                  </div>
                  <div className="flex gap-1">
                    {(['optimize_per_segment', 'uniform_max'] as const).map((bs) => (
                      <button
                        key={bs}
                        type="button"
                        onClick={() => updateLayoutOptions({ beltTierStrategy: bs })}
                        className={`flex-1 py-1.5 rounded text-[11px] font-semibold cursor-pointer ${
                          layoutOptions.beltTierStrategy === bs
                            ? 'text-white'
                            : 'bg-[var(--theme-surface-alt)] text-[var(--theme-text-muted)]'
                        }`}
                        style={
                          layoutOptions.beltTierStrategy === bs
                            ? { backgroundColor: 'var(--theme-primary)' }
                            : undefined
                        }
                      >
                        {bs === 'optimize_per_segment' ? 'Opt. Belts' : 'All Max'}
                      </button>
                    ))}
                  </div>
                </div>
                <label className="flex items-center justify-between cursor-pointer">
                  <span>Foundation Grid</span>
                  <input
                    type="checkbox"
                    checked={layoutOptions.showFoundations}
                    onChange={(e) => updateLayoutOptions({ showFoundations: e.target.checked })}
                  />
                </label>
                <label className="flex items-center justify-between cursor-pointer">
                  <span>Belts &amp; Pipes</span>
                  <input
                    type="checkbox"
                    checked={layoutOptions.showConduits}
                    onChange={(e) => updateLayoutOptions({ showConduits: e.target.checked })}
                  />
                </label>
                <label className="flex items-center justify-between cursor-pointer">
                  <span>Splitters &amp; Mergers</span>
                  <input
                    type="checkbox"
                    checked={layoutOptions.showLogistics}
                    onChange={(e) => updateLayoutOptions({ showLogistics: e.target.checked })}
                  />
                </label>
                <label className="flex items-center justify-between cursor-pointer">
                  <span>Rate &amp; Tier Labels</span>
                  <input
                    type="checkbox"
                    checked={layoutOptions.showLabels}
                    onChange={(e) => updateLayoutOptions({ showLabels: e.target.checked })}
                  />
                </label>
                <label
                  className="flex items-center justify-between cursor-pointer pt-1 border-t"
                  style={{ borderColor: 'var(--theme-border)' }}
                  title="Summarize giant machine banks (> 4 lanes or > 64 units) into representative lanes so megabases render smoothly on tablets & PCs"
                >
                  <span>Mega-Factory Compact</span>
                  <input
                    type="checkbox"
                    checked={layoutOptions.megaFactoryCompact}
                    onChange={(e) =>
                      updateLayoutOptions({ megaFactoryCompact: e.target.checked })
                    }
                  />
                </label>
                <div className="pt-1.5 border-t space-y-1.5" style={{ borderColor: 'var(--theme-border)' }}>
                  <div className="text-[10px] uppercase tracking-wider text-[var(--theme-text-muted)]">
                    Color Mode
                  </div>
                  <div className="flex gap-1">
                    {(['by_item', 'by_tier'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => updateLayoutOptions({ colorMode: m })}
                        className={`flex-1 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                          layoutOptions.colorMode === m
                            ? 'text-white'
                            : 'bg-[var(--theme-surface-alt)] text-[var(--theme-text-muted)]'
                        }`}
                        style={
                          layoutOptions.colorMode === m
                            ? { backgroundColor: 'var(--theme-primary)' }
                            : undefined
                        }
                      >
                        {m === 'by_item' ? 'By Item' : 'By Tier'}
                      </button>
                    ))}
                  </div>
                  <div className="text-[10px] uppercase tracking-wider text-[var(--theme-text-muted)] pt-1">
                    Scope
                  </div>
                  <div className="flex gap-1">
                    {(['flattened', 'active'] as const).map((sc) => (
                      <button
                        key={sc}
                        type="button"
                        onClick={() => updateLayoutOptions({ scopeMode: sc })}
                        className={`flex-1 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                          layoutOptions.scopeMode === sc
                            ? 'text-white'
                            : 'bg-[var(--theme-surface-alt)] text-[var(--theme-text-muted)]'
                        }`}
                        style={
                          layoutOptions.scopeMode === sc
                            ? { backgroundColor: 'var(--theme-primary)' }
                            : undefined
                        }
                      >
                        {sc === 'flattened' ? 'Full Factory' : 'Active View'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleExportSvg}
            disabled={isEmpty}
            className="inline-flex items-center gap-1 px-2 py-1.5 lg:py-1 rounded-md border text-[11px] font-medium cursor-pointer hover:opacity-85 disabled:opacity-40"
            style={{
              backgroundColor: 'var(--theme-surface-alt)',
              borderColor: 'var(--theme-border)',
            }}
            title="Export Blueprint as crisp SVG vector file"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">SVG</span>
          </button>

          <button
            type="button"
            onClick={handleExportPng}
            disabled={isEmpty}
            className="inline-flex items-center gap-1 px-2 py-1.5 lg:py-1 rounded-md border text-[11px] font-medium cursor-pointer hover:opacity-85 disabled:opacity-40"
            style={{
              backgroundColor: 'var(--theme-surface-alt)',
              borderColor: 'var(--theme-border)',
            }}
            title="Export Blueprint as high-resolution PNG image"
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">PNG</span>
          </button>

          <div className="h-4 w-px mx-0.5 hidden sm:block" style={{ backgroundColor: 'var(--theme-border)' }} />

          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.15, z / 1.25))}
            className="p-1.5 lg:p-1 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
            title="Zoom Out"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <span className="hidden sm:inline text-[11px] font-mono w-10 text-center text-[var(--theme-text-muted)]">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(4.5, z * 1.25))}
            className="p-1.5 lg:p-1 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
            title="Zoom In"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={fitToView}
            className="p-1.5 lg:p-1 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
            title="Fit Entire Factory to Screen"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Empty Factory Callout */}
      {isEmpty ? (
        <div
          data-layout-ui="true"
          className="absolute inset-0 flex items-center justify-center p-6"
        >
          <div
            className="max-w-md rounded-2xl border p-6 text-center shadow-xl space-y-4"
            style={{
              backgroundColor: 'var(--theme-surface)',
              borderColor: 'var(--theme-border)',
              color: 'var(--theme-text)',
            }}
          >
            <div
              className="w-12 h-12 rounded-xl mx-auto flex items-center justify-center text-white shadow"
              style={{ backgroundColor: 'var(--theme-primary)' }}
            >
              <Grid3x3 className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-base font-bold">No Buildings to Lay Out Yet</h2>
              <p className="text-xs mt-1 text-[var(--theme-text-muted)]">
                Add machines in Flow Graph or generate a complete production chain with Auto-Expand,
                and Factory Layout will compile it onto an 8m × 8m foundation floorplan with
                splitters, mergers, and belt-tiered manifolds automatically.
              </p>
            </div>
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setWizardOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold text-white cursor-pointer shadow hover:opacity-90"
                style={{ backgroundColor: 'var(--theme-primary)' }}
              >
                <Sparkles className="w-3.5 h-3.5" />
                Auto-Expand Chain
              </button>
              <button
                type="button"
                onClick={() => setActiveView('flow')}
                className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold cursor-pointer hover:opacity-85"
                style={{
                  backgroundColor: 'var(--theme-surface-alt)',
                  borderColor: 'var(--theme-border)',
                }}
              >
                <Workflow className="w-3.5 h-3.5" />
                Back to Flow Graph
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* Interactive Vector SVG Blueprint Canvas */
        <svg
          ref={svgRef}
          className="w-full h-full block"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              selectNodes([]);
            }
          }}
        >
          <defs>
            <pattern
              id="sf-foundation-8m"
              width={layout.foundationSizeM * PX_PER_M}
              height={layout.foundationSizeM * PX_PER_M}
              patternUnits="userSpaceOnUse"
            >
              <path
                d={`M ${layout.foundationSizeM * PX_PER_M} 0 L 0 0 0 ${layout.foundationSizeM * PX_PER_M}`}
                fill="none"
                stroke={gridStrokeMajor}
                strokeWidth={1.2}
              />
            </pattern>
            <pattern
              id="sf-subgrid-2m"
              width={2 * PX_PER_M}
              height={2 * PX_PER_M}
              patternUnits="userSpaceOnUse"
            >
              <path
                d={`M ${2 * PX_PER_M} 0 L 0 0 0 ${2 * PX_PER_M}`}
                fill="none"
                stroke={gridStrokeMinor}
                strokeWidth={0.6}
              />
            </pattern>
          </defs>
          <g
            data-blueprint-root="true"
            transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}
          >
            {/* Foundation Floorplate & 8m × 8m Pattern Grid + Culled A1/B2 Coordinate Rulers */}
            {layoutOptions.showFoundations && (() => {
              const fM = layout.foundationSizeM;
              const startCol = exportingFull
                ? 0
                : Math.max(0, Math.floor(visBounds.x1 / fM));
              const endCol = exportingFull
                ? layout.bom.foundationsX - 1
                : Math.min(layout.bom.foundationsX - 1, Math.ceil(visBounds.x2 / fM));
              const startRow = exportingFull
                ? 0
                : Math.max(0, Math.floor(visBounds.y1 / fM));
              const endRow = exportingFull
                ? layout.bom.foundationsY - 1
                : Math.min(layout.bom.foundationsY - 1, Math.ceil(visBounds.y2 / fM));
              const rulerStep = exportingFull ? 1 : zoom >= 0.45 ? 1 : zoom >= 0.25 ? 2 : 5;
              const colIndices: number[] = [];
              for (let c = Math.floor(startCol / rulerStep) * rulerStep; c <= endCol; c += rulerStep) {
                if (c >= 0 && c < layout.bom.foundationsX) colIndices.push(c);
              }
              const rowIndices: number[] = [];
              for (let r = Math.floor(startRow / rulerStep) * rulerStep; r <= endRow; r += rulerStep) {
                if (r >= 0 && r < layout.bom.foundationsY) rowIndices.push(r);
              }

              return (
                <g>
                  <rect
                    x={0}
                    y={0}
                    width={worldW}
                    height={worldH}
                    fill={isDark ? '#0f1724' : '#ffffff'}
                  />
                  {!exportingFull && zoom >= 0.7 && (
                    <rect x={0} y={0} width={worldW} height={worldH} fill="url(#sf-subgrid-2m)" />
                  )}
                  <rect
                    x={0}
                    y={0}
                    width={worldW}
                    height={worldH}
                    fill="url(#sf-foundation-8m)"
                    stroke={gridStrokeMajor}
                    strokeWidth={2}
                  />

                  {colIndices.map((i) => (
                    <text
                      key={`rc_${i}`}
                      x={(i + 0.5) * fM * PX_PER_M}
                      y={-8}
                      textAnchor="middle"
                      fontSize={11}
                      fontWeight={600}
                      fontFamily="ui-monospace, SFMono-Regular, monospace"
                      fill={rulerText}
                    >
                      {columnLabel(i)}
                    </text>
                  ))}

                  {rowIndices.map((j) => (
                    <text
                      key={`rr_${j}`}
                      x={-10}
                      y={(j + 0.5) * fM * PX_PER_M + 4}
                      textAnchor="end"
                      fontSize={11}
                      fontWeight={600}
                      fontFamily="ui-monospace, SFMono-Regular, monospace"
                      fill={rulerText}
                    >
                      {j + 1}
                    </text>
                  ))}
                </g>
              );
            })()}

            {/* Mega-Factory Bank Repeat Banners */}
            {visibleBanners.length > 0 && (
              <g>
                {visibleBanners.map((b) => {
                  const bx = b.x * PX_PER_M;
                  const by = b.y * PX_PER_M;
                  const bw = b.widthM * PX_PER_M;
                  const bh = b.heightM * PX_PER_M;
                  return (
                    <g
                      key={b.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        selectNodes([b.sourceNodeId]);
                      }}
                      style={{ cursor: 'pointer' }}
                    >
                      <rect
                        x={bx}
                        y={by}
                        width={bw}
                        height={bh}
                        rx={8}
                        fill={isDark ? '#1e1b4b' : '#eef2ff'}
                        stroke="#6366f1"
                        strokeWidth={1.8}
                        strokeDasharray="6 3"
                      />
                      <text
                        x={bx + 12}
                        y={by + bh * 0.44}
                        fontSize={12}
                        fontWeight={800}
                        fill={isDark ? '#c7d2fe' : '#312e81'}
                      >
                        ×{b.repeatCount.toLocaleString()} Parallel Lanes ·{' '}
                        {b.totalUnits.toLocaleString()} {b.machineName}s
                      </text>
                      <text
                        x={bx + 12}
                        y={by + bh * 0.78}
                        fontSize={10}
                        fontWeight={600}
                        fill={isDark ? '#a5b4fc' : '#4338ca'}
                      >
                        {b.recipeName} ({b.unitsPerLane}/lane — repeat this lane blueprint ×
                        {b.repeatCount.toLocaleString()})
                      </text>
                    </g>
                  );
                })}
              </g>
            )}

            {/* Routed Conveyor Belts & Pipelines (Viewport-Culled + Zoom LOD) */}
            {layoutOptions.showConduits && (
              <g>
                {visibleConduits.map((c) => {
                  const stroke = getConduitStroke(c, layoutOptions.colorMode);
                  const isFluid = c.form !== 'solid';
                  const ptsAttr = c.points
                    .map((p) => `${p.x * PX_PER_M},${p.y * PX_PER_M}`)
                    .join(' ');
                  const isHovered = hoverTarget?.kind === 'conduit' && hoverTarget.data.id === c.id;

                  // Find longest segment for directional arrow & label placement (only when zoomed in)
                  let bestSegLen = 0;
                  let midX = 0;
                  let midY = 0;
                  let angleDeg = 0;
                  if (showDetail) {
                    let bestSegIdx = 0;
                    for (let i = 0; i < c.points.length - 1; i++) {
                      const segLen = Math.hypot(
                        c.points[i + 1].x - c.points[i].x,
                        c.points[i + 1].y - c.points[i].y
                      );
                      if (segLen > bestSegLen) {
                        bestSegLen = segLen;
                        bestSegIdx = i;
                      }
                    }
                    const pA = c.points[bestSegIdx];
                    const pB = c.points[bestSegIdx + 1] ?? pA;
                    midX = ((pA.x + pB.x) / 2) * PX_PER_M;
                    midY = ((pA.y + pB.y) / 2) * PX_PER_M;
                    angleDeg = (Math.atan2(pB.y - pA.y, pB.x - pA.x) * 180) / Math.PI;
                  }

                  return (
                    <g
                      key={c.id}
                      onMouseEnter={() => setHoverTarget({ kind: 'conduit', data: c })}
                      onMouseLeave={() => setHoverTarget(null)}
                      style={{ cursor: 'pointer' }}
                    >
                      {/* Wide invisible hit target */}
                      {showDetail && (
                        <polyline
                          points={ptsAttr}
                          fill="none"
                          stroke="transparent"
                          strokeWidth={14}
                        />
                      )}

                      {/* Loopback / Pipe outer casing */}
                      {c.isLoopback && (
                        <polyline
                          points={ptsAttr}
                          fill="none"
                          stroke="#a855f7"
                          strokeOpacity={0.35}
                          strokeWidth={11}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      )}
                      {isFluid && showDetail && (
                        <polyline
                          points={ptsAttr}
                          fill="none"
                          stroke={isDark ? '#0f172a' : '#e2e8f0'}
                          strokeWidth={isHovered ? 10 : 8}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      )}

                      {/* Primary belt / pipe line */}
                      <polyline
                        points={ptsAttr}
                        fill="none"
                        stroke={stroke}
                        strokeWidth={isHovered ? 6 : isFluid ? 4.5 : 4}
                        strokeDasharray={
                          c.exceedsMaxTier
                            ? '6 4'
                            : c.isLoopback
                              ? '10 5'
                              : isFluid
                                ? '8 3'
                                : undefined
                        }
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />

                      {/* Flow direction chevron */}
                      {showDetail && bestSegLen >= 3.2 && (
                        <g transform={`translate(${midX}, ${midY}) rotate(${angleDeg})`}>
                          <polygon
                            points="-5,-4 5,0 -5,4 -2.5,0"
                            fill={stroke}
                            stroke={isDark ? '#0b1018' : '#ffffff'}
                            strokeWidth={0.8}
                          />
                        </g>
                      )}

                      {/* Optional trunk rate + tier pill on longer segments */}
                      {showDetail && layoutOptions.showLabels && bestSegLen >= 10 && c.ratePerMin > 0.01 && (
                        <g transform={`translate(${midX}, ${midY - 9})`}>
                          <rect
                            x={-36}
                            y={-8}
                            width={72}
                            height={15}
                            rx={4}
                            fill={isDark ? '#0f172a' : '#ffffff'}
                            fillOpacity={0.9}
                            stroke={stroke}
                            strokeWidth={1}
                          />
                          <text
                            x={0}
                            y={3}
                            textAnchor="middle"
                            fontSize={8.5}
                            fontWeight={700}
                            fontFamily="ui-monospace, SFMono-Regular, monospace"
                            fill={isDark ? '#f1f5f9' : '#0f172a'}
                          >
                            {snapRational(c.ratePerMin).formatted}
                            {isFluid ? 'm³' : '/m'}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}
              </g>
            )}

            {/* Physical Machine Footprints (Viewport-Culled + Zoom LOD) */}
            <g>
              {visibleMachines.map((m) => {
                const x = m.x * PX_PER_M;
                const y = m.y * PX_PER_M;
                const w = m.widthM * PX_PER_M;
                const h = m.heightM * PX_PER_M;
                const isSelected = selectedSet.has(m.sourceNodeId);
                const isHovered =
                  hoverTarget?.kind === 'machine' && hoverTarget.data.id === m.id;
                const statusColor =
                  m.status === 'deadlocked' || m.status === 'backed_up'
                    ? '#ef4444'
                    : m.status === 'starved'
                      ? '#f59e0b'
                      : m.status === 'idle'
                        ? '#64748b'
                        : 'var(--theme-primary)';

                const clockPct = Math.round(m.clockSpeed * 1000) / 10;
                const isUnder = m.clockSpeed < 0.999;
                const isOver = m.clockSpeed > 1.001;
                const clockColor = isOver
                  ? '#10b981'
                  : isUnder
                    ? '#f59e0b'
                    : isDark
                      ? '#94a3b8'
                      : '#475569';

                return (
                  <g
                    key={m.id}
                    onMouseEnter={() => setHoverTarget({ kind: 'machine', data: m })}
                    onMouseLeave={() => setHoverTarget(null)}
                    onClick={(e) => {
                      e.stopPropagation();
                      selectNodes([m.sourceNodeId]);
                    }}
                    style={{ cursor: 'pointer' }}
                  >
                    {/* Main machine chassis */}
                    <rect
                      x={x}
                      y={y}
                      width={w}
                      height={h}
                      rx={6}
                      fill={machineFill}
                      stroke={isSelected ? '#38bdf8' : isHovered ? statusColor : machineStroke}
                      strokeWidth={isSelected ? 3 : isHovered ? 2.4 : 1.5}
                    />
                    {/* Top status accent strip */}
                    {showDetail && (
                      <rect
                        x={x + 1}
                        y={y + 1}
                        width={w - 2}
                        height={Math.min(18, h * 0.28)}
                        rx={5}
                        fill={machineHeaderFill}
                      />
                    )}
                    <line
                      x1={x + 3}
                      y1={y + 1.5}
                      x2={x + w - 3}
                      y2={y + 1.5}
                      stroke={statusColor}
                      strokeWidth={2.5}
                      strokeLinecap="round"
                    />

                    {/* Machine Icon */}
                    {showDetail && m.icon && h >= 44 && w >= 60 && (
                      <image
                        href={m.icon}
                        x={x + 6}
                        y={y + Math.min(20, h * 0.3) + 2}
                        width={Math.min(34, h * 0.45)}
                        height={Math.min(34, h * 0.45)}
                        preserveAspectRatio="xMidYMid meet"
                      />
                    )}

                    {/* Labels */}
                    {showDetail && layoutOptions.showLabels && (
                      <>
                        <text
                          x={x + 6}
                          y={y + 13}
                          fontSize={9.5}
                          fontWeight={700}
                          fill={isDark ? '#e2e8f0' : '#0f172a'}
                        >
                          {m.machineName.length > 16
                            ? `${m.machineName.slice(0, 15)}…`
                            : m.machineName}{' '}
                          #{m.instanceIndex}
                        </text>

                        {m.laneCount > 1 && (
                          <text
                            x={x + w - 6}
                            y={y + 13}
                            textAnchor="end"
                            fontSize={8.5}
                            fontWeight={700}
                            fill="#38bdf8"
                          >
                            {m.representedLanes && m.representedLanes > 1
                              ? `×${m.representedLanes} Lanes`
                              : `L${m.laneIndex + 1}/${m.laneCount}`}
                          </text>
                        )}

                        {h >= 48 && (
                          <text
                            x={x + (m.icon && w >= 60 ? Math.min(44, h * 0.45 + 12) : 6)}
                            y={y + Math.min(20, h * 0.3) + 15}
                            fontSize={9}
                            fontWeight={600}
                            fill={isDark ? '#cbd5e1' : '#334155'}
                          >
                            {m.recipeName.length > 16
                              ? `${m.recipeName.slice(0, 15)}…`
                              : m.recipeName}
                          </text>
                        )}

                        {/* Clock speed & Somersloop badge */}
                        <text
                          x={x + (m.icon && h >= 44 && w >= 60 ? Math.min(44, h * 0.45 + 12) : 6)}
                          y={y + h - 7}
                          fontSize={9.5}
                          fontWeight={700}
                          fontFamily="ui-monospace, SFMono-Regular, monospace"
                          fill={clockColor}
                        >
                          {clockPct}%{m.somersloops > 0 ? ` · 🟣×${m.somersloops}` : ''}
                        </text>
                      </>
                    )}

                    {/* Physical Input & Output Port Sockets */}
                    {showPortSockets &&
                      m.ports.map((p) => {
                        const px = p.x * PX_PER_M;
                        const py = p.y * PX_PER_M;
                        const isFluid = p.form !== 'solid';
                        return isFluid ? (
                          <circle
                            key={p.id}
                            cx={px}
                            cy={py}
                            r={4.2}
                            fill="#06b6d4"
                            stroke={isDark ? '#0f172a' : '#ffffff'}
                            strokeWidth={1.5}
                          />
                        ) : (
                          <rect
                            key={p.id}
                            x={px - 3.5}
                            y={py - 3.5}
                            width={7}
                            height={7}
                            rx={1.5}
                            fill={p.direction === 'in' ? '#f59e0b' : '#22c55e'}
                            stroke={isDark ? '#0f172a' : '#ffffff'}
                            strokeWidth={1.2}
                          />
                        );
                      })}
                  </g>
                );
              })}
            </g>

            {/* Logistics Blocks (Viewport-Culled) */}
            {layoutOptions.showLogistics && (
              <g>
                {visibleLogistics.map((l) => {
                  const x = l.x * PX_PER_M;
                  const y = l.y * PX_PER_M;
                  const w = l.widthM * PX_PER_M;
                  const h = l.heightM * PX_PER_M;
                  const vis = logisticsVisual(l.kind);
                  const isSelected = Boolean(l.sourceNodeId && selectedSet.has(l.sourceNodeId));
                  const isHovered =
                    hoverTarget?.kind === 'logistics' && hoverTarget.data.id === l.id;
                  const isPipeJunction = l.kind === 'pipe_junction';

                  return (
                    <g
                      key={l.id}
                      onMouseEnter={() => setHoverTarget({ kind: 'logistics', data: l })}
                      onMouseLeave={() => setHoverTarget(null)}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (l.sourceNodeId) selectNodes([l.sourceNodeId]);
                      }}
                      style={{ cursor: l.sourceNodeId ? 'pointer' : 'default' }}
                    >
                      {isPipeJunction ? (
                        <>
                          <circle
                            cx={x + w / 2}
                            cy={y + h / 2}
                            r={w / 2}
                            fill={isDark ? vis.fillDark : vis.fillLight}
                            stroke={isSelected ? '#38bdf8' : vis.stroke}
                            strokeWidth={isSelected || isHovered ? 2.5 : 1.8}
                          />
                          <line
                            x1={x + 4}
                            y1={y + h / 2}
                            x2={x + w - 4}
                            y2={y + h / 2}
                            stroke={vis.stroke}
                            strokeWidth={2}
                          />
                          <line
                            x1={x + w / 2}
                            y1={y + 4}
                            x2={x + w / 2}
                            y2={y + h - 4}
                            stroke={vis.stroke}
                            strokeWidth={2}
                          />
                        </>
                      ) : (
                        <>
                          <rect
                            x={x}
                            y={y}
                            width={w}
                            height={h}
                            rx={5}
                            fill={isDark ? vis.fillDark : vis.fillLight}
                            stroke={isSelected ? '#38bdf8' : vis.stroke}
                            strokeWidth={isSelected ? 2.8 : isHovered ? 2.4 : 1.6}
                          />
                          {l.icon && w >= 60 && h >= 50 ? (
                            <>
                              <image
                                href={l.icon}
                                x={x + 6}
                                y={y + 6}
                                width={Math.min(32, h - 14)}
                                height={Math.min(32, h - 14)}
                                preserveAspectRatio="xMidYMid meet"
                              />
                              {layoutOptions.showLabels && (
                                <>
                                  <text
                                    x={x + Math.min(42, h - 8)}
                                    y={y + 19}
                                    fontSize={9.5}
                                    fontWeight={700}
                                    fill={isDark ? '#f8fafc' : '#0f172a'}
                                  >
                                    {l.label.length > 14 ? `${l.label.slice(0, 13)}…` : l.label}
                                  </text>
                                  <text
                                    x={x + Math.min(42, h - 8)}
                                    y={y + 33}
                                    fontSize={9}
                                    fontWeight={700}
                                    fontFamily="ui-monospace, SFMono-Regular, monospace"
                                    fill={isDark ? vis.text : vis.stroke}
                                  >
                                    {snapRational(l.throughputPerMin).formatted}/m
                                  </text>
                                </>
                              )}
                            </>
                          ) : (
                            <text
                              x={x + w / 2}
                              y={y + h / 2 + 4}
                              textAnchor="middle"
                              fontSize={w >= 44 ? 13 : 10}
                              fontWeight={800}
                              fontFamily="ui-monospace, SFMono-Regular, monospace"
                              fill={isDark ? vis.text : vis.stroke}
                            >
                              {vis.short}
                            </text>
                          )}
                          {l.badge && layoutOptions.showLabels && (
                            <text
                              x={x + w / 2}
                              y={y + h - 4}
                              textAnchor="middle"
                              fontSize={7.5}
                              fontWeight={700}
                              fill={isDark ? '#e2e8f0' : '#0f172a'}
                            >
                              {l.badge}
                            </text>
                          )}
                        </>
                      )}
                    </g>
                  );
                })}
              </g>
            )}
          </g>
        </svg>
      )}

      {/* Collapsible Physical BOM & Warnings Overlay Card (bottom-left on tablet/mobile so it never overlaps top bar; top-right on xl+) */}
      {!isEmpty && (
        <div
          data-layout-ui="true"
          className="absolute bottom-3 left-3 xl:bottom-auto xl:left-auto xl:top-16 xl:right-3 z-20 w-64 max-w-[calc(100vw-1.5rem)] rounded-xl border shadow-xl overflow-hidden text-xs"
          style={{
            backgroundColor: 'var(--theme-surface)',
            borderColor: 'var(--theme-border)',
            color: 'var(--theme-text)',
          }}
        >
          <button
            type="button"
            onClick={() => setBomOpen((v) => !v)}
            className="w-full flex items-center justify-between px-3 py-2 font-bold border-b cursor-pointer"
            style={{
              backgroundColor: 'var(--theme-surface-alt)',
              borderColor: 'var(--theme-border)',
            }}
          >
            <span className="flex items-center gap-1.5">
              <Boxes className="w-3.5 h-3.5" style={{ color: 'var(--theme-primary)' }} />
              Physical Build Plan
            </span>
            <span className="flex items-center gap-1.5">
              {warnings.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-400 text-[10px] font-bold">
                  {warnings.length}
                </span>
              )}
              {bomOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </span>
          </button>

          {bomOpen && (
            <div className="p-3 space-y-3 max-h-[68vh] overflow-y-auto">
              {/* Warnings */}
              {warnings.length > 0 && (
                <div className="space-y-1.5">
                  {warnings.map((w) => (
                    <div
                      key={w.id}
                      className={`rounded-lg border p-2 text-[11px] flex items-start gap-1.5 ${
                        w.severity === 'warning'
                          ? 'bg-amber-500/10 border-amber-500/30 text-amber-600 dark:text-amber-300'
                          : 'bg-sky-500/10 border-sky-500/30 text-sky-600 dark:text-sky-300'
                      }`}
                    >
                      {w.severity === 'warning' ? (
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      ) : (
                        <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      )}
                      <span>{w.message}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Foundations */}
              <div className="flex items-center justify-between text-xs">
                <span className="text-[var(--theme-text-muted)]">
                  {layout.isCompactSummary ? 'Est. Full Foundations' : 'Foundations (8m × 8m)'}
                </span>
                <span className="font-mono font-bold">
                  {(layout.isCompactSummary
                    ? layout.bom.fullScaleFoundations
                    : layout.bom.totalFoundations
                  ).toLocaleString()}{' '}
                  {!layout.isCompactSummary && (
                    <span className="text-[10px] font-normal text-[var(--theme-text-muted)]">
                      ({layout.bom.foundationsX}×{layout.bom.foundationsY})
                    </span>
                  )}
                </span>
              </div>

              {/* Machines */}
              {layout.bom.machines.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
                    Buildings ({layout.totalPhysicalMachines.toLocaleString()})
                  </div>
                  {layout.bom.machines.map((m) => (
                    <div key={m.machineId} className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {m.icon && <img src={m.icon} alt="" className="w-4 h-4 object-contain shrink-0" />}
                        <span className="truncate">{m.name}</span>
                      </div>
                      <span className="font-mono font-bold shrink-0">
                        ×{m.count.toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* Logistics Parts */}
              <div className="space-y-1 pt-1 border-t" style={{ borderColor: 'var(--theme-border)' }}>
                <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
                  Logistics Placed
                </div>
                <div className="grid grid-cols-2 gap-1 text-[11px]">
                  {layout.bom.splitters > 0 && (
                    <div className="flex justify-between px-1.5 py-0.5 rounded bg-[var(--theme-surface-alt)]">
                      <span>Splitters</span>
                      <span className="font-mono font-bold">
                        {layout.bom.splitters.toLocaleString()}
                      </span>
                    </div>
                  )}
                  {layout.bom.mergers > 0 && (
                    <div className="flex justify-between px-1.5 py-0.5 rounded bg-[var(--theme-surface-alt)]">
                      <span>Mergers</span>
                      <span className="font-mono font-bold">
                        {layout.bom.mergers.toLocaleString()}
                      </span>
                    </div>
                  )}
                  {layout.bom.prioritySplitters > 0 && (
                    <div className="flex justify-between px-1.5 py-0.5 rounded bg-[var(--theme-surface-alt)]">
                      <span>Pri. Split</span>
                      <span className="font-mono font-bold">
                        {layout.bom.prioritySplitters.toLocaleString()}
                      </span>
                    </div>
                  )}
                  {layout.bom.priorityMergers > 0 && (
                    <div className="flex justify-between px-1.5 py-0.5 rounded bg-[var(--theme-surface-alt)]">
                      <span>Pri. Merge</span>
                      <span className="font-mono font-bold">
                        {layout.bom.priorityMergers.toLocaleString()}
                      </span>
                    </div>
                  )}
                  {layout.bom.rateSplitters > 0 && (
                    <div className="flex justify-between px-1.5 py-0.5 rounded bg-[var(--theme-surface-alt)]">
                      <span>Rate Split</span>
                      <span className="font-mono font-bold">
                        {layout.bom.rateSplitters.toLocaleString()}
                      </span>
                    </div>
                  )}
                  {layout.bom.pipeJunctions > 0 && (
                    <div className="flex justify-between px-1.5 py-0.5 rounded bg-[var(--theme-surface-alt)]">
                      <span>Junctions</span>
                      <span className="font-mono font-bold">
                        {layout.bom.pipeJunctions.toLocaleString()}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Conveyor Belts by Tier */}
              {layout.bom.beltMetersByTier.length > 0 && (
                <div className="space-y-1 pt-1 border-t" style={{ borderColor: 'var(--theme-border)' }}>
                  <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
                    <span>Conveyor Belts</span>
                    <span className="font-mono">{layout.bom.totalBeltMeters.toLocaleString()} m</span>
                  </div>
                  {layout.bom.beltMetersByTier.map((b) => (
                    <div key={b.tierId} className="flex items-center justify-between text-[11px]">
                      <span className="flex items-center gap-1.5 truncate">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{
                            backgroundColor:
                              TIER_COLORS_SOLID[
                                Math.min(TIER_COLORS_SOLID.length - 1, Math.max(0, b.tierIndex))
                              ],
                          }}
                        />
                        <span className="truncate">{b.tierName}</span>
                      </span>
                      <span className="font-mono font-semibold shrink-0">
                        {Math.round(b.meters).toLocaleString()} m
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* Pipelines by Tier */}
              {layout.bom.pipeMetersByTier.length > 0 && (
                <div className="space-y-1 pt-1 border-t" style={{ borderColor: 'var(--theme-border)' }}>
                  <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
                    <span>Pipelines</span>
                    <span className="font-mono">{layout.bom.totalPipeMeters.toLocaleString()} m</span>
                  </div>
                  {layout.bom.pipeMetersByTier.map((p) => (
                    <div key={p.tierId} className="flex items-center justify-between text-[11px]">
                      <span className="flex items-center gap-1.5 truncate">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{
                            backgroundColor:
                              TIER_COLORS_FLUID[
                                Math.min(TIER_COLORS_FLUID.length - 1, Math.max(0, p.tierIndex))
                              ],
                          }}
                        />
                        <span className="truncate">{p.tierName}</span>
                      </span>
                      <span className="font-mono font-semibold shrink-0">
                        {Math.round(p.meters).toLocaleString()} m
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Bottom-Left Hover Telemetry Bar */}
      {hoverTarget && (
        <div
          data-layout-ui="true"
          className="absolute bottom-3 left-3 z-20 rounded-xl border px-3.5 py-2 shadow-xl text-xs max-w-md pointer-events-none"
          style={{
            backgroundColor: 'var(--theme-surface)',
            borderColor: 'var(--theme-border)',
            color: 'var(--theme-text)',
          }}
        >
          {hoverTarget.kind === 'machine' && (
            <div className="space-y-0.5">
              <div className="font-bold flex items-center gap-2">
                <span>
                  {hoverTarget.data.machineName} #{hoverTarget.data.instanceIndex}/
                  {hoverTarget.data.instanceTotal}
                </span>
                <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-[var(--theme-surface-alt)]">
                  {foundationCoordLabel(
                    hoverTarget.data.x,
                    hoverTarget.data.y,
                    layout.foundationSizeM
                  )}
                </span>
              </div>
              <div className="text-[11px] text-[var(--theme-text-muted)]">
                Recipe: <strong className="text-[var(--theme-text)]">{hoverTarget.data.recipeName}</strong> · Clock:{' '}
                <strong className="font-mono text-[var(--theme-text)]">
                  {Math.round(hoverTarget.data.clockSpeed * 1000) / 10}%
                </strong>{' '}
                · Footprint: {hoverTarget.data.heightM}m × {hoverTarget.data.widthM}m
                {hoverTarget.data.laneCount > 1
                  ? ` · Manifold Lane ${hoverTarget.data.laneIndex + 1}/${hoverTarget.data.laneCount}`
                  : ''}
              </div>
            </div>
          )}

          {hoverTarget.kind === 'logistics' && (
            <div className="space-y-0.5">
              <div className="font-bold flex items-center gap-2">
                <span>{hoverTarget.data.label}</span>
                <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-[var(--theme-surface-alt)]">
                  {foundationCoordLabel(
                    hoverTarget.data.x,
                    hoverTarget.data.y,
                    layout.foundationSizeM
                  )}
                </span>
              </div>
              <div className="text-[11px] text-[var(--theme-text-muted)]">
                Throughput:{' '}
                <strong className="font-mono text-[var(--theme-text)]">
                  {snapRational(hoverTarget.data.throughputPerMin).formatted}/min
                </strong>
                {hoverTarget.data.itemId && profile.items[hoverTarget.data.itemId]
                  ? ` · ${profile.items[hoverTarget.data.itemId].name}`
                  : ''}
                {hoverTarget.data.badge ? ` · [${hoverTarget.data.badge}]` : ''}
              </div>
            </div>
          )}

          {hoverTarget.kind === 'conduit' && (
            <div className="space-y-0.5">
              <div className="font-bold flex items-center gap-2">
                <span>{hoverTarget.data.itemName}</span>
                <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-[var(--theme-surface-alt)]">
                  {hoverTarget.data.tierName}
                </span>
                {hoverTarget.data.isLoopback && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 font-bold">
                    LOOPBACK
                  </span>
                )}
                {hoverTarget.data.exceedsMaxTier && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-500/20 text-red-400 font-bold">
                    EXCEEDS MAX TIER
                  </span>
                )}
              </div>
              <div className="text-[11px] text-[var(--theme-text-muted)]">
                Flow:{' '}
                <strong className="font-mono text-[var(--theme-text)]">
                  {snapRational(hoverTarget.data.ratePerMin).formatted}
                  {hoverTarget.data.form === 'solid' ? '/min' : ' m³/min'}
                </strong>{' '}
                / {hoverTarget.data.tierCapacityPerMin} cap · Length:{' '}
                <strong className="font-mono text-[var(--theme-text)]">
                  {Math.round(hoverTarget.data.lengthM * 10) / 10} m
                </strong>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Bottom-Right Legend Chip */}
      {!isEmpty && (
        <div
          data-layout-ui="true"
          className="absolute bottom-3 right-3 z-20 hidden md:flex items-center gap-3 rounded-lg border px-2.5 py-1 text-[10px] shadow"
          style={{
            backgroundColor: 'var(--theme-surface)',
            borderColor: 'var(--theme-border)',
            color: 'var(--theme-text-muted)',
          }}
        >
          <span>1 Grid = 8m Foundation</span>
          <span>·</span>
          <span>Click building to edit in Inspector</span>
          <span>·</span>
          <span>Drag to pan · Scroll to zoom</span>
        </div>
      )}
    </div>
  );
}
