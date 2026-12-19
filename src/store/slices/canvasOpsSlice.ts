import type { FactoryGraph } from '../../types/graph';
import { alignNodesInScope } from '../../utils/alignment';
import { autoLayoutGraph, tidyLayoutGraph } from '../../utils/layout';
import {
  cloneFragmentWithFreshIds,
  collectUpstreamNodeIds,
  findNodeScopePath,
  getScopeAtPath,
  updateScopeAtPath,
} from '../graphOps';
import { buildDeadlockDemoGraph, buildStarterGraph } from '../starterGraphs';
import type { CanvasOpsSlice, StoreGet, StoreSet } from '../types';

let clipboardFragment: FactoryGraph | null = null;

export function createCanvasOpsSlice(set: StoreSet, get: StoreGet): CanvasOpsSlice {
  return {
    autoScaleUpstreamOfNode: (nodeId) => {
      const s = get();
      const solvedNodes = s.solverResult?.nodes;
      const activeScope = getScopeAtPath(s.graph, s.activeSubGraphPath);
      const targetPath = activeScope.nodes.some((n) => n.id === nodeId)
        ? s.activeSubGraphPath
        : findNodeScopePath(s.graph, nodeId)?.path ?? s.activeSubGraphPath;

      const nextGraph = updateScopeAtPath(s.graph, targetPath, (scope) => {
        const upstreamIds = collectUpstreamNodeIds(scope, nodeId);
        if (upstreamIds.size === 0) return scope;
        return {
          ...scope,
          nodes: scope.nodes.map((n) => {
            if (n.id === nodeId && n.kind === 'machine' && n.autoScale) {
              const solvedCount = solvedNodes?.[n.id]?.computedMachineCount;
              const bakedCount =
                solvedCount && solvedCount > 0
                  ? s.plannerConstraints.noUnderclocking
                    ? Math.max(1, Math.ceil(solvedCount - 1e-5))
                    : Math.round(solvedCount * 1000) / 1000
                  : n.machineCount || 1;
              return {
                ...n,
                autoScale: false,
                machineCount: bakedCount,
              };
            }
            if (!upstreamIds.has(n.id)) return n;
            if (n.kind === 'machine') {
              return {
                ...n,
                autoScale: true,
                machineCount: n.machineCount > 0 ? n.machineCount : 1,
              };
            }
            if (n.kind === 'source') {
              // Never touch resources locked to a fixed limit!
              if (n.locked) return n;
              return { ...n, autoSupply: true };
            }
            return n;
          }),
        };
      });
      if (nextGraph !== s.graph) {
        get().commitGraph(nextGraph);
      }
    },

    lockUpstreamAutoScaleOfNode: (nodeId) => {
      const s = get();
      const solvedNodes = s.solverResult?.nodes;
      const activeScope = getScopeAtPath(s.graph, s.activeSubGraphPath);
      const targetPath = activeScope.nodes.some((n) => n.id === nodeId)
        ? s.activeSubGraphPath
        : findNodeScopePath(s.graph, nodeId)?.path ?? s.activeSubGraphPath;

      const nextGraph = updateScopeAtPath(s.graph, targetPath, (scope) => {
        const upstreamIds = collectUpstreamNodeIds(scope, nodeId);
        if (upstreamIds.size === 0) return scope;
        return {
          ...scope,
          nodes: scope.nodes.map((n) => {
            if (!upstreamIds.has(n.id)) return n;
            if (n.kind === 'machine' && n.autoScale) {
              const solvedCount = solvedNodes?.[n.id]?.computedMachineCount;
              const bakedCount =
                solvedCount && solvedCount > 0
                  ? s.plannerConstraints.noUnderclocking
                    ? Math.max(1, Math.ceil(solvedCount - 1e-5))
                    : Math.round(solvedCount * 1000) / 1000
                  : n.machineCount || 1;
              return {
                ...n,
                autoScale: false,
                machineCount: bakedCount,
              };
            }
            if (n.kind === 'source' && n.autoSupply && !n.locked) {
              const solvedOut = solvedNodes?.[n.id]?.outputRates[n.itemId];
              return {
                ...n,
                autoSupply: false,
                ratePerMin:
                  solvedOut && solvedOut > 0
                    ? Math.round(solvedOut * 1000) / 1000
                    : n.ratePerMin,
              };
            }
            return n;
          }),
        };
      });
      if (nextGraph !== s.graph) {
        get().commitGraph(nextGraph);
      }
    },

    tidyLayoutActiveScope: (measuredDims) => {
      const s = get();
      const targetIds = s.selectedNodeIds.length >= 2 ? s.selectedNodeIds : undefined;
      get().updateActiveScope(
        (scope) =>
          tidyLayoutGraph(scope, {
            gridSize: s.canvasSettings.gridSize,
            snapToGrid: s.canvasSettings.snapToGrid,
            measuredDims,
            targetNodeIds: targetIds,
          }),
        true
      );
    },

    alignSelectedNodes: (mode, measuredDims) => {
      const s = get();
      if (s.selectedNodeIds.length < 2) return;
      get().updateActiveScope(
        (scope) =>
          alignNodesInScope(
            scope,
            s.selectedNodeIds,
            mode,
            s.canvasSettings.gridSize,
            s.canvasSettings.snapToGrid,
            measuredDims
          ),
        true
      );
    },

    autoLayoutActiveScope: () => {
      const gridSize = get().canvasSettings.gridSize;
      get().updateActiveScope((scope) => autoLayoutGraph(scope, gridSize), true);
    },

    copySelection: () => {
      const s = get();
      if (s.selectedNodeIds.length === 0) return;
      let targetScope = getScopeAtPath(s.graph, s.activeSubGraphPath);
      const idSet = new Set(s.selectedNodeIds);
      let nodes = targetScope.nodes.filter((n) => idSet.has(n.id));
      if (nodes.length === 0 && s.selectedNodeIds.length === 1) {
        const found = findNodeScopePath(s.graph, s.selectedNodeIds[0]);
        if (found) {
          targetScope = getScopeAtPath(s.graph, found.path);
          nodes = targetScope.nodes.filter((n) => idSet.has(n.id));
        }
      }
      const edges = targetScope.edges.filter((e) => idSet.has(e.source) && idSet.has(e.target));
      if (nodes.length > 0) {
        clipboardFragment = { nodes, edges };
      }
    },

    pasteClipboard: () => {
      if (!clipboardFragment || clipboardFragment.nodes.length === 0) return;
      const cloned = cloneFragmentWithFreshIds(clipboardFragment, 48);
      get().updateActiveScope(
        (scope) => ({
          nodes: [...scope.nodes, ...cloned.nodes],
          edges: [...scope.edges, ...cloned.edges],
        }),
        true
      );
      // Shift clipboard reference slightly so repeated pastes cascade nicely
      clipboardFragment = cloned;
      get().setSelectedNodeIds(cloned.nodes.map((n) => n.id));
    },

    duplicateSelection: () => {
      get().copySelection();
      get().pasteClipboard();
    },

    clearCanvas: () => {
      get().commitGraph({ nodes: [], edges: [] });
      set({ activeSubGraphPath: [], selectedNodeIds: [], selectedNodeId: null, selectedEdgeId: null });
    },

    resetToStarter: () => {
      const profile = get().profile;
      if (!profile) return;
      get().commitGraph(buildStarterGraph(profile));
      set({ activeSubGraphPath: [], selectedNodeIds: [], selectedNodeId: null, selectedEdgeId: null });
    },

    loadDeadlockDemo: () => {
      const profile = get().profile;
      if (!profile) return;
      const demo = buildDeadlockDemoGraph(profile);
      get().commitGraph(demo);
      set({ activeSubGraphPath: [], selectedNodeIds: [], selectedNodeId: null, selectedEdgeId: null });
    },
  };
}
