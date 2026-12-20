import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  useReactFlow,
  type Connection,
  type EdgeChange,
  type FinalConnectionState,
  type NodeChange,
  type OnConnectStartParams,
} from '@xyflow/react';
import { BoxSelect, Hand, Plus } from 'lucide-react';
import {
  type FactoryEdge,
  type FactoryGraph,
  type FactoryNode,
  type MachineNode,
} from '../../types/graph';
import {
  getProfileAwesomeSinkName,
  profileSupportsRateSplitter,
  type ModProfile,
  type ProfileItem,
  type ProfileRecipe,
} from '../../types/profile';
import { genId, getScopeAtPath, useFactoryStore } from '../../store/factoryStore';
import {
  computeAlignmentGuides,
  estimateNodeSize,
  selectNodesInRect,
  type AlignmentGuide,
  type NodeRect,
} from '../../utils/alignment';
import type { ObstacleRect } from '../../utils/edgeRouting';
import { resolveEffectiveMachine } from '../../utils/effectiveMachine';
import type { PlannerConstraints } from '../../types/plannerConstraints';
import { AlignmentGuidesOverlay } from './AlignmentGuidesOverlay';
import { factoryNodeTypes, type FactoryFlowNode } from './nodes';
import { factoryEdgeTypes, type FlowEdgeType } from './FlowEdge';
import { SubGraphBreadcrumbs } from './SubGraphBreadcrumbs';
import { DeadlockInspectorPopover } from '../panels/DeadlockInspectorPopover';
import {
  NodeSettingsPopover,
  type NodeSettingsPopoverContext,
} from './NodeSettingsPopover';
import { QuickConnectMenu, type QuickConnectContext } from './QuickConnectMenu';
import {
  CanvasAddNodeMenu,
  type CanvasAddNodeContext,
  type CanvasQuickNodeKind,
} from './CanvasAddNodeMenu';

function inferConnectionItem(
  conn: Connection,
  nodes: FactoryNode[],
  edges: FactoryEdge[],
  profile: ModProfile
): string | null {
  if (conn.sourceHandle?.startsWith('out-')) {
    const candidate = conn.sourceHandle.slice(4);
    if (profile.items[candidate]) return candidate;
  }
  if (conn.targetHandle?.startsWith('in-')) {
    const candidate = conn.targetHandle.slice(3);
    if (profile.items[candidate]) return candidate;
  }

  const src = nodes.find((n) => n.id === conn.source);
  const tgt = nodes.find((n) => n.id === conn.target);

  if (src?.kind === 'source') return src.itemId;
  if (src?.kind === 'subgraph') {
    const port = src.outputPorts.find((p) => p.id === conn.sourceHandle) ?? src.outputPorts[0];
    if (port) return port.itemId;
  }
  if (src?.kind === 'machine') {
    const r = profile.recipes[src.recipeId];
    if (r?.outputs.length) {
      if (tgt?.kind === 'machine') {
        const tr = profile.recipes[tgt.recipeId];
        const shared = r.outputs.find((o) => tr?.inputs.some((i) => i.itemId === o.itemId));
        if (shared) return shared.itemId;
      }
      return r.outputs[0].itemId;
    }
  }
  if (tgt?.kind === 'subgraph') {
    const port = tgt.inputPorts.find((p) => p.id === conn.targetHandle) ?? tgt.inputPorts[0];
    if (port) return port.itemId;
  }
  if (tgt?.kind === 'machine') {
    const tr = profile.recipes[tgt.recipeId];
    if (tr?.inputs.length) return tr.inputs[0].itemId;
  }
  if (
    src &&
    (src.kind === 'splitter' ||
      src.kind === 'priority_splitter' ||
      src.kind === 'rate_splitter' ||
      src.kind === 'merger' ||
      src.kind === 'priority_merger')
  ) {
    if (src.itemId) return src.itemId;
    const connected = edges.find((e) => e.target === src.id || e.source === src.id);
    if (connected) return connected.itemId;
  }
  if (
    tgt &&
    (tgt.kind === 'splitter' ||
      tgt.kind === 'priority_splitter' ||
      tgt.kind === 'rate_splitter' ||
      tgt.kind === 'merger' ||
      tgt.kind === 'priority_merger')
  ) {
    if (tgt.itemId) return tgt.itemId;
    const connected = edges.find((e) => e.target === tgt.id || e.source === tgt.id);
    if (connected) return connected.itemId;
  }
  if (tgt?.kind === 'sink' && tgt.itemId) return tgt.itemId;

  return Object.keys(profile.items)[0] ?? null;
}

function inferHandleItemAndRate(
  nodeId: string,
  handleId: string | null | undefined,
  handleType: 'source' | 'target',
  nodes: FactoryNode[],
  edges: FactoryEdge[],
  profile: ModProfile,
  constraints?: PlannerConstraints
): { itemId: string | null; ratePerMin: number } {
  const node = nodes.find((n) => n.id === nodeId);
  if (!node) return { itemId: null, ratePerMin: 60 };

  if (node.kind === 'source') {
    return { itemId: node.itemId, ratePerMin: node.ratePerMin || 60 };
  }

  if (node.kind === 'sink') {
    const existingEdge = edges.find((e) => e.target === node.id);
    return { itemId: node.itemId ?? existingEdge?.itemId ?? null, ratePerMin: 60 };
  }

  if (node.kind === 'machine') {
    const eff = resolveEffectiveMachine(node, profile, constraints);
    if (!eff) return { itemId: null, ratePerMin: 60 };
    const { recipe } = eff;
    const effOc = eff.clock;
    const outMult = eff.outputMult;

    if (handleType === 'source') {
      const explicitItem = handleId?.startsWith('out-') ? handleId.slice(4) : undefined;
      const out =
        recipe.outputs.find((o) => o.itemId === explicitItem) ?? recipe.outputs[0];
      if (out) {
        const rate =
          (out.amount / recipe.durationSec) * 60 * (node.machineCount || 1) * effOc * outMult;
        return { itemId: out.itemId, ratePerMin: rate };
      }
    } else {
      const explicitItem = handleId?.startsWith('in-') ? handleId.slice(3) : undefined;
      const inp =
        recipe.inputs.find((i) => i.itemId === explicitItem) ?? recipe.inputs[0];
      if (inp) {
        const rate =
          (inp.amount / recipe.durationSec) * 60 * (node.machineCount || 1) * effOc;
        return { itemId: inp.itemId, ratePerMin: rate };
      }
    }
    return { itemId: null, ratePerMin: 60 };
  }

  if (node.kind === 'subgraph') {
    const ports = handleType === 'source' ? node.outputPorts : node.inputPorts;
    const port = ports.find((p) => p.id === handleId) ?? ports[0];
    return { itemId: port?.itemId ?? null, ratePerMin: 60 };
  }

  // Splitter / Priority Splitter / Merger / Priority Merger
  if (node.kind === 'note') return { itemId: null, ratePerMin: 60 };
  const connected = edges.find((e) => e.target === node.id || e.source === node.id);
  return { itemId: node.itemId ?? connected?.itemId ?? null, ratePerMin: 60 };
}

