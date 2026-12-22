import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  ChevronDown,
  ChevronUp,
  Download,
  Grid3x3,
  Image as ImageIcon,
  Info,
  Loader2,
  Maximize2,
  Minus,
  MoreHorizontal,
  Plus,
  Settings,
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
  const openSettingsTab = useFactoryStore((s) => s.openSettingsTab);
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
  const [includeFoundationCost, setIncludeFoundationCost] = useState(false);
  const lastFitSigRef = useRef<string>('');
  const longPressTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef(false);

  const clearLongPress = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => clearLongPress();
  }, [clearLongPress]);

  const openNodeSettingsAt = useCallback(
    (nodeId: string, clientX: number, clientY: number) => {
      selectNodes([nodeId]);
      const rect = containerRef.current?.getBoundingClientRect();
      const relX = rect ? clientX - rect.left : clientX;
      const relY = rect ? clientY - rect.top : clientY;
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
    [selectNodes]
  );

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

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement).closest('[data-layout-ui="true"]')) return;
      setNodeSettingsMenu(null);
      if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return;
      const pointers = activePointersRef.current;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointers.size === 1) {
        setIsPanning(true);
        pinchStartRef.current = null;
        longPressTriggeredRef.current = false;
        panStartRef.current = {
          x: e.clientX,
          y: e.clientY,
          panX: panRef.current.x,
          panY: panRef.current.y,
          moved: 0,
        };

        // Touch long-press opens Node Settings popover on hit building/banner/logistics (D9)
        if (e.pointerType === 'touch' && spatialIndex) {
          clearLongPress();
          const startClientX = e.clientX;
          const startClientY = e.clientY;
          longPressTimerRef.current = window.setTimeout(() => {
            longPressTimerRef.current = null;
            if (panStartRef.current.moved > 8 || activePointersRef.current.size !== 1) return;
            const { wx, wy } = screenToWorldM(startClientX, startClientY);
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
            if (nodeId) {
              longPressTriggeredRef.current = true;
              setIsPanning(false);
              openNodeSettingsAt(nodeId, startClientX, startClientY);
            }
          }, 480);
        }
      } else if (pointers.size === 2) {
        clearLongPress();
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
    },
    [
      spatialIndex,
      clearLongPress,
      screenToWorldM,
      layoutOptions.showLogistics,
      layoutOptions.showConduits,
      openNodeSettingsAt,
    ]
  );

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
          if (panStartRef.current.moved > 8) {
            clearLongPress();
          }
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
      clearLongPress,
      layoutOptions.showLogistics,
      layoutOptions.showConduits,
    ]
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      clearLongPress();
      const pointers = activePointersRef.current;
      const wasTracked = pointers.has(e.pointerId);
      const wasSingleClick =
        wasTracked &&
        pointers.size === 1 &&
        !pinchStartRef.current &&
        !longPressTriggeredRef.current &&
        panStartRef.current.moved < 7;
      longPressTriggeredRef.current = false;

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
      clearLongPress,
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
      openNodeSettingsAt(nodeId, e.clientX, e.clientY);
    },
    [
      spatialIndex,
      screenToWorldM,
      layoutOptions.showLogistics,
      layoutOptions.showConduits,
      openNodeSettingsAt,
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
            <span
              className="hidden sm:inline rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider"
              style={{
                backgroundColor: 'var(--theme-surface-alt)',
                color: 'var(--theme-primary)',
              }}
              title="Schematic stage-column layout with abstract port positions (not an in-game exact 3D blueprint)"
            >
              Schematic
            </span>
            <span className="hidden md:inline text-[11px] font-normal text-[var(--theme-text-muted)]">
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

          {/* Quick Toggle: Manifold | Balanced (all other layout options live in unified Settings -> Layout) */}
          <div
            className="flex items-center rounded-md border p-0.5 text-[11px]"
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
        </div>

        {/* Right: Layout Settings shortcut, Export SVG/PNG, Zoom Controls */}
        <div
          className="pointer-events-auto flex items-center gap-1.5 rounded-xl border px-2 py-1.5 shadow-lg text-xs"
          style={{
            backgroundColor: 'var(--theme-surface)',
            borderColor: 'var(--theme-border)',
            color: 'var(--theme-text)',
          }}
        >
          <button
            type="button"
            onClick={() => openSettingsTab('layout')}
            className="inline-flex items-center gap-1 px-2 py-1.5 lg:py-1 rounded-md border text-[11px] font-medium cursor-pointer hover:opacity-85"
            style={{
              backgroundColor: 'var(--theme-surface-alt)',
              borderColor: 'var(--theme-border)',
            }}
            title="Open Layout Settings (clocks, belt tiering, conduit color, scope & layers)"
          >
            <Settings className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Layout Settings</span>
          </button>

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
                and Schematic Layout will compile it onto an 8m × 8m stage-column floorplan with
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
              Schematic Build Plan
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

              {/* Belt / Conduit Crossings Quality Signal (D11) */}
              <div
                className="flex items-center justify-between text-xs"
                data-testid="bom-belt-crossings"
                title="Proper interior crossings between routed belts/pipes in this schematic floorplan — indicates where conveyor lifts or pipe bridges are needed in-game"
              >
                <span className="text-[var(--theme-text-muted)]">Belt Crossings</span>
                <span
                  className={`font-mono font-bold text-[11px] px-1.5 py-0.5 rounded ${
                    layout.bom.beltCrossings === 0
                      ? 'bg-emerald-500/15 text-emerald-500'
                      : layout.bom.beltCrossings <= 8
                        ? 'bg-amber-500/15 text-amber-500'
                        : 'bg-rose-500/15 text-rose-400'
                  }`}
                >
                  {layout.bom.beltCrossings.toLocaleString()}
                  {layout.bom.conduitCrossings > layout.bom.beltCrossings && (
                    <span className="font-normal opacity-80">
                      {' '}
                      (+{layout.bom.conduitCrossings - layout.bom.beltCrossings} pipe)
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

              {/* Total Build Cost (Buildings + Logistics + optional Foundations) */}
              {(layout.bom.buildCost.length > 0 || layout.bom.foundationBuildCost.length > 0) && (() => {
                const combinedMap = new Map<
                  string,
                  { itemId: string; name: string; icon: string; amount: number; stacks: number }
                >();
                for (const entry of layout.bom.buildCost) {
                  combinedMap.set(entry.itemId, { ...entry });
                }
                if (includeFoundationCost) {
                  for (const entry of layout.bom.foundationBuildCost) {
                    const prev = combinedMap.get(entry.itemId);
                    const stackSize = Math.max(1, profile?.items[entry.itemId]?.stackSize || 100);
                    if (prev) {
                      prev.amount += entry.amount;
                      prev.stacks = Math.ceil(prev.amount / stackSize);
                    } else {
                      combinedMap.set(entry.itemId, { ...entry });
                    }
                  }
                }
                const displayCosts = Array.from(combinedMap.values()).sort(
                  (a, b) => b.amount - a.amount || a.name.localeCompare(b.name)
                );
                const totalStacks = displayCosts.reduce((acc, c) => acc + c.stacks, 0);

                return (
                  <div
                    data-testid="bom-total-build-cost"
                    className="space-y-1.5 pt-2 border-t"
                    style={{ borderColor: 'var(--theme-border)' }}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--theme-primary)]">
                        Total Build Cost
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span
                          className="font-mono text-[10px] text-[var(--theme-text-muted)]"
                          title="Total inventory slots (stacks) needed to carry all listed materials"
                        >
                          {totalStacks.toLocaleString()} slots
                        </span>
                        {layout.bom.foundationBuildCost.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setIncludeFoundationCost((v) => !v)}
                            className={`rounded border px-1.5 py-0.5 text-[9px] font-bold cursor-pointer transition ${
                              includeFoundationCost
                                ? 'text-white border-[var(--theme-primary)]'
                                : 'text-[var(--theme-text-muted)] hover:text-[var(--theme-text)]'
                            }`}
                            style={{
                              backgroundColor: includeFoundationCost
                                ? 'var(--theme-primary)'
                                : 'var(--theme-surface-alt)',
                              borderColor: includeFoundationCost
                                ? 'var(--theme-primary)'
                                : 'var(--theme-border)',
                            }}
                            title="Include Concrete & Iron Plate needed to build all 8m × 8m Foundations"
                          >
                            + Foundations
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1">
                      {displayCosts.map((c) => (
                        <div
                          key={c.itemId}
                          className="flex items-center justify-between gap-2 text-[11px]"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            {c.icon && (
                              <img
                                src={c.icon}
                                alt=""
                                className="w-4 h-4 rounded object-contain shrink-0"
                              />
                            )}
                            <span className="truncate">{c.name}</span>
                          </div>
                          <span className="font-mono font-bold shrink-0">
                            {c.amount.toLocaleString()}
                            {c.stacks > 1 && (
                              <span className="text-[9px] font-normal text-[var(--theme-text-muted)]">
                                {' '}
                                ({c.stacks}st)
                              </span>
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      )}

      {/* Bottom-Left / Above-BOM Hover & Selection Telemetry Bar */}
      {hoverTarget && (() => {
        const editableNodeId =
          hoverTarget.kind === 'machine' || hoverTarget.kind === 'banner'
            ? hoverTarget.data.sourceNodeId
            : hoverTarget.kind === 'logistics' && hoverTarget.data.sourceNodeId
              ? hoverTarget.data.sourceNodeId
              : null;
        return (
        <div
          data-layout-ui="true"
          className={`absolute bottom-14 left-3 xl:bottom-3 z-20 rounded-xl border px-3.5 py-2 shadow-xl text-xs max-w-md ${
            editableNodeId ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
          style={{
            backgroundColor: 'var(--theme-surface)',
            borderColor: 'var(--theme-border)',
            color: 'var(--theme-text)',
          }}
        >
          {editableNodeId && (
            <div className="flex justify-end mb-1">
              <button
                type="button"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  openNodeSettingsAt(editableNodeId, r.right, r.top);
                }}
                className="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold cursor-pointer hover:border-[var(--theme-primary)]"
                style={{
                  backgroundColor: 'var(--theme-surface-alt)',
                  borderColor: 'var(--theme-border)',
                  color: 'var(--theme-primary)',
                }}
                title="Open Node Settings (also Right-Click or Long-Press building)"
              >
                <MoreHorizontal className="w-3 h-3" />
                <span>Settings</span>
              </button>
            </div>
          )}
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
        );
      })()}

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
          <span>Schematic floorplan (abstract ports) · 1 Grid = 8m Foundation</span>
          <span>·</span>
          <span>Right-click or Long-press building for Settings</span>
          <span>·</span>
          <span>Drag to pan · Pinch/Scroll to zoom</span>
        </div>
      )}
    </div>
  );
}
