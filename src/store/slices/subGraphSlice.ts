import type { FactoryEdge, SubGraphNode, SubGraphPort } from '../../types/graph';
import { genId, sanitizeSubGraphPath, updateScopeAtPath } from '../graphOps';
import type { StoreGet, StoreSet, SubGraphSlice } from '../types';

export function createSubGraphSlice(set: StoreSet, get: StoreGet): SubGraphSlice {
  return {
    activeSubGraphPath: [],

    enterSubGraph: (subGraphId) => {
      set((s) => ({
        activeSubGraphPath: [...s.activeSubGraphPath, subGraphId],
        selectedNodeIds: [],
        selectedNodeId: null,
        selectedEdgeId: null,
      }));
    },

    navigateToBreadcrumb: (depth) => {
      set((s) => ({
        activeSubGraphPath: s.activeSubGraphPath.slice(0, depth),
        selectedNodeIds: [],
        selectedNodeId: null,
        selectedEdgeId: null,
      }));
    },

    setActiveSubGraphPath: (path, keepSelection = false) => {
      set((s) => ({
        activeSubGraphPath: sanitizeSubGraphPath(s.graph, path),
        ...(keepSelection
          ? {}
          : {
              selectedNodeIds: [],
              selectedNodeId: null,
              selectedEdgeId: null,
            }),
      }));
    },

    wrapNodesInSubGraph: (nodeIds, label) => {
      const idSet = new Set(nodeIds);
      if (idSet.size === 0) return;

      get().updateActiveScope((scope) => {
        const innerNodes = scope.nodes.filter((n) => idSet.has(n.id));
        if (innerNodes.length === 0) return scope;

        const outerNodes = scope.nodes.filter((n) => !idSet.has(n.id));
        const innerEdges: FactoryEdge[] = [];
        const outerEdges: FactoryEdge[] = [];
        const inputPorts: SubGraphPort[] = [];
        const outputPorts: SubGraphPort[] = [];

        const sgId = genId('outpost');
        const avgX = innerNodes.reduce((a, n) => a + n.position.x, 0) / innerNodes.length;
        const avgY = innerNodes.reduce((a, n) => a + n.position.y, 0) / innerNodes.length;

        for (const e of scope.edges) {
          const srcIn = idSet.has(e.source);
          const tgtIn = idSet.has(e.target);
          if (srcIn && tgtIn) {
            innerEdges.push(e);
          } else if (!srcIn && tgtIn) {
            const portId = genId('inport');
            const itemName = get().profile?.items[e.itemId]?.name ?? e.itemId;
            inputPorts.push({
              id: portId,
              label: itemName,
              itemId: e.itemId,
              internalNodeId: e.target,
              internalHandleId: e.targetHandle,
            });
            outerEdges.push({
              ...e,
              target: sgId,
              targetHandle: portId,
            });
          } else if (srcIn && !tgtIn) {
            const portId = genId('outport');
            const itemName = get().profile?.items[e.itemId]?.name ?? e.itemId;
            outputPorts.push({
              id: portId,
              label: itemName,
              itemId: e.itemId,
              internalNodeId: e.source,
              internalHandleId: e.sourceHandle,
            });
            outerEdges.push({
              ...e,
              source: sgId,
              sourceHandle: portId,
            });
          } else {
            outerEdges.push(e);
          }
        }

        const subGraph: SubGraphNode = {
          id: sgId,
          kind: 'subgraph',
          label: label || 'Factory Outpost',
          position: { x: avgX, y: avgY },
          nodes: innerNodes,
          edges: innerEdges,
          inputPorts,
          outputPorts,
        };

        return {
          nodes: [...outerNodes, subGraph],
          edges: outerEdges,
        };
      }, true);
    },

    exposePortOnCurrentSubGraph: (
      direction,
      internalNodeId,
      itemId,
      label,
      internalHandleId,
      targetPath
    ) => {
      const path = targetPath ?? get().activeSubGraphPath;
      if (path.length === 0) return;
      const parentPath = path.slice(0, -1);
      const currentSgId = path[path.length - 1];
      const newPort: SubGraphPort = {
        id: genId(direction === 'input' ? 'inport' : 'outport'),
        label,
        itemId,
        internalNodeId,
        internalHandleId,
      };
      const nextGraph = updateScopeAtPath(get().graph, parentPath, (parentScope) => ({
        ...parentScope,
        nodes: parentScope.nodes.map((n) => {
          if (n.kind !== 'subgraph' || n.id !== currentSgId) return n;
          return direction === 'input'
            ? { ...n, inputPorts: [...n.inputPorts, newPort] }
            : { ...n, outputPorts: [...n.outputPorts, newPort] };
        }),
      }));
      get().commitGraph(nextGraph);
    },

    removeSubGraphPort: (subGraphId, portId) => {
      get().updateActiveScope(
        (scope) => ({
          nodes: scope.nodes.map((n) => {
            if (n.kind !== 'subgraph' || n.id !== subGraphId) return n;
            return {
              ...n,
              inputPorts: n.inputPorts.filter((p) => p.id !== portId),
              outputPorts: n.outputPorts.filter((p) => p.id !== portId),
            };
          }),
          edges: scope.edges.filter(
            (e) =>
              !(e.target === subGraphId && e.targetHandle === portId) &&
              !(e.source === subGraphId && e.sourceHandle === portId)
          ),
        }),
        true
      );
    },

    insertGraphFragment: (fragment, wrapAsSubGraphLabel) => {
      get().updateActiveScope((scope) => {
        const offsetX = scope.nodes.length > 0 ? 120 : 40;
        const maxY =
          scope.nodes.length > 0
            ? Math.max(...scope.nodes.map((n) => n.position.y)) + 200
            : 40;

        if (wrapAsSubGraphLabel) {
          // H3 Fix: Replace terminal target Sinks with exposed outputPorts (removing internal target Sinks
          // so external belts connected to the Outpost outputPort never double-split into an internal Sink!)
          const outputPorts: SubGraphPort[] = [];
          const inputPorts: SubGraphPort[] = [];
          const removedTargetSinkIds = new Set<string>();

          for (const n of fragment.nodes) {
            if (n.kind === 'sink' && !n.isOverflowSink && n.itemId) {
              const incoming = fragment.edges.find((e) => e.target === n.id);
              if (incoming) {
                removedTargetSinkIds.add(n.id);
                outputPorts.push({
                  id: genId('outport'),
                  label: get().profile?.items[n.itemId]?.name ?? n.itemId,
                  itemId: n.itemId,
                  internalNodeId: incoming.source,
                  internalHandleId: incoming.sourceHandle,
                });
              }
            }
          }

          const cleanedInnerNodes = fragment.nodes.filter((n) => !removedTargetSinkIds.has(n.id));
          const cleanedInnerEdges = fragment.edges.filter(
            (e) => !removedTargetSinkIds.has(e.target) && !removedTargetSinkIds.has(e.source)
          );

          const sg: SubGraphNode = {
            id: genId('wizard_sg'),
            kind: 'subgraph',
            label: wrapAsSubGraphLabel,
            position: { x: offsetX + 180, y: maxY },
            nodes: cleanedInnerNodes,
            edges: cleanedInnerEdges,
            inputPorts,
            outputPorts,
          };
          return {
            nodes: [...scope.nodes, sg],
            edges: scope.edges,
          };
        }

        const shiftedNodes = fragment.nodes.map((n) => ({
          ...n,
          position: { x: n.position.x + offsetX, y: n.position.y + maxY },
        }));
        return {
          nodes: [...scope.nodes, ...shiftedNodes],
          edges: [...scope.edges, ...fragment.edges],
        };
      }, true);
    },
  };
}