function FactoryCanvasInner() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const { screenToFlowPosition, setCenter, fitBounds, getZoom } = useReactFlow();
  const lastMiniMapClickRef = useRef<{ time: number; x: number; y: number } | null>(null);

  const profile = useFactoryStore((s) => s.profile);
  const colorMode = useFactoryStore((s) => s.colorMode);
  const canvasSettings = useFactoryStore((s) => s.canvasSettings);
  const graph = useFactoryStore((s) => s.graph);
  const activePath = useFactoryStore((s) => s.activeSubGraphPath);
  const solverResult = useFactoryStore((s) => s.solverResult);
  const selectedNodeIds = useFactoryStore((s) => s.selectedNodeIds);
  const selectedEdgeId = useFactoryStore((s) => s.selectedEdgeId);
  const maxUnlockedTier = useFactoryStore((s) => s.maxUnlockedTier);
  const allowAlternates = useFactoryStore((s) => s.allowAlternates);
  const plannerConstraints = useFactoryStore((s) => s.plannerConstraints);

  const selectNode = useFactoryStore((s) => s.selectNode);
  const setSelectedNodeIds = useFactoryStore((s) => s.setSelectedNodeIds);
  const applyNodeSelectionChanges = useFactoryStore((s) => s.applyNodeSelectionChanges);
  const selectEdge = useFactoryStore((s) => s.selectEdge);
  const enterSubGraph = useFactoryStore((s) => s.enterSubGraph);
  const updateActiveScope = useFactoryStore((s) => s.updateActiveScope);
  const moveNodesInActiveScope = useFactoryStore((s) => s.moveNodesInActiveScope);
  const deleteNodes = useFactoryStore((s) => s.deleteNodes);
  const addNode = useFactoryStore((s) => s.addNode);
  const addMachineByRecipe = useFactoryStore((s) => s.addMachineByRecipe);
  const addEdge = useFactoryStore((s) => s.addEdge);
  const wrapNodesInSubGraph = useFactoryStore((s) => s.wrapNodesInSubGraph);

  const [interactionMode, setInteractionMode] = useState<'pan' | 'box'>('pan');
  const [measuredDims, setMeasuredDims] = useState<Record<string, { width: number; height: number }>>({});
  const [activeGuides, setActiveGuides] = useState<AlignmentGuide[]>([]);
  const [rightMarquee, setRightMarquee] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
    count: number;
  } | null>(null);
  const [quickConnect, setQuickConnect] = useState<QuickConnectContext | null>(null);
  const [addNodeMenu, setAddNodeMenu] = useState<CanvasAddNodeContext | null>(null);
  const [nodeSettingsMenu, setNodeSettingsMenu] = useState<NodeSettingsPopoverContext | null>(null);
  const dragStartGraphRef = useRef<FactoryGraph | null>(null);
  const rightDragRef = useRef<{
    startClientX: number;
    startClientY: number;
    shiftKey: boolean;
    baseSelectedIds: string[];
    isDragging: boolean;
    cleanup: () => void;
  } | null>(null);
  const longPressRef = useRef<{ cleanup: () => void } | null>(null);
  const suppressNextContextMenuRef = useRef(false);
  const suppressNextClickUntilRef = useRef(0);
  const measuredDimsRef = useRef(measuredDims);
  measuredDimsRef.current = measuredDims;

  useEffect(() => {
    return () => {
      rightDragRef.current?.cleanup();
      rightDragRef.current = null;
      longPressRef.current?.cleanup();
      longPressRef.current = null;
    };
  }, []);
  const connectStartRef = useRef<{
    nodeId: string;
    handleId?: string;
    handleType: 'source' | 'target';
  } | null>(null);

  const scope = useMemo(() => getScopeAtPath(graph, activePath), [graph, activePath]);

  const selectedIdSet = useMemo(() => new Set(selectedNodeIds), [selectedNodeIds]);

  const openNodeSettingsAt = useCallback(
    (nodeId: string, clientX: number, clientY: number) => {
      if (!profile) return;
      setQuickConnect(null);
      setAddNodeMenu(null);
      selectNode(nodeId);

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
    [profile, selectNode]
  );

  const rfNodes: FactoryFlowNode[] = useMemo(() => {
    if (!profile) return [];
    return scope.nodes.map((node) => {
      const fallbackWidth =
        node.kind === 'machine'
          ? 250
          : node.kind === 'subgraph'
            ? 255
            : node.kind === 'note'
              ? 200
              : node.kind === 'source' || node.kind === 'sink'
                ? 180
                : 155;
      const fallbackHeight =
        node.kind === 'machine' ? 140 : node.kind === 'subgraph' ? 145 : node.kind === 'note' ? 90 : 66;
      const measured = measuredDims[node.id] ?? { width: fallbackWidth, height: fallbackHeight };

      return {
        id: node.id,
        type: node.kind,
        position: node.position,
        selected: selectedIdSet.has(node.id),
        measured,
        initialWidth: fallbackWidth,
        initialHeight: fallbackHeight,
        data: {
          factoryNode: node,
          profile,
          solved: solverResult?.nodes[node.id],
          constraints: plannerConstraints,
          onEnterSubGraph: enterSubGraph,
          onOpenNodeSettings: openNodeSettingsAt,
        },
      };
    });
  }, [
    scope.nodes,
    profile,
    solverResult,
    selectedIdSet,
    measuredDims,
    enterSubGraph,
    openNodeSettingsAt,
    plannerConstraints,
  ]);

  const snapPos = useCallback(
    (x: number, y: number) => {
      if (!canvasSettings.snapToGrid) {
        return { x: Math.round(x), y: Math.round(y) };
      }
      const g = Math.max(1, canvasSettings.gridSize);
      return { x: Math.round(x / g) * g, y: Math.round(y / g) * g };
    },
    [canvasSettings.snapToGrid, canvasSettings.gridSize]
  );

  const avoidanceObstacles: ObstacleRect[] | undefined = useMemo(() => {
    if (canvasSettings.connectionStyle !== 'avoidance') return undefined;
    return rfNodes.map((n) => ({
      id: n.id,
      x: n.position.x,
      y: n.position.y,
      width: n.measured?.width ?? n.initialWidth ?? 220,
      height: n.measured?.height ?? n.initialHeight ?? 110,
    }));
  }, [canvasSettings.connectionStyle, rfNodes]);

  const rfEdges: FlowEdgeType[] = useMemo(() => {
    if (!profile) return [];
    return scope.edges.map((edge) => ({
      id: edge.id,
      type: 'flow',
      source: edge.source,
      target: edge.target,
      sourceHandle: edge.sourceHandle,
      targetHandle: edge.targetHandle,
      selected: edge.id === selectedEdgeId,
      data: {
        item: profile.items[edge.itemId],
        solved: solverResult?.edges[edge.id],
        priority: edge.priority,
        rateLimitPerMin: edge.rateLimitPerMin,
        connectionStyle: canvasSettings.connectionStyle,
        obstacles: avoidanceObstacles,
        onInspectEdge: selectEdge,
      },
    }));
  }, [
    scope.edges,
    profile,
    solverResult,
    selectedEdgeId,
    selectEdge,
    canvasSettings.connectionStyle,
    avoidanceObstacles,
  ]);

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      const posUpdates = new Map<string, { x: number; y: number }>();
      const dimUpdates = new Map<string, { width: number; height: number }>();
      const removals = new Set<string>();
      const selectUpdates: Array<{ id: string; selected: boolean }> = [];
      let isDragEnd = false;

      for (const ch of changes) {
        if (ch.type === 'position' && ch.position) {
          posUpdates.set(ch.id, ch.position);
          if (ch.dragging === false) isDragEnd = true;
        } else if (ch.type === 'dimensions' && ch.dimensions) {
          if (ch.dimensions.width > 0 && ch.dimensions.height > 0) {
            dimUpdates.set(ch.id, {
              width: ch.dimensions.width,
              height: ch.dimensions.height,
            });
          }
        } else if (ch.type === 'remove') {
          removals.add(ch.id);
          selectUpdates.push({ id: ch.id, selected: false });
        } else if (ch.type === 'select') {
          selectUpdates.push({ id: ch.id, selected: ch.selected });
        }
      }

      if (dimUpdates.size > 0) {
        setMeasuredDims((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const [id, d] of dimUpdates.entries()) {
            const cur = prev[id];
            if (!cur || Math.abs(cur.width - d.width) > 1 || Math.abs(cur.height - d.height) > 1) {
              next[id] = d;
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      }

      if (selectUpdates.length > 0) {
        applyNodeSelectionChanges(selectUpdates);
      }

      if (removals.size > 0) {
        dragStartGraphRef.current = null;
        deleteNodes(Array.from(removals));
      }

      if (posUpdates.size > 0) {
        // M1 Fix: Capture pre-drag graph snapshot on first drag tick and skip redundant LP solves during drag
        if (!dragStartGraphRef.current) {
          dragStartGraphRef.current = useFactoryStore.getState().graph;
        }

        // Compute full-canvas alignment sightlines (& magnetic snap when free-dragging)
        if (!isDragEnd && canvasSettings.showAlignmentGuides) {
          const curScope = getScopeAtPath(
            useFactoryStore.getState().graph,
            useFactoryStore.getState().activeSubGraphPath
          );
          const others: NodeRect[] = [];
          for (const n of curScope.nodes) {
            if (posUpdates.has(n.id)) continue;
            const sz = estimateNodeSize(n, measuredDims);
            others.push({ id: n.id, x: n.position.x, y: n.position.y, width: sz.width, height: sz.height });
          }

          if (posUpdates.size === 1) {
            const [[dragId, dragPos]] = Array.from(posUpdates.entries());
            const dragNode = curScope.nodes.find((n) => n.id === dragId);
            if (dragNode) {
              const sz = estimateNodeSize(dragNode, measuredDims);
              const alignRes = computeAlignmentGuides(
                { id: dragId, x: dragPos.x, y: dragPos.y, width: sz.width, height: sz.height },
                others,
                {
                  magneticSnap: !canvasSettings.snapToGrid,
                  threshold: canvasSettings.snapToGrid ? 4 : 12,
                }
              );
              if (!canvasSettings.snapToGrid) {
                posUpdates.set(dragId, { x: alignRes.snappedX, y: alignRes.snappedY });
              }
              setActiveGuides(alignRes.guides);
            }
          } else {
            // Multi-node drag: compute guides for the moving group's bounding box
            let minX = Infinity;
            let minY = Infinity;
            let maxX = -Infinity;
            let maxY = -Infinity;
            for (const [dragId, dragPos] of posUpdates.entries()) {
              const dragNode = curScope.nodes.find((n) => n.id === dragId);
              if (!dragNode) continue;
              const sz = estimateNodeSize(dragNode, measuredDims);
              if (dragPos.x < minX) minX = dragPos.x;
              if (dragPos.y < minY) minY = dragPos.y;
              if (dragPos.x + sz.width > maxX) maxX = dragPos.x + sz.width;
              if (dragPos.y + sz.height > maxY) maxY = dragPos.y + sz.height;
            }
            if (Number.isFinite(minX)) {
              const alignRes = computeAlignmentGuides(
                { id: '__group__', x: minX, y: minY, width: maxX - minX, height: maxY - minY },
                others,
                { magneticSnap: false, threshold: 4 }
              );
              setActiveGuides(alignRes.guides);
            }
          }
        } else if (isDragEnd) {
          setActiveGuides([]);
        }

        if (isDragEnd) {
          const preDragSnapshot = dragStartGraphRef.current;
          dragStartGraphRef.current = null;
          moveNodesInActiveScope(posUpdates, preDragSnapshot);
        } else {
          moveNodesInActiveScope(posUpdates, null);
        }
      }
    },
    [
      moveNodesInActiveScope,
      deleteNodes,
      applyNodeSelectionChanges,
      canvasSettings.showAlignmentGuides,
      canvasSettings.snapToGrid,
      measuredDims,
    ]
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      const removals = new Set<string>();
      for (const ch of changes) {
        if (ch.type === 'remove') {
          removals.add(ch.id);
        } else if (ch.type === 'select' && ch.selected) {
          selectEdge(ch.id);
        }
      }
      if (removals.size === 0) return;
      updateActiveScope(
        (cur) => ({
          ...cur,
          edges: cur.edges.filter((e) => !removals.has(e.id)),
        }),
        true
      );
    },
    [updateActiveScope, selectEdge]
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!profile || !connection.source || !connection.target) return;
      const itemId = inferConnectionItem(connection, scope.nodes, scope.edges, profile);
      if (!itemId) return;

      const sourceNode = scope.nodes.find((n) => n.id === connection.source);
      const targetNode = scope.nodes.find((n) => n.id === connection.target);
      let priority: 'primary' | 'secondary' | undefined;
      if (targetNode?.kind === 'priority_merger') {
        priority = connection.targetHandle === 'in-priority' ? 'primary' : 'secondary';
      } else if (sourceNode?.kind === 'priority_splitter') {
        priority = connection.sourceHandle === 'out-priority' ? 'primary' : 'secondary';
      }

      const newEdge: FactoryEdge = {
        id: genId('edge'),
        source: connection.source,
        target: connection.target,
        sourceHandle: connection.sourceHandle ?? undefined,
        targetHandle: connection.targetHandle ?? undefined,
        itemId,
        ...(priority ? { priority } : {}),
      };
      addEdge(newEdge);
    },
    [profile, scope.nodes, scope.edges, addEdge]
  );

  const onConnectStart = useCallback(
    (_event: MouseEvent | TouchEvent, params: OnConnectStartParams) => {
      if (!params.nodeId || !params.handleType) return;
      connectStartRef.current = {
        nodeId: params.nodeId,
        handleId: params.handleId ?? undefined,
        handleType: params.handleType,
      };
      setQuickConnect(null);
      setAddNodeMenu(null);
    },
    []
  );

  const onConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, connectionState: FinalConnectionState) => {
      const start = connectStartRef.current;
      connectStartRef.current = null;
      if (!start || !profile) return;
      // Only open Quick-Connect Recipe Picker when dropped onto empty canvas (not a valid handle)
      if (connectionState.isValid) return;

      const pt =
        'changedTouches' in event && event.changedTouches.length > 0
          ? event.changedTouches[0]
          : (event as MouseEvent);
      const clientX = pt.clientX;
      const clientY = pt.clientY;

      const flowPos = screenToFlowPosition({ x: clientX, y: clientY });
      const rect = containerRef.current?.getBoundingClientRect();
      const relX = rect ? clientX - rect.left : clientX;
      const relY = rect ? clientY - rect.top : clientY;
      const maxX = rect ? Math.max(12, rect.width - 350) : relX;
      const maxY = rect ? Math.max(12, rect.height - 440) : relY;

      const { itemId, ratePerMin } = inferHandleItemAndRate(
        start.nodeId,
        start.handleId,
        start.handleType,
        scope.nodes,
        scope.edges,
        profile,
        plannerConstraints
      );

      setQuickConnect({
        sourceNodeId: start.nodeId,
        sourceHandleId: start.handleId,
        handleType: start.handleType,
        itemId,
        referenceRatePerMin: ratePerMin,
        flowPosition: flowPos,
        screenPosition: {
          x: Math.max(12, Math.min(relX, maxX)),
          y: Math.max(12, Math.min(relY, maxY)),
        },
      });
    },
    [profile, screenToFlowPosition, scope.nodes, scope.edges, plannerConstraints]
  );

  const handleQuickSelectRecipe = useCallback(
    (recipe: ProfileRecipe, suggestedCount: number) => {
      if (!quickConnect || !profile) return;
      const isConsumer = quickConnect.handleType === 'source';
      const itemId =
        quickConnect.itemId ??
        (isConsumer ? recipe.inputs[0]?.itemId : recipe.outputs[0]?.itemId) ??
        Object.keys(profile.items)[0];

      const newNodeId = genId('machine');
      const pos = snapPos(
        quickConnect.flowPosition.x - (isConsumer ? 0 : 250),
        quickConnect.flowPosition.y - 60
      );
      const newMachine: MachineNode = {
        id: newNodeId,
        kind: 'machine',
        recipeId: recipe.id,
        machineCount: suggestedCount,
        overclock: 1.0,
        somersloops: 0,
        position: pos,
      };

      const newEdge: FactoryEdge = isConsumer
        ? {
            id: genId('edge'),
            source: quickConnect.sourceNodeId,
            sourceHandle: quickConnect.sourceHandleId,
            target: newNodeId,
            targetHandle: `in-${itemId}`,
            itemId,
          }
        : {
            id: genId('edge'),
            source: newNodeId,
            sourceHandle: `out-${itemId}`,
            target: quickConnect.sourceNodeId,
            targetHandle: quickConnect.sourceHandleId,
            itemId,
          };

      updateActiveScope(
        (cur) => ({
          nodes: [...cur.nodes, newMachine],
          edges: [...cur.edges, newEdge],
        }),
        true
      );
      selectNode(newNodeId);
      setQuickConnect(null);
    },
    [quickConnect, profile, updateActiveScope, selectNode, snapPos]
  );

  const handleQuickSelectNode = useCallback(
    (
      kind:
        | 'source'
        | 'sink_storage'
        | 'sink_awesome'
        | 'splitter'
        | 'priority_splitter'
        | 'rate_splitter'
        | 'merger'
        | 'priority_merger'
    ) => {
      if (!quickConnect || !profile) return;
      const isConsumer = quickConnect.handleType === 'source';
      const itemId = quickConnect.itemId ?? Object.keys(profile.items)[0];
      const pos = snapPos(
        quickConnect.flowPosition.x - (isConsumer ? 0 : 180),
        quickConnect.flowPosition.y - 32
      );

      let newNode: FactoryNode;
      let newNodeHandle: string | undefined;

      if (kind === 'source') {
        newNode = {
          id: genId('source'),
          kind: 'source',
          position: pos,
          itemId,
          ratePerMin: Math.max(1, Math.round(quickConnect.referenceRatePerMin * 100) / 100),
        };
        newNodeHandle = 'out-source';
      } else if (kind === 'sink_storage' || kind === 'sink_awesome') {
        newNode = {
          id: genId('sink'),
          kind: 'sink',
          position: pos,
          itemId,
          sinkMode: kind === 'sink_awesome' ? 'awesome' : 'storage',
          label:
            kind === 'sink_awesome' ? getProfileAwesomeSinkName(profile) : 'Target / Storage',
        };
        newNodeHandle = 'in-sink';
      } else if (kind === 'splitter') {
        newNode = { id: genId('splitter'), kind: 'splitter', position: pos, itemId };
        newNodeHandle = isConsumer ? 'in-0' : 'out-0';
      } else if (kind === 'priority_splitter') {
        newNode = {
          id: genId('psplitter'),
          kind: 'priority_splitter',
          position: pos,
          itemId,
          label: 'Priority Splitter',
        };
        newNodeHandle = isConsumer ? 'in-0' : 'out-priority';
      } else if (kind === 'rate_splitter') {
        if (!profileSupportsRateSplitter(profile)) return;
        const rsMach = Object.values(profile.machines).find(
          (m) => m.logisticsRole === 'rate_splitter'
        );
        if (!rsMach) return;
        newNode = {
          id: genId('rsplitter'),
          kind: 'rate_splitter',
          position: pos,
          itemId,
          machineId: rsMach.id,
          label: rsMach.name,
          outputLimits: [null, null, null],
        };
        newNodeHandle = isConsumer ? 'in-0' : 'out-0';
      } else if (kind === 'priority_merger') {
        newNode = {
          id: genId('pmerger'),
          kind: 'priority_merger',
          position: pos,
          itemId,
          label: 'Priority Merger',
        };
        newNodeHandle = isConsumer ? 'in-priority' : 'out-0';
      } else {
        newNode = { id: genId('merger'), kind: 'merger', position: pos, itemId };
        newNodeHandle = isConsumer ? 'in-0' : 'out-0';
      }

      const newEdge: FactoryEdge = isConsumer
        ? {
            id: genId('edge'),
            source: quickConnect.sourceNodeId,
            sourceHandle: quickConnect.sourceHandleId,
            target: newNode.id,
            targetHandle: newNodeHandle,
            itemId,
            ...(kind === 'priority_merger' ? { priority: 'primary' as const } : {}),
          }
        : {
            id: genId('edge'),
            source: newNode.id,
            sourceHandle: newNodeHandle,
            target: quickConnect.sourceNodeId,
            targetHandle: quickConnect.sourceHandleId,
            itemId,
          };

      updateActiveScope(
        (cur) => ({
          nodes: [...cur.nodes, newNode],
          edges: [...cur.edges, newEdge],
        }),
        true
      );
      selectNode(newNode.id);
      setQuickConnect(null);
    },
    [quickConnect, profile, updateActiveScope, selectNode, snapPos]
  );

  const handleGroupSelection = useCallback(() => {
    if (selectedNodeIds.length < 2) return;
    wrapNodesInSubGraph(selectedNodeIds, `Outpost ${Math.floor(Math.random() * 90 + 10)}`);
    setSelectedNodeIds([]);
  }, [selectedNodeIds, wrapNodesInSubGraph, setSelectedNodeIds]);

  const openAddNodeAtCenter = useCallback(() => {
    if (!profile) return;
    setQuickConnect(null);
    setNodeSettingsMenu(null);
    const rect = containerRef.current?.getBoundingClientRect();
    const cx = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
    const cy = rect ? rect.top + rect.height / 2 : window.innerHeight / 2;
    const flowPos = screenToFlowPosition({ x: cx, y: cy });
    const relX = rect ? Math.max(12, Math.min(rect.width / 2 - 170, rect.width - 365)) : 16;
    const relY = rect ? Math.max(12, Math.min(rect.height / 2 - 220, rect.height - 470)) : 16;
    setAddNodeMenu({
      flowPosition: flowPos,
      screenPosition: { x: relX, y: relY },
    });
  }, [profile, screenToFlowPosition]);

  const onPaneContextMenu = useCallback(
    (event: MouseEvent | React.MouseEvent) => {
      event.preventDefault();
      if (suppressNextContextMenuRef.current || rightDragRef.current?.isDragging) {
        suppressNextContextMenuRef.current = false;
        return;
      }
      if (!profile) return;
      setQuickConnect(null);
      setNodeSettingsMenu(null);

      const flowPos = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      const rect = containerRef.current?.getBoundingClientRect();
      const relX = rect ? event.clientX - rect.left : event.clientX;
      const relY = rect ? event.clientY - rect.top : event.clientY;
      const maxX = rect ? Math.max(12, rect.width - 365) : relX;
      const maxY = rect ? Math.max(12, rect.height - 470) : relY;

      setAddNodeMenu({
        flowPosition: flowPos,
        screenPosition: {
          x: Math.max(12, Math.min(relX, maxX)),
          y: Math.max(12, Math.min(relY, maxY)),
        },
      });
    },
    [profile, screenToFlowPosition]
  );

  const onNodeContextMenu = useCallback(
    (event: React.MouseEvent, node: FactoryFlowNode) => {
      event.preventDefault();
      if (suppressNextContextMenuRef.current || rightDragRef.current?.isDragging) {
        suppressNextContextMenuRef.current = false;
        return;
      }
      openNodeSettingsAt(node.id, event.clientX, event.clientY);
    },
    [openNodeSettingsAt]
  );

  const handleAddNodeRecipe = useCallback(
    (recipe: ProfileRecipe) => {
      if (!addNodeMenu) return;
      addMachineByRecipe(
        recipe.id,
        snapPos(addNodeMenu.flowPosition.x - 125, addNodeMenu.flowPosition.y - 60)
      );
      setAddNodeMenu(null);
    },
    [addNodeMenu, addMachineByRecipe, snapPos]
  );

  const handleAddNodeRawSource = useCallback(
    (item: ProfileItem) => {
      if (!addNodeMenu) return;
      addNode({
        id: genId('source'),
        kind: 'source',
        position: snapPos(addNodeMenu.flowPosition.x - 90, addNodeMenu.flowPosition.y - 30),
        itemId: item.id,
        ratePerMin: item.form === 'solid' ? 120 : 300,
      });
      setAddNodeMenu(null);
    },
    [addNodeMenu, addNode, snapPos]
  );

  const handleAddQuickNodeAtCursor = useCallback(
    (kind: CanvasQuickNodeKind) => {
      if (!addNodeMenu || !profile) return;
      const pos = snapPos(addNodeMenu.flowPosition.x - 85, addNodeMenu.flowPosition.y - 35);

      if (kind === 'sink_storage' || kind === 'sink_awesome') {
        addNode({
          id: genId('sink'),
          kind: 'sink',
          position: pos,
          sinkMode: kind === 'sink_awesome' ? 'awesome' : 'storage',
          label:
            kind === 'sink_awesome' ? getProfileAwesomeSinkName(profile) : 'Target / Storage',
        });
      } else if (kind === 'splitter') {
        addNode({ id: genId('splitter'), kind: 'splitter', position: pos });
      } else if (kind === 'priority_splitter') {
        addNode({
          id: genId('psplitter'),
          kind: 'priority_splitter',
          position: pos,
          label: 'Priority Splitter',
        });
      } else if (kind === 'rate_splitter') {
        if (!profileSupportsRateSplitter(profile)) return;
        const rsMach = Object.values(profile.machines).find(
          (m) => m.logisticsRole === 'rate_splitter'
        );
        if (!rsMach) return;
        addNode({
          id: genId('rsplitter'),
          kind: 'rate_splitter',
          position: pos,
          machineId: rsMach.id,
          label: rsMach.name,
          outputLimits: [null, null, null],
        });
      } else if (kind === 'merger') {
        addNode({ id: genId('merger'), kind: 'merger', position: pos });
      } else if (kind === 'priority_merger') {
        addNode({
          id: genId('pmerger'),
          kind: 'priority_merger',
          position: pos,
          label: 'Priority Merger',
        });
      } else if (kind === 'note') {
        addNode({
          id: genId('note'),
          kind: 'note',
          position: pos,
          title: 'Factory Note',
          text: 'Add notes or ratios here…',
          color: 'amber',
        });
      } else if (kind === 'subgraph') {
        addNode({
          id: genId('outpost'),
          kind: 'subgraph',
          position: pos,
          label: 'New Outpost',
          nodes: [],
          edges: [],
          inputPorts: [],
          outputPorts: [],
        });
      }
      setAddNodeMenu(null);
    },
    [addNodeMenu, profile, addNode]
  );

  const handleMiniMapClick = useCallback(
    (event: React.MouseEvent, position: { x: number; y: number }) => {
      const now = performance.now();
      const prev = lastMiniMapClickRef.current;
      const isDoubleClick =
        event.detail >= 2 ||
        (prev !== null &&
          now - prev.time < 380 &&
          Math.hypot(event.clientX - prev.x, event.clientY - prev.y) < 28);

      if (!isDoubleClick) {
        lastMiniMapClickRef.current = { time: now, x: event.clientX, y: event.clientY };
        setCenter(position.x, position.y, { zoom: getZoom(), duration: 180 });
        return;
      }

      lastMiniMapClickRef.current = null;

      // Collect bounding boxes of all nodes in the active scope
      const boxes = rfNodes.map((n) => {
        const w = n.measured?.width ?? n.initialWidth ?? 220;
        const h = n.measured?.height ?? n.initialHeight ?? 110;
        return {
          id: n.id,
          x1: n.position.x,
          y1: n.position.y,
          x2: n.position.x + w,
          y2: n.position.y + h,
          cx: n.position.x + w / 2,
          cy: n.position.y + h / 2,
        };
      });

      const distPointToBox = (px: number, py: number, b: (typeof boxes)[number]) => {
        const dx = Math.max(b.x1 - px, 0, px - b.x2);
        const dy = Math.max(b.y1 - py, 0, py - b.y2);
        return Math.hypot(dx, dy);
      };

      const distBoxToBox = (a: (typeof boxes)[number], b: (typeof boxes)[number]) => {
        const dx = Math.max(a.x1 - b.x2, b.x1 - a.x2, 0);
        const dy = Math.max(a.y1 - b.y2, b.y1 - a.y2, 0);
        return Math.hypot(dx, dy);
      };

      // Seed with any nodes near the double-clicked MiniMap point
      const seedIds = new Set<string>();
      const queue: Array<(typeof boxes)[number]> = [];
      for (const b of boxes) {
        if (distPointToBox(position.x, position.y, b) <= 450) {
          seedIds.add(b.id);
          queue.push(b);
        }
      }

      // Expand to contiguous local machine group (within 360px neighbor gap, capped at 1100px from click)
      while (queue.length > 0) {
        const cur = queue.shift()!;
        for (const other of boxes) {
          if (seedIds.has(other.id)) continue;
          if (
            distBoxToBox(cur, other) <= 360 &&
            distPointToBox(position.x, position.y, other) <= 1100
          ) {
            seedIds.add(other.id);
            queue.push(other);
          }
        }
      }

      if (seedIds.size > 0) {
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const b of boxes) {
          if (!seedIds.has(b.id)) continue;
          if (b.x1 < minX) minX = b.x1;
          if (b.y1 < minY) minY = b.y1;
          if (b.x2 > maxX) maxX = b.x2;
          if (b.y2 > maxY) maxY = b.y2;
        }
        // Keep a comfortable minimum framing box so 1–2 machines don't over-zoom
        const rawW = maxX - minX;
        const rawH = maxY - minY;
        const targetW = Math.max(rawW, 680);
        const targetH = Math.max(rawH, 440);
        const cx = (minX + maxX) / 2;
        const cy = (minY + maxY) / 2;
        fitBounds(
          { x: cx - targetW / 2, y: cy - targetH / 2, width: targetW, height: targetH },
          { padding: 0.18, duration: 360 }
        );
      } else {
        // Double-clicked open space -> zoom smoothly into that spot
        const targetZoom = Math.min(1.8, Math.max(1.05, getZoom() * 1.6));
        setCenter(position.x, position.y, { zoom: targetZoom, duration: 340 });
      }
    },
    [rfNodes, setCenter, fitBounds, getZoom]
  );

  const handleContainerPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;

      // Touch long-press on a Flow node opens Node Settings (D9 tablet/touch accessibility)
      if (event.pointerType === 'touch') {
        longPressRef.current?.cleanup();
        longPressRef.current = null;
        if (
          target?.closest(
            '.react-flow__controls, .react-flow__minimap, .react-flow__handle, [data-canvas-overlay="true"], button, input, select'
          )
        ) {
          return;
        }
        const nodeEl = target?.closest<HTMLElement>('.react-flow__node[data-id]');
        const nodeId = nodeEl?.dataset.id;
        if (!nodeId) return;

        const startX = event.clientX;
        const startY = event.clientY;
        const pointerId = event.pointerId;
        const MOVE_LIMIT_PX = 10;
        const LONG_PRESS_MS = 480;

        const cancel = () => {
          window.clearTimeout(timer);
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onEnd);
          window.removeEventListener('pointercancel', onEnd);
          window.removeEventListener('pointerdown', onSecondPointer);
          window.removeEventListener('blur', cancel);
          longPressRef.current = null;
        };

        const onMove = (ev: PointerEvent) => {
          if (ev.pointerId !== pointerId) return;
          if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > MOVE_LIMIT_PX) {
            cancel();
          }
        };

        const onEnd = (ev: PointerEvent) => {
          if (ev.pointerId === pointerId) cancel();
        };

        const onSecondPointer = (ev: PointerEvent) => {
          if (ev.pointerId !== pointerId) cancel();
        };

        const timer = window.setTimeout(() => {
          cancel();
          suppressNextClickUntilRef.current = performance.now() + 400;
          suppressNextContextMenuRef.current = true;
          openNodeSettingsAt(nodeId, startX, startY);
          window.setTimeout(() => {
            suppressNextContextMenuRef.current = false;
          }, 350);
        }, LONG_PRESS_MS);

        longPressRef.current = { cleanup: cancel };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onEnd);
        window.addEventListener('pointercancel', onEnd);
        window.addEventListener('pointerdown', onSecondPointer);
        window.addEventListener('blur', cancel);
        return;
      }

      if (event.button !== 2) return;
      if (
        target?.closest(
          '.react-flow__controls, .react-flow__minimap, [data-canvas-overlay="true"]'
        )
      ) {
        return;
      }

      // Clean up any stale drag listener first
      rightDragRef.current?.cleanup();

      const startClientX = event.clientX;
      const startClientY = event.clientY;
      const shiftKey = event.shiftKey;
      const baseSelectedIds = useFactoryStore.getState().selectedNodeIds;
      const DRAG_THRESHOLD_PX = 6;

      const onPointerMove = (ev: PointerEvent) => {
        const state = rightDragRef.current;
        if (!state) return;

        if (!state.isDragging) {
          if (Math.hypot(ev.clientX - startClientX, ev.clientY - startClientY) < DRAG_THRESHOLD_PX) {
            return;
          }
          state.isDragging = true;
          suppressNextContextMenuRef.current = true;
          setQuickConnect(null);
          setAddNodeMenu(null);
          setNodeSettingsMenu(null);
        }

        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect) return;

        const x1 = Math.max(0, Math.min(rect.width, startClientX - rect.left));
        const y1 = Math.max(0, Math.min(rect.height, startClientY - rect.top));
        const x2 = Math.max(0, Math.min(rect.width, ev.clientX - rect.left));
        const y2 = Math.max(0, Math.min(rect.height, ev.clientY - rect.top));

        const flowA = screenToFlowPosition({ x: startClientX, y: startClientY });
        const flowB = screenToFlowPosition({ x: ev.clientX, y: ev.clientY });
        const curState = useFactoryStore.getState();
        const curScope = getScopeAtPath(curState.graph, curState.activeSubGraphPath);
        const hits = selectNodesInRect(
          curScope.nodes,
          { x1: flowA.x, y1: flowA.y, x2: flowB.x, y2: flowB.y },
          measuredDimsRef.current
        );
        const nextIds = shiftKey ? Array.from(new Set([...baseSelectedIds, ...hits])) : hits;
        setSelectedNodeIds(nextIds);

        setRightMarquee({
          left: Math.min(x1, x2),
          top: Math.min(y1, y2),
          width: Math.abs(x2 - x1),
          height: Math.abs(y2 - y1),
          count: nextIds.length,
        });
      };

      const finish = () => {
        const wasDragging = rightDragRef.current?.isDragging ?? false;
        cleanup();
        rightDragRef.current = null;
        setRightMarquee(null);
        if (wasDragging) {
          suppressNextContextMenuRef.current = true;
          // Auto-clear suppression if browser didn't emit a trailing contextmenu event
          window.setTimeout(() => {
            suppressNextContextMenuRef.current = false;
          }, 150);
        }
      };

      const cleanup = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        window.removeEventListener('blur', finish);
      };

      rightDragRef.current = {
        startClientX,
        startClientY,
        shiftKey,
        baseSelectedIds,
        isDragging: false,
        cleanup,
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
      window.addEventListener('blur', finish);
    },
    [screenToFlowPosition, setSelectedNodeIds, openNodeSettingsAt]
  );

  const handleContainerContextMenu = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    if (suppressNextContextMenuRef.current || rightDragRef.current?.isDragging) {
      event.preventDefault();
      event.stopPropagation();
      suppressNextContextMenuRef.current = false;
    }
  }, []);

  return (
    <div
      ref={containerRef}
      onPointerDown={handleContainerPointerDown}
      onContextMenu={handleContainerContextMenu}
      className="relative flex-1 h-full w-full overflow-hidden"
    >
      <div data-canvas-overlay="true">
        <SubGraphBreadcrumbs
          selectedNodeIds={selectedNodeIds}
          onGroupSelection={handleGroupSelection}
        />
      </div>

      {/* Right-Click Drag Multi-Select Marquee */}
      {rightMarquee && (
        <div
          className="pointer-events-none absolute z-25 rounded border-2"
          style={{
            left: rightMarquee.left,
            top: rightMarquee.top,
            width: rightMarquee.width,
            height: rightMarquee.height,
            borderColor: 'var(--theme-accent)',
            backgroundColor: 'color-mix(in srgb, var(--theme-accent) 14%, transparent)',
          }}
        >
          {rightMarquee.count > 0 && (
            <span
              className="absolute bottom-1 right-1 rounded px-1.5 py-0.5 text-[10px] font-bold text-white shadow"
              style={{ backgroundColor: 'var(--theme-accent)' }}
            >
              {rightMarquee.count} selected
            </span>
          )}
        </div>
      )}

      {/* Pan vs Box Multi-Select Tool Toggle + Touch-Friendly Add Node Button */}
      <div data-canvas-overlay="true" className="absolute bottom-3 left-14 z-20 flex items-center gap-1.5">
        <div
          className="flex items-center rounded-lg border p-0.5 shadow-lg"
          style={{
            backgroundColor: 'var(--theme-surface)',
            borderColor: 'var(--theme-border)',
            color: 'var(--theme-text)',
          }}
        >
          <button
            type="button"
            onClick={() => setInteractionMode('pan')}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1.5 sm:py-1 text-[11px] font-semibold cursor-pointer ${
              interactionMode === 'pan' ? 'text-white' : 'text-[var(--theme-text-muted)]'
            }`}
            style={interactionMode === 'pan' ? { backgroundColor: 'var(--theme-primary)' } : undefined}
            title="Pan Mode (Left-drag pans; Right-drag or Shift+Drag box-selects; Quick Right-click adds a node)"
          >
            <Hand className="w-3.5 h-3.5" />
            <span>Pan</span>
          </button>
          <button
            type="button"
            onClick={() => setInteractionMode('box')}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1.5 sm:py-1 text-[11px] font-semibold cursor-pointer ${
              interactionMode === 'box' ? 'text-white' : 'text-[var(--theme-text-muted)]'
            }`}
            style={interactionMode === 'box' ? { backgroundColor: 'var(--theme-primary)' } : undefined}
            title="Box Multi-Select Tool (Drag a rectangle to select multiple buildings)"
          >
            <BoxSelect className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Select Box</span>
          </button>
        </div>

        <button
          type="button"
          onClick={openAddNodeAtCenter}
          className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold text-white shadow-lg cursor-pointer active:scale-95 transition"
          style={{
            backgroundColor: 'var(--theme-primary)',
            borderColor: 'var(--theme-primary)',
          }}
          title="Add Node by Item & Recipe (same as Right-Click on canvas)"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Add</span>
        </button>
      </div>

      <div data-canvas-overlay="true">
        <DeadlockInspectorPopover />

        {quickConnect && profile && (
          <QuickConnectMenu
            context={quickConnect}
            profile={profile}
            maxUnlockedTier={maxUnlockedTier}
            allowAlternates={allowAlternates}
            onSelectRecipe={handleQuickSelectRecipe}
            onSelectQuickNode={handleQuickSelectNode}
            onClose={() => setQuickConnect(null)}
          />
        )}

        {addNodeMenu && profile && (
          <CanvasAddNodeMenu
            context={addNodeMenu}
            profile={profile}
            maxUnlockedTier={maxUnlockedTier}
            allowAlternates={allowAlternates}
            onSelectRecipe={handleAddNodeRecipe}
            onSelectRawSource={handleAddNodeRawSource}
            onSelectQuickNode={handleAddQuickNodeAtCursor}
            onClose={() => setAddNodeMenu(null)}
          />
        )}

        {nodeSettingsMenu && profile && (
          <NodeSettingsPopover
            context={nodeSettingsMenu}
            onClose={() => setNodeSettingsMenu(null)}
          />
        )}
      </div>

      <ReactFlow
        nodes={rfNodes}
        edges={rfEdges}
        nodeTypes={factoryNodeTypes}
        edgeTypes={factoryEdgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onConnectStart={onConnectStart}
        onConnectEnd={onConnectEnd}
        multiSelectionKeyCode="Shift"
        selectionKeyCode="Shift"
        selectionOnDrag={interactionMode === 'box'}
        panOnDrag={interactionMode === 'pan' ? [0, 1] : [1]}
        selectionMode={SelectionMode.Partial}
        onNodeClick={(e, node) => {
          if (performance.now() < suppressNextClickUntilRef.current) {
            return;
          }
          setQuickConnect(null);
          setAddNodeMenu(null);
          setNodeSettingsMenu(null);
          if (!e.shiftKey) {
            selectNode(node.id);
          }
        }}
        onNodeContextMenu={onNodeContextMenu}
        onEdgeClick={(_e, edge) => {
          setQuickConnect(null);
          setAddNodeMenu(null);
          setNodeSettingsMenu(null);
          selectEdge(edge.id);
        }}
        onPaneClick={() => {
          setQuickConnect(null);
          setAddNodeMenu(null);
          setNodeSettingsMenu(null);
          setSelectedNodeIds([]);
          selectEdge(null);
        }}
        onPaneContextMenu={onPaneContextMenu}
        connectionRadius={32}
        snapToGrid={canvasSettings.snapToGrid}
        snapGrid={[canvasSettings.gridSize, canvasSettings.gridSize]}
        onlyRenderVisibleElements
        fitView
        minZoom={0.15}
        maxZoom={2.2}
        deleteKeyCode={['Delete', 'Backspace']}
        proOptions={{ hideAttribution: true }}
      >
        {canvasSettings.showGrid &&
          (canvasSettings.gridStyle === 'lines' ? (
            <>
              <Background
                id="sf-grid-minor"
                variant={BackgroundVariant.Lines}
                gap={canvasSettings.gridSize}
                lineWidth={1}
                color={
                  colorMode === 'dark'
                    ? 'rgba(148, 163, 184, 0.14)'
                    : 'rgba(100, 116, 139, 0.18)'
                }
              />
              <Background
                id="sf-grid-major"
                variant={BackgroundVariant.Lines}
                gap={canvasSettings.gridSize * 4}
                lineWidth={1.5}
                color={
                  colorMode === 'dark'
                    ? 'rgba(148, 163, 184, 0.28)'
                    : 'rgba(71, 85, 105, 0.30)'
                }
              />
            </>
          ) : (
            <Background
              id="sf-grid-dots"
              variant={BackgroundVariant.Dots}
              gap={canvasSettings.gridSize}
              size={2}
              color="var(--theme-border)"
            />
          ))}
        {canvasSettings.showAlignmentGuides && (
          <AlignmentGuidesOverlay guides={activeGuides} />
        )}
        <Controls position="bottom-left" />
        <MiniMap
          className="!hidden sm:!block"
          position="bottom-right"
          pannable
          zoomable
          onClick={handleMiniMapClick}
          style={{ cursor: 'pointer' }}
          ariaLabel="Factory MiniMap (click to jump, double-click an area or machine group to zoom in)"
          nodeStrokeWidth={2}
          bgColor={colorMode === 'light' ? '#ffffff' : '#161b24'}
          maskColor={colorMode === 'light' ? 'rgba(15,23,42,0.12)' : 'rgba(0,0,0,0.35)'}
          nodeColor={(n) => {
            const d = n.data as FactoryFlowNode['data'] | undefined;
            const st = d?.solved?.status;
            if (st === 'deadlocked' || st === 'backed_up') return '#ef4444';
            if (st === 'starved') return '#f59e0b';
            if (n.type === 'source') return '#10b981';
            if (n.type === 'sink') return profile?.theme.accent ?? '#38bdf8';
            if (n.type === 'subgraph') return '#8b5cf6';
            if (n.type === 'note') return '#eab308';
            return profile?.theme.primary ?? '#f97316';
          }}
        />
      </ReactFlow>
    </div>
  );
}

export function FactoryCanvas() {
  return (
    <ReactFlowProvider>
      <FactoryCanvasInner />
    </ReactFlowProvider>
  );
}
