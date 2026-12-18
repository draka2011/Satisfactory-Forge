import { useCallback, useMemo, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  type Connection,
  type EdgeChange,
  type NodeChange,
  type OnSelectionChangeParams,
} from '@xyflow/react';
import type { FactoryEdge, FactoryNode } from '../../types/graph';
import type { ModProfile } from '../../types/profile';
import { genId, getScopeAtPath, useFactoryStore } from '../../store/factoryStore';
import { factoryNodeTypes, type FactoryFlowNode } from './nodes';
import { factoryEdgeTypes, type FlowEdgeType } from './FlowEdge';
import { SubGraphBreadcrumbs } from './SubGraphBreadcrumbs';
import { DeadlockInspectorPopover } from '../panels/DeadlockInspectorPopover';

function inferConnectionItem(
  conn: Connection,
  nodes: FactoryNode[],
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
  if ((src?.kind === 'splitter' || src?.kind === 'merger' || src?.kind === 'priority_merger') && src.itemId) {
    return src.itemId;
  }
  if (tgt?.kind === 'sink' && tgt.itemId) return tgt.itemId;

  return Object.keys(profile.items)[0] ?? null;
}

export function FactoryCanvas() {
  const profile = useFactoryStore((s) => s.profile);
  const graph = useFactoryStore((s) => s.graph);
  const activePath = useFactoryStore((s) => s.activeSubGraphPath);
  const solverResult = useFactoryStore((s) => s.solverResult);
  const selectedNodeId = useFactoryStore((s) => s.selectedNodeId);
  const selectedEdgeId = useFactoryStore((s) => s.selectedEdgeId);

  const selectNode = useFactoryStore((s) => s.selectNode);
  const selectEdge = useFactoryStore((s) => s.selectEdge);
  const enterSubGraph = useFactoryStore((s) => s.enterSubGraph);
  const updateActiveScope = useFactoryStore((s) => s.updateActiveScope);
  const addEdge = useFactoryStore((s) => s.addEdge);
  const wrapNodesInSubGraph = useFactoryStore((s) => s.wrapNodesInSubGraph);

  const [multiSelectedIds, setMultiSelectedIds] = useState<string[]>([]);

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

      for (const ch of changes) {
        if (ch.type === 'position' && ch.position) {
          posUpdates.set(ch.id, ch.position);
          if (ch.dragging === false) isDragEnd = true;
        } else if (ch.type === 'remove') {
          removals.add(ch.id);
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
    [updateActiveScope]
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      const removals = new Set<string>();
      for (const ch of changes) {
        if (ch.type === 'remove') removals.add(ch.id);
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
    [updateActiveScope]
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!profile || !connection.source || !connection.target) return;
      const itemId = inferConnectionItem(connection, scope.nodes, profile);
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
    [profile, scope.nodes, addEdge]
  );

  const onSelectionChange = useCallback((params: OnSelectionChangeParams) => {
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
  }, [selectNode, selectEdge]);

  const handleGroupSelection = useCallback(() => {
    if (multiSelectedIds.length < 2) return;
    wrapNodesInSubGraph(multiSelectedIds, `Outpost ${Math.floor(Math.random() * 90 + 10)}`);
    setMultiSelectedIds([]);
  }, [multiSelectedIds, wrapNodesInSubGraph]);

  return (
    <div className="relative flex-1 h-full w-full overflow-hidden">
      <SubGraphBreadcrumbs
        selectedNodeIds={multiSelectedIds}
        onGroupSelection={handleGroupSelection}
      />

      <DeadlockInspectorPopover />

      <ReactFlow
        nodes={rfNodes}
        edges={rfEdges}
        nodeTypes={factoryNodeTypes}
        edgeTypes={factoryEdgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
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
