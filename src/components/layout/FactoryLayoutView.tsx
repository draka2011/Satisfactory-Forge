import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Loader2,
  Maximize2,
  Minus,
  Plus,
  Sparkles,
  Workflow,
} from 'lucide-react';
import {
  createCanvasIconCache,
  drawFactoryLayoutCanvas,
  renderFullLayoutToPngBlob,
} from '../../layout/canvasRenderer';
import {
  PX_PER_M,
  RULER_PAD,
  TIER_COLORS_FLUID,
  TIER_COLORS_SOLID,
  foundationCoordLabel,
} from '../../layout/palette';
import { LayoutSpatialIndex, type LayoutHitResult } from '../../layout/spatialIndex';
import { serializeLayoutToSvg } from '../../layout/svgExporter';
import type { PhysicalFactoryLayout } from '../../layout/types';
import { layoutWorkerClient } from '../../layout/workerClient';
import { snapRational } from '../../solver/rational';
import { getScopeAtPath, useFactoryStore } from '../../store/factoryStore';
import {
  NodeSettingsPopover,
  type NodeSettingsPopoverContext,
} from '../canvas/NodeSettingsPopover';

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
  const plannerConstraints = useFactoryStore((s) => s.plannerConstraints);

  const isDark = colorMode === 'dark';
  const primaryColor = profile?.theme.primary ?? '#f97316';

  const [layout, setLayout] = useState<PhysicalFactoryLayout | null>(null);
  const [compiling, setCompiling] = useState(false);
  const [compileError, setCompileError] = useState<string | null>(null);
  const [compileTimeMs, setCompileTimeMs] = useState<number | null>(null);
  const [retryToken, setRetryToken] = useState(0);
  const compileSeqRef = useRef(0);

  // Compile layout asynchronously off the main thread in a dedicated Web Worker
  useEffect(() => {
    if (!profile) {
      setLayout(null);
      setCompileError(null);
      return;
    }
    const scopeGraph =
      layoutOptions.scopeMode === 'active'
        ? getScopeAtPath(graph, activeSubGraphPath)
        : graph;
    const seq = ++compileSeqRef.current;
    setCompiling(true);
    setCompileError(null);
    let cancelled = false;

    void layoutWorkerClient
      .compile(
        scopeGraph,
        profile,
        solverResult,
        selectedBeltTierId,
        selectedPipeTierId,
        layoutOptions,
        plannerConstraints
      )
      .then((res) => {
        if (cancelled || seq !== compileSeqRef.current) return;
        setLayout(res.layout);
        setCompileTimeMs(res.compileTimeMs);
        setCompileError(null);
        setCompiling(false);
      })
      .catch((err) => {
        if (cancelled || seq !== compileSeqRef.current) return;
        setCompileError(err instanceof Error ? err.message : String(err));
        setCompiling(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    graph,
    activeSubGraphPath,
    profile,
    solverResult,
    selectedBeltTierId,
    selectedPipeTierId,
    layoutOptions,
    plannerConstraints,
    retryToken,
  ]);

  // Build O(1) spatial hash index whenever layout updates
  const spatialIndex = useMemo(
    () => (layout ? new LayoutSpatialIndex(layout) : null),
    [layout]
  );

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const iconCacheRef = useRef(createCanvasIconCache());

  const [zoom, setZoom] = useState(0.85);
  const [pan, setPan] = useState({ x: 36, y: 36 });
  const [isPanning, setIsPanning] = useState(false);
  const [viewportSize, setViewportSize] = useState({ w: 1200, h: 800 });
  const [iconTick, setIconTick] = useState(0);

  const panStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0, moved: 0 });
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

  const [hoverTarget, setHoverTarget] = useState<LayoutHitResult>(null);
  const [nodeSettingsMenu, setNodeSettingsMenu] = useState<NodeSettingsPopoverContext | null>(null);
  const hoverKeyRef = useRef<string>('');
  const [bomOpen, setBomOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1280 : true
  );
  const [layersMenuOpen, setLayersMenuOpen] = useState(false);
  const layersMenuRef = useRef<HTMLDivElement | null>(null);
  const lastFitSigRef = useRef<string>('');

  useEffect(() => {
    if (!layersMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (layersMenuRef.current && !layersMenuRef.current.contains(e.target as Node)) {
        setLayersMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLayersMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [layersMenuOpen]);

  const selectedSet = useMemo(() => new Set(selectedNodeIds), [selectedNodeIds]);

  const hasLayoutContainer = Boolean(profile && layout);

  // Track viewport size with ResizeObserver (re-run once containerRef mounts after initial async compile!)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        setViewportSize({ w: Math.round(r.width), h: Math.round(r.height) });
      }
    };
    updateSize();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasLayoutContainer]);

  const fitToView = useCallback(() => {
    const el = containerRef.current;
    if (!el || !layout) return;
    const rect = el.getBoundingClientRect();
    const availW = Math.max(200, rect.width - 48);
    const availH = Math.max(200, rect.height - 96);
    const totalW = layout.widthM * PX_PER_M + RULER_PAD * 2;
    const totalH = layout.heightM * PX_PER_M + RULER_PAD * 2;
    const nextZoom = Math.max(0.08, Math.min(1.6, Math.min(availW / totalW, availH / totalH)));
    const nextPanX = (rect.width - totalW * nextZoom) / 2 + RULER_PAD * nextZoom;
    const nextPanY = (rect.height - totalH * nextZoom) / 2 + 18 + RULER_PAD * nextZoom;
    setZoom(nextZoom);
    setPan({ x: nextPanX, y: nextPanY });
  }, [layout]);

  // Auto-fit when profile changes or factory transitions from empty -> populated
  useEffect(() => {
    if (!layout || !profile) return;
    const isNonEmpty = layout.machines.length > 0 || layout.logistics.length > 0;
    const sig = `${profile.id}:${isNonEmpty ? 'nonempty' : 'empty'}`;
    if (lastFitSigRef.current !== sig) {
      lastFitSigRef.current = sig;
      fitToView();
    }
  }, [layout, profile, fitToView]);

  // Schedule hardware-accelerated Canvas 2D redraw via requestAnimationFrame
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !spatialIndex) return;
    const raf = requestAnimationFrame(() => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.max(1, Math.round(viewportSize.w * dpr));
      const targetH = Math.max(1, Math.round(viewportSize.h * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawFactoryLayoutCanvas({
        ctx,
        widthCss: viewportSize.w,
        heightCss: viewportSize.h,
        spatialIndex,
        options: layoutOptions,
        pan,
        zoom,
        isDark,
        primaryColor,
        selectedNodeIds: selectedSet,
        hoverTarget,
        iconCache: iconCacheRef.current,
        onIconLoaded: () => setIconTick((t) => t + 1),
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [
    spatialIndex,
    viewportSize,
    layoutOptions,
    pan,
    zoom,
    isDark,
    primaryColor,
    selectedSet,
    hoverTarget,
    iconTick,
  ]);

  const screenToWorldM = useCallback((clientX: number, clientY: number) => {
    const el = containerRef.current;
    const rect = el?.getBoundingClientRect();
    const sx = clientX - (rect?.left ?? 0);
    const sy = clientY - (rect?.top ?? 0);
    const wx = (sx - panRef.current.x) / (zoomRef.current * PX_PER_M);
    const wy = (sy - panRef.current.y) / (zoomRef.current * PX_PER_M);
    return { wx, wy };
  }, []);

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
      const nextZoom = Math.max(0.06, Math.min(4.5, prevZoom * factor));
      const ratio = nextZoom / prevZoom;
      setPan((prevPan) => ({
        x: mx - (mx - prevPan.x) * ratio,
        y: my - (my - prevPan.y) * ratio,
      }));
      return nextZoom;
    });
  }, []);

  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-layout-ui="true"]')) return;
    setNodeSettingsMenu(null);
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return;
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
        moved: 0,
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
      panStartRef.current.moved = 999;
      setIsPanning(true);
    }
  }, []);

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const pointers = activePointersRef.current;

      if (pointers.has(e.pointerId)) {
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointers.size === 2 && pinchStartRef.current) {
          const el = containerRef.current;
          const rect = el?.getBoundingClientRect();
          const [p1, p2] = Array.from(pointers.values());
          const dist = Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y));
          const midX = (p1.x + p2.x) / 2 - (rect?.left ?? 0);
          const midY = (p1.y + p2.y) / 2 - (rect?.top ?? 0);
          const start = pinchStartRef.current;
          const nextZoom = Math.max(0.06, Math.min(4.5, start.zoom * (dist / start.dist)));
          const ratio = nextZoom / start.zoom;
          setZoom(nextZoom);
          setPan({
            x: midX - (start.midX - start.panX) * ratio,
            y: midY - (start.midY - start.panY) * ratio,
          });
          return;
        } else if (pointers.size === 1 && isPanning) {
          const dx = e.clientX - panStartRef.current.x;
          const dy = e.clientY - panStartRef.current.y;
          panStartRef.current.moved = Math.max(panStartRef.current.moved, Math.hypot(dx, dy));
          setPan({ x: panStartRef.current.panX + dx, y: panStartRef.current.panY + dy });
          return;
        }
      }

      // Passive mouse hover hit-test via O(1) spatial grid
      if (e.pointerType === 'mouse' && !isPanning && spatialIndex) {
        if ((e.target as HTMLElement).closest('[data-layout-ui="true"]')) {
          if (hoverKeyRef.current !== '') {
            hoverKeyRef.current = '';
            setHoverTarget(null);
          }
          return;
        }
        const { wx, wy } = screenToWorldM(e.clientX, e.clientY);
        const tolM = Math.max(0.8, 10 / (zoomRef.current * PX_PER_M));
        const hit = spatialIndex.hitTest(wx, wy, {
          showLogistics: layoutOptions.showLogistics,
          showConduits: layoutOptions.showConduits,
          conduitToleranceM: tolM,
        });
        const nextKey = hit ? `${hit.kind}:${hit.data.id}` : '';
        if (nextKey !== hoverKeyRef.current) {
          hoverKeyRef.current = nextKey;
          setHoverTarget(hit);
        }
      }
    },
    [
      isPanning,
      spatialIndex,
      screenToWorldM,
      layoutOptions.showLogistics,
      layoutOptions.showConduits,
    ]
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const pointers = activePointersRef.current;
      const wasTracked = pointers.has(e.pointerId);
      const wasSingleClick =
        wasTracked && pointers.size === 1 && !pinchStartRef.current && panStartRef.current.moved < 7;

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
          moved: 999,
        };
        setIsPanning(true);
      } else if (pointers.size === 0) {
        setIsPanning(false);
      }

      // Clean click / tap -> hit-test spatial index to select building or inspect conduit!
      if (wasSingleClick && spatialIndex) {
        const { wx, wy } = screenToWorldM(e.clientX, e.clientY);
        const tolM = Math.max(1.0, 14 / (zoomRef.current * PX_PER_M));
        const hit = spatialIndex.hitTest(wx, wy, {
          showLogistics: layoutOptions.showLogistics,
          showConduits: layoutOptions.showConduits,
          conduitToleranceM: tolM,
        });
        if (e.pointerType !== 'mouse') {
          hoverKeyRef.current = hit ? `${hit.kind}:${hit.data.id}` : '';
          setHoverTarget(hit);
        }
        if (hit?.kind === 'machine' || hit?.kind === 'banner') {
          selectNodes([hit.data.sourceNodeId]);
        } else if (hit?.kind === 'logistics' && hit.data.sourceNodeId) {
          selectNodes([hit.data.sourceNodeId]);
        } else if (!hit) {
          selectNodes([]);
        }
      }
    },
    [
      spatialIndex,
      screenToWorldM,
      layoutOptions.showLogistics,
      layoutOptions.showConduits,
      selectNodes,
    ]
  );

  const handleContextMenu = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement).closest('[data-layout-ui="true"]')) return;
      if (!spatialIndex) return;
      const { wx, wy } = screenToWorldM(e.clientX, e.clientY);
      const tolM = Math.max(1.0, 14 / (zoomRef.current * PX_PER_M));
      const hit = spatialIndex.hitTest(wx, wy, {
        showLogistics: layoutOptions.showLogistics,
        showConduits: layoutOptions.showConduits,
        conduitToleranceM: tolM,
      });
      const nodeId =
        hit?.kind === 'machine' || hit?.kind === 'banner'
          ? hit.data.sourceNodeId
          : hit?.kind === 'logistics' && hit.data.sourceNodeId
            ? hit.data.sourceNodeId
            : null;
      if (!nodeId) {
        setNodeSettingsMenu(null);
        return;
      }
      e.preventDefault();
      selectNodes([nodeId]);
      const rect = containerRef.current?.getBoundingClientRect();
      const relX = rect ? e.clientX - rect.left : e.clientX;
      const relY = rect ? e.clientY - rect.top : e.clientY;
      const popW = 352;
      const popH = Math.min(560, rect ? rect.height - 24 : 560);
      const maxX = rect ? Math.max(12, rect.width - popW) : relX;
      const maxY = rect ? Math.max(12, rect.height - popH) : relY;
      setNodeSettingsMenu({
        nodeId,
        screenPosition: {
          x: Math.max(12, Math.min(relX + 8, maxX)),
          y: Math.max(12, Math.min(relY, maxY)),
        },
      });
    },
    [
      spatialIndex,
      screenToWorldM,
      layoutOptions.showLogistics,
      layoutOptions.showConduits,
      selectNodes,
    ]
  );

  const handleExportSvg = useCallback(() => {
    if (!layout || !profile) return;
    const str = serializeLayoutToSvg(layout, layoutOptions, isDark, primaryColor);
    const blob = new Blob([str], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `satisfactory_layout_${profile.id}_${Date.now()}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  }, [layout, profile, layoutOptions, isDark, primaryColor]);

  const handleExportPng = useCallback(async () => {
    if (!spatialIndex || !profile) return;
    const blob = await renderFullLayoutToPngBlob(
      spatialIndex,
      layoutOptions,
      isDark,
      primaryColor,
      iconCacheRef.current
    );
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `satisfactory_layout_${profile.id}_${Date.now()}.png`;
    a.click();
    URL.revokeObjectURL(url);
  }, [spatialIndex, profile, layoutOptions, isDark, primaryColor]);

  if (!profile || !layout) {
    return (
      <div
        className="flex-1 flex flex-col items-center justify-center gap-3 text-sm px-4 text-center"
        style={{ backgroundColor: 'var(--theme-bg)', color: 'var(--theme-text-muted)' }}
      >
        {compileError ? (
          <>
            <AlertTriangle className="w-5 h-5 text-amber-500" />
            <div className="max-w-md space-y-1">
              <div className="font-semibold text-[var(--theme-text)]">
                Could not compile Factory Layout
              </div>
              <div className="text-xs font-mono break-words">{compileError}</div>
            </div>
            <button
              type="button"
              onClick={() => setRetryToken((t) => t + 1)}
              className="rounded-md px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
              style={{ backgroundColor: 'var(--theme-primary)' }}
            >
              Retry Layout Compile
            </button>
          </>
        ) : (
          <div className="flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Compiling Factory Layout…</span>
          </div>
        )}
      </div>
    );
  }

  const isEmpty = layout.machines.length === 0 && layout.logistics.length === 0;
  const blueprintBg = isDark ? '#0b1018' : '#f1f5f9';
  const warnings = layout.warnings.filter((w) => w.code !== 'EMPTY_GRAPH');
  const isClickableHover =
    hoverTarget?.kind === 'machine' ||
    hoverTarget?.kind === 'banner' ||
    (hoverTarget?.kind === 'logistics' && Boolean(hoverTarget.data.sourceNodeId)) ||
    hoverTarget?.kind === 'conduit';

  return (
    <div
      ref={containerRef}
      className="flex-1 relative overflow-hidden select-none touch-none"
      style={{
        backgroundColor: blueprintBg,
        cursor: isPanning ? 'grabbing' : isClickableHover ? 'pointer' : 'grab',
      }}
      onWheel={handleWheel}
      onContextMenu={handleContextMenu}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onPointerLeave={(e) => {
        handlePointerUp(e);
        if (hoverKeyRef.current !== '') {
          hoverKeyRef.current = '';
          setHoverTarget(null);
        }
      }}
    >
      {/* Top Floating Layout Control Bar */}
      {nodeSettingsMenu && (
        <NodeSettingsPopover
          context={nodeSettingsMenu}
          onClose={() => setNodeSettingsMenu(null)}
        />
      )}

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
          <div
            className="flex items-center gap-1.5 font-semibold pr-2 border-r"
            style={{ borderColor: 'var(--theme-border)' }}
          >
            {compiling ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" style={{ color: 'var(--theme-primary)' }} />
            ) : (
              <Grid3x3 className="w-3.5 h-3.5" style={{ color: 'var(--theme-primary)' }} />
            )}
            <span>
              {layout.bom.foundationsX} × {layout.bom.foundationsY} Foundations
            </span>
            <span className="hidden sm:inline text-[11px] font-normal text-[var(--theme-text-muted)]">
              ({layout.widthM}m × {layout.heightM}m
              {compileTimeMs !== null ? ` · ${compileTimeMs.toFixed(0)}ms` : ''})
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
            title="Switch between Manifold lines and full Load-Balanced 2/3 splitter/merger trees, prime loopbacks, and M:N corridor balancers"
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

        {/* Right: Options Dropdown, Export SVG/PNG, Zoom Controls */}
        <div
          className="pointer-events-auto flex items-center gap-1.5 rounded-xl border px-2 py-1.5 shadow-lg text-xs"
          style={{
            backgroundColor: 'var(--theme-surface)',
            borderColor: 'var(--theme-border)',
            color: 'var(--theme-text)',
          }}
        >
          <div ref={layersMenuRef} className="relative">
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
                <div
                  className="lg:hidden space-y-1.5 pb-2 border-b"
                  style={{ borderColor: 'var(--theme-border)' }}
                >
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
                  title="Summarize giant machine banks (> 4 lanes or > 64 units) into representative lanes, or uncheck for full 1:1 Canvas 2D megabase layout"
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
                <div
                  className="pt-1.5 border-t space-y-1.5"
                  style={{ borderColor: 'var(--theme-border)' }}
                >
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
            onClick={() => void handleExportPng()}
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

          <div
            className="h-4 w-px mx-0.5 hidden sm:block"
            style={{ backgroundColor: 'var(--theme-border)' }}
          />

          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.06, z / 1.25))}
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

      {/* Empty Factory Callout OR Hardware-Accelerated HTML5 Canvas 2D Blueprint */}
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
        <canvas ref={canvasRef} className="w-full h-full block" />
      )}

      {/* Collapsible Physical BOM & Warnings Overlay Card */}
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
            <div className="p-3 space-y-3 max-h-[60dvh] overflow-y-auto">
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
                        {m.icon && (
                          <img src={m.icon} alt="" className="w-4 h-4 object-contain shrink-0" />
                        )}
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
              <div
                className="space-y-1 pt-1 border-t"
                style={{ borderColor: 'var(--theme-border)' }}
              >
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
                <div
                  className="space-y-1 pt-1 border-t"
                  style={{ borderColor: 'var(--theme-border)' }}
                >
                  <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
                    <span>Conveyor Belts</span>
                    <span className="font-mono">
                      {layout.bom.totalBeltMeters.toLocaleString()} m
                    </span>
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
                <div
                  className="space-y-1 pt-1 border-t"
                  style={{ borderColor: 'var(--theme-border)' }}
                >
                  <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
                    <span>Pipelines</span>
                    <span className="font-mono">
                      {layout.bom.totalPipeMeters.toLocaleString()} m
                    </span>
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

      {/* Bottom-Left / Above-BOM Hover Telemetry Bar */}
      {hoverTarget && (
        <div
          data-layout-ui="true"
          className="absolute bottom-14 left-3 xl:bottom-3 z-20 rounded-xl border px-3.5 py-2 shadow-xl text-xs max-w-md pointer-events-none"
          style={{
            backgroundColor: 'var(--theme-surface)',
            borderColor: 'var(--theme-border)',
            color: 'var(--theme-text)',
          }}
        >
          {hoverTarget.kind === 'banner' && (
            <div className="space-y-0.5">
              <div className="font-bold">
                ×{hoverTarget.data.repeatCount.toLocaleString()} Parallel Lanes ·{' '}
                {hoverTarget.data.totalUnits.toLocaleString()} {hoverTarget.data.machineName}s
              </div>
              <div className="text-[11px] text-[var(--theme-text-muted)]">
                {hoverTarget.data.recipeName} ({hoverTarget.data.unitsPerLane} machines per lane) —
                tap to inspect or edit in Settings
              </div>
            </div>
          )}

          {hoverTarget.kind === 'machine' && (
            <div className="space-y-0.5">
              <div className="font-bold flex items-center gap-2">
                <span>
                  {hoverTarget.data.machineName} #{hoverTarget.data.instanceIndex}/
                  {hoverTarget.data.instanceTotal.toLocaleString()}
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
                Recipe:{' '}
                <strong className="text-[var(--theme-text)]">{hoverTarget.data.recipeName}</strong>{' '}
                · Clock:{' '}
                <strong className="font-mono text-[var(--theme-text)]">
                  {Math.round(hoverTarget.data.clockSpeed * 1000) / 10}%
                </strong>{' '}
                · Footprint: {hoverTarget.data.heightM}m × {hoverTarget.data.widthM}m
                {hoverTarget.data.representedLanes && hoverTarget.data.representedLanes > 1
                  ? ` · ×${hoverTarget.data.representedLanes.toLocaleString()} Identical Lanes`
                  : hoverTarget.data.laneCount > 1
                    ? ` · Lane ${hoverTarget.data.laneIndex + 1}/${hoverTarget.data.laneCount}`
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
          <span>Tap building to edit in Inspector</span>
          <span>·</span>
          <span>Drag to pan · Pinch/Scroll to zoom</span>
        </div>
      )}
    </div>
  );
}
