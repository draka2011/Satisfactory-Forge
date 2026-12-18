import { useCallback, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type EdgeChange,
  type FinalConnectionState,
  type NodeChange,
  type OnConnectStartParams,
  type OnSelectionChangeParams,
} from '@xyflow/react';
import type { FactoryEdge, FactoryNode, MachineNode } from '../../types/graph';
import type { ModProfile, ProfileRecipe } from '../../types/profile';
import { genId, getScopeAtPath, useFactoryStore } from '../../store/factoryStore';
import { factoryNodeTypes, type FactoryFlowNode } from './nodes';
import { factoryEdgeTypes, type FlowEdgeType } from './FlowEdge';
import { SubGraphBreadcrumbs } from './SubGraphBreadcrumbs';
import { DeadlockInspectorPopover } from '../panels/DeadlockInspectorPopover';
import { QuickConnectMenu, type QuickConnectContext } from './QuickConnectMenu';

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
  if (src && (src.kind === 'splitter' || src.kind === 'merger' || src.kind === 'priority_merger')) {
    if (src.itemId) return src.itemId;
    const connected = edges.find((e) => e.target === src.id || e.source === src.id);
    if (connected) return connected.itemId;
  }
  if (tgt && (tgt.kind === 'splitter' || tgt.kind === 'merger' || tgt.kind === 'priority_merger')) {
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
  profile: ModProfile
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
    const recipe = profile.recipes[node.recipeId];
    const machine = recipe ? profile.machines[recipe.machineId] : undefined;
    if (!recipe) return { itemId: null, ratePerMin: 60 };

    const sloopRatio =
      machine && machine.somersloopSlots > 0
        ? Math.min(1, Math.max(0, (node.somersloops || 0) / machine.somersloopSlots))
        : 0;
    const outMult = 1 + sloopRatio;

    if (handleType === 'source') {
      const explicitItem = handleId?.startsWith('out-') ? handleId.slice(4) : undefined;
      const out =
        recipe.outputs.find((o) => o.itemId === explicitItem) ?? recipe.outputs[0];
      if (out) {
        const rate =
          (out.amount / recipe.durationSec) * 60 * (node.machineCount || 1) * (node.overclock || 1) * outMult;
        return { itemId: out.itemId, ratePerMin: rate };
      }
    } else {
      const explicitItem = handleId?.startsWith('in-') ? handleId.slice(3) : undefined;
      const inp =
        recipe.inputs.find((i) => i.itemId === explicitItem) ?? recipe.inputs[0];
      if (inp) {
        const rate =
          (inp.amount / recipe.durationSec) * 60 * (node.machineCount || 1) * (node.overclock || 1);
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

  // Splitter / Merger / Priority Merger
  const connected = edges.find((e) => e.target === node.id || e.source === node.id);
  return { itemId: node.itemId ?? connected?.itemId ?? null, ratePerMin: 60 };
}

function FactoryCanvasInner() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const { screenToFlowPosition } = useReactFlow();

  const profile = useFactoryStore((s) => s.profile);
  const graph = useFactoryStore((s) => s.graph);
  const activePath = useFactoryStore((s) => s.activeSubGraphPath);
  const solverResult = useFactoryStore((s) => s.solverResult);
  const selectedNodeId = useFactoryStore((s) => s.selectedNodeId);
  const selectedEdgeId = useFactoryStore((s) => s.selectedEdgeId);
  const maxUnlockedTier = useFactoryStore((s) => s.maxUnlockedTier);
  const allowAlternates = useFactoryStore((s) => s.allowAlternates);

  const selectNode = useFactoryStore((s) => s.selectNode);
  const selectEdge = useFactoryStore((s) => s.selectEdge);
  const enterSubGraph = useFactoryStore((s) => s.enterSubGraph);
  const updateActiveScope = useFactoryStore((s) => s.updateActiveScope);
  const addEdge = useFactoryStore((s) => s.addEdge);
  const wrapNodesInSubGraph = useFactoryStore((s) => s.wrapNodesInSubGraph);

  const [multiSelectedIds, setMultiSelectedIds] = useState<string[]>([]);
  const [quickConnect, setQuickConnect] = useState<QuickConnectContext | null>(null);
  const connectStartRef = useRef<{
    nodeId: string;
    handleId?: string;
    handleType: 'source' | 'target';
  } | null>(null);

  const scope = useMemo(() => getScopeAtPath(graph, activePath), [graph, activePath]);

  const rfNodes: FactoryFlowNode[] = useMemo(() => {
    if (!profile) return [];
    return scope.nodes.map((node) => ({
      id: node.id,
      type: node.kind,
      position: node.position,
      selected: node.id === selectedNodeId || multiSelectedIds.includes(node.id),
      data: {
        factoryNode: node,
        profile,
        solved: solverResult?.nodes[node.id],
        onEnterSubGraph: enterSubGraph,
      },
    }));
  }, [scope.nodes, profile, solverResult, selectedNodeId, multiSelectedIds, enterSubGraph]);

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
        onInspectEdge: selectEdge,
      },
    }));
  }, [scope.edges, profile, solverResult, selectedEdgeId, selectEdge]);

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      const posUpdates = new Map<string, { x: number; y: number }>();
      const removals = new Set<string>();
      let isDragEnd = false;

      // Properly handle controlled selection changes so clicking a building ALWAYS selects it!
      let hasSelectionChange = false;
      const nextSelected = new Set<string>(
        multiSelectedIds.length > 0
          ? multiSelectedIds
          : selectedNodeId
            ? [selectedNodeId]
            : []
      );

      for (const ch of changes) {
        if (ch.type === 'position' && ch.position) {
          posUpdates.set(ch.id, ch.position);
          if (ch.dragging === false) isDragEnd = true;
        } else if (ch.type === 'remove') {
          removals.add(ch.id);
          nextSelected.delete(ch.id);
          hasSelectionChange = true;
        } else if (ch.type === 'select') {
          hasSelectionChange = true;
          if (ch.selected) nextSelected.add(ch.id);
          else nextSelected.delete(ch.id);
        }
      }

      if (hasSelectionChange) {
        const ids = Array.from(nextSelected);
        setMultiSelectedIds(ids);
        if (ids.length === 1) {
          selectNode(ids[0]);
        } else if (ids.length === 0) {
          selectNode(null);
        }
      }

      if (posUpdates.size === 0 && removals.size === 0) return;

      updateActiveScope(
        (cur) => ({
          nodes: cur.nodes
            .filter((n) => !removals.has(n.id))
            .map((n) => (posUpdates.has(n.id) ? { ...n, position: posUpdates.get(n.id)! } : n)),
          edges:
            removals.size > 0
              ? cur.edges.filter((e) => !removals.has(e.source) && !removals.has(e.target))
              : cur.edges,
        }),
        removals.size > 0 || isDragEnd
      );
    },
    [updateActiveScope, multiSelectedIds, selectedNodeId, selectNode]
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      const removals = new Set<string>();
      for (const ch of changes) {
        if (ch.type === 'remove') {
          removals.add(ch.id);
        } else if (ch.type === 'select') {
          if (ch.selected) {
            selectEdge(ch.id);
            setMultiSelectedIds([]);
          }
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

      const targetNode = scope.nodes.find((n) => n.id === connection.target);
      const priority =
        targetNode?.kind === 'priority_merger'
          ? connection.targetHandle === 'in-priority'
            ? ('primary' as const)
            : ('secondary' as const)
          : undefined;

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
        profile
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
    [profile, screenToFlowPosition, scope.nodes, scope.edges]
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
      const pos = {
        x: Math.round(quickConnect.flowPosition.x - (isConsumer ? 0 : 250)),
        y: Math.round(quickConnect.flowPosition.y - 60),
      };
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
      setMultiSelectedIds([newNodeId]);
      setQuickConnect(null);
    },
    [quickConnect, profile, updateActiveScope, selectNode]
  );

  const handleQuickSelectNode = useCallback(
    (
      kind: 'source' | 'sink_storage' | 'sink_awesome' | 'splitter' | 'merger' | 'priority_merger'
    ) => {
      if (!quickConnect || !profile) return;
      const isConsumer = quickConnect.handleType === 'source';
      const itemId = quickConnect.itemId ?? Object.keys(profile.items)[0];
      const pos = {
        x: Math.round(quickConnect.flowPosition.x - (isConsumer ? 0 : 180)),
        y: Math.round(quickConnect.flowPosition.y - 32),
      };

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
          label: kind === 'sink_awesome' ? 'AWESOME Sink' : 'Target / Storage',
        };
        newNodeHandle = 'in-sink';
      } else if (kind === 'splitter') {
        newNode = { id: genId('splitter'), kind: 'splitter', position: pos, itemId };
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
      setMultiSelectedIds([newNode.id]);
      setQuickConnect(null);
    },
    [quickConnect, profile, updateActiveScope, selectNode]
  );

  const onSelectionChange = useCallback(
    (params: OnSelectionChangeParams) => {
      const ids = params.nodes.map((n) => n.id);
      setMultiSelectedIds(ids);
      if (ids.length === 1) {
        selectNode(ids[0]);
      } else if (params.edges.length === 1) {
        selectEdge(params.edges[0].id);
      } else if (ids.length === 0 && params.edges.length === 0) {
        selectNode(null);
        selectEdge(null);
      }
    },
    [selectNode, selectEdge]
  );

  const handleGroupSelection = useCallback(() => {
    if (multiSelectedIds.length < 2) return;
    wrapNodesInSubGraph(multiSelectedIds, `Outpost ${Math.floor(Math.random() * 90 + 10)}`);
    setMultiSelectedIds([]);
  }, [multiSelectedIds, wrapNodesInSubGraph]);

  return (
    <div ref={containerRef} className="relative flex-1 h-full w-full overflow-hidden">
      <SubGraphBreadcrumbs
        selectedNodeIds={multiSelectedIds}
        onGroupSelection={handleGroupSelection}
      />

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
        onNodeClick={(_e, node) => {
          setQuickConnect(null);
          setMultiSelectedIds([node.id]);
          selectNode(node.id);
        }}
        onEdgeClick={(_e, edge) => {
          setQuickConnect(null);
          setMultiSelectedIds([]);
          selectEdge(edge.id);
        }}
        onPaneClick={() => {
          setQuickConnect(null);
          setMultiSelectedIds([]);
          selectNode(null);
          selectEdge(null);
        }}
        onSelectionChange={onSelectionChange}
        onlyRenderVisibleElements
        fitView
        minZoom={0.15}
        maxZoom={2.2}
        deleteKeyCode={['Delete', 'Backspace']}
        proOptions={{ hideAttribution: true }}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={22}
          size={1.2}
          color="var(--theme-border)"
        />
        <Controls position="bottom-left" />
        <MiniMap
          position="bottom-right"
          nodeStrokeWidth={2}
          maskColor="rgba(0,0,0,0.22)"
          nodeColor={() => 'var(--theme-primary)'}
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
