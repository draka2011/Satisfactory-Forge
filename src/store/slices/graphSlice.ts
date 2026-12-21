import {
  getDominantPurity,
  sanitizePurityCounts,
  type FactoryNode,
  type MachineNode,
} from '../../types/graph';
import { machineSupportsPurity, profileSupportsRateSplitter } from '../../types/profile';
import { applyInsertOverflowSink, applyInsertPriorityMerger } from '../../solver/fixes';
import { clampOverclock } from '../../utils/effectiveMachine';
import {
  findEdgeScopePath,
  findNodeScopePath,
  genId,
  getScopeAtPath,
  sanitizeSubGraphPath,
  updateScopeAtPath,
} from '../graphOps';
import { pushRedoSnapshot, pushUndoSnapshot } from '../history';
import type {
  GraphSlice,
  StoreGet,
  StoreSet,
  StoreSliceContext,
} from '../types';

export function createGraphSlice(
  set: StoreSet,
  get: StoreGet,
  ctx: StoreSliceContext
): GraphSlice {
  return {
    graph: { nodes: [], edges: [] },
    past: [],
    future: [],

    commitGraph: (nextGraph) => {
      const current = get().graph;
      if (nextGraph === current) return;
      set((s) => ({
        past: pushUndoSnapshot(s.past, s.graph, nextGraph),
        graph: nextGraph,
        future: [],
      }));
      ctx.scheduleSolve();
    },

    updateActiveScope: (updater, recordHistory = true) => {
      const s = get();
      const nextGraph = updateScopeAtPath(s.graph, s.activeSubGraphPath, updater);
      if (nextGraph === s.graph) return;
      if (recordHistory) {
        set({
          past: pushUndoSnapshot(s.past, s.graph, nextGraph),
          graph: nextGraph,
          future: [],
        });
      } else {
        set({ graph: nextGraph });
      }
      ctx.scheduleSolve();
    },

    moveNodesInActiveScope: (positions, commitHistoryFrom) => {
      if (positions.size === 0 && !commitHistoryFrom) return;
      const s = get();
      const nextGraph =
        positions.size > 0
          ? updateScopeAtPath(s.graph, s.activeSubGraphPath, (scope) => ({
              ...scope,
              nodes: scope.nodes.map((n) =>
                positions.has(n.id) ? { ...n, position: positions.get(n.id)! } : n
              ),
            }))
          : s.graph;

      if (commitHistoryFrom) {
        const nextPast = pushUndoSnapshot(s.past, commitHistoryFrom, nextGraph);
        set({
          past: nextPast,
          graph: nextGraph,
          future: nextPast !== s.past ? [] : s.future,
        });
        ctx.scheduleAutosave();
      } else {
        set({ graph: nextGraph });
      }
    },

    addNode: (node) => {
      if (node.kind === 'rate_splitter' && !profileSupportsRateSplitter(get().profile)) {
        return;
      }
      get().updateActiveScope(
        (scope) => ({
          ...scope,
          nodes: [...scope.nodes, node],
        }),
        true
      );
      set({ selectedNodeIds: [node.id], selectedNodeId: node.id, selectedEdgeId: null });
    },

    addMachineByRecipe: (recipeId, position, purity) => {
      const scope = getScopeAtPath(get().graph, get().activeSubGraphPath);
      const offset = (scope.nodes.length % 6) * 40;
      const node: MachineNode = {
        id: genId('machine'),
        kind: 'machine',
        recipeId,
        machineCount: 1,
        overclock: 1.0,
        somersloops: 0,
        ...(purity ? { purity } : {}),
        position: position ?? { x: 260 + offset, y: 120 + offset },
      };
      get().addNode(node);
    },

    updateNode: (nodeId, patch) => {
      const s = get();
      const profile = s.profile;
      const activeScope = getScopeAtPath(s.graph, s.activeSubGraphPath);
      const targetPath = activeScope.nodes.some((n) => n.id === nodeId)
        ? s.activeSubGraphPath
        : findNodeScopePath(s.graph, nodeId)?.path ?? s.activeSubGraphPath;

      const nextGraph = updateScopeAtPath(s.graph, targetPath, (scope) => {
        const target = scope.nodes.find((n) => n.id === nodeId);
        if (!target) return scope;

        let extraNodePatch: Record<string, unknown> = {};
        let nextEdges = scope.edges;

        // 1. SourceNode itemId change -> sync outgoing edges & stable handle
        const newSourceItemId =
          target.kind === 'source' && 'itemId' in patch && typeof patch.itemId === 'string'
            ? patch.itemId
            : null;
        if (newSourceItemId) {
          nextEdges = nextEdges.map((e) =>
            e.source === nodeId
              ? { ...e, itemId: newSourceItemId, sourceHandle: 'out-source' }
              : e
          );
        }

        // 2. MachineNode recipeId change -> keep compatible port handles and prune orphaned item belts
        const newRecipeId =
          target.kind === 'machine' && 'recipeId' in patch && typeof patch.recipeId === 'string'
            ? patch.recipeId
            : null;
        if (newRecipeId && profile?.recipes[newRecipeId]) {
          const nextRec = profile.recipes[newRecipeId];
          const nextMach = profile.machines[nextRec.machineId];
          if (!machineSupportsPurity(nextMach)) {
            extraNodePatch = { ...extraNodePatch, purityCounts: undefined };
          }
          const validInputs = new Set(nextRec.inputs.map((i) => i.itemId));
          const validOutputs = new Set(nextRec.outputs.map((o) => o.itemId));
          nextEdges = nextEdges
            .filter((e) => {
              if (e.target === nodeId && !validInputs.has(e.itemId)) return false;
              if (e.source === nodeId && !validOutputs.has(e.itemId)) return false;
              return true;
            })
            .map((e) => {
              if (e.target === nodeId) return { ...e, targetHandle: `in-${e.itemId}` };
              if (e.source === nodeId) return { ...e, sourceHandle: `out-${e.itemId}` };
              return e;
            });
        }

        // 3. Logistics kind conversion -> remap sourceHandle / targetHandle & priority so XYFlow never orphans belts
        const newKind = 'kind' in patch && typeof patch.kind === 'string' ? patch.kind : null;
        if (newKind === 'rate_splitter' && !profileSupportsRateSplitter(profile)) {
          return scope;
        }
        if (newKind && newKind !== target.kind) {
          if (newKind === 'priority_splitter') {
            let outIdx = 0;
            let firstEdgeId: string | undefined;
            nextEdges = nextEdges.map((e) => {
              if (e.target === nodeId) return { ...e, targetHandle: 'in-0' };
              if (e.source !== nodeId) return e;
              const isPri = outIdx++ === 0;
              if (isPri) firstEdgeId = e.id;
              return {
                ...e,
                sourceHandle: isPri ? 'out-priority' : 'out-overflow',
                priority: isPri ? ('primary' as const) : ('secondary' as const),
              };
            });
            extraNodePatch = { priorityEdgeId: firstEdgeId };
          } else if (newKind === 'splitter' || newKind === 'rate_splitter') {
            let outIdx = 0;
            nextEdges = nextEdges.map((e) => {
              if (e.target === nodeId) return { ...e, targetHandle: 'in-0' };
              if (e.source !== nodeId) return e;
              const port = `out-${Math.min(2, outIdx++)}`;
              const { priority: _p, ...rest } = e;
              return { ...rest, sourceHandle: port };
            });
            extraNodePatch = { priorityEdgeId: undefined };
          } else if (newKind === 'priority_merger') {
            let inIdx = 0;
            let firstEdgeId: string | undefined;
            nextEdges = nextEdges.map((e) => {
              if (e.source === nodeId) return { ...e, sourceHandle: 'out-0' };
              if (e.target !== nodeId) return e;
              const isPri = inIdx++ === 0;
              if (isPri) firstEdgeId = e.id;
              return {
                ...e,
                targetHandle: isPri ? 'in-priority' : 'in-secondary',
                priority: isPri ? ('primary' as const) : ('secondary' as const),
              };
            });
            extraNodePatch = { priorityEdgeId: firstEdgeId };
          } else if (newKind === 'merger') {
            let inIdx = 0;
            nextEdges = nextEdges.map((e) => {
              if (e.source === nodeId) return { ...e, sourceHandle: 'out-0' };
              if (e.target !== nodeId) return e;
              const port = `in-${Math.min(2, inIdx++)}`;
              const { priority: _p, ...rest } = e;
              return { ...rest, targetHandle: port };
            });
            extraNodePatch = { priorityEdgeId: undefined };
          }
        }

        // 4. Enforce active Clock, Somersloop & Mixed-Purity Cluster invariants on MachineNode updates
        const sanitizedPatch: Partial<FactoryNode> = { ...patch };
        if (target.kind === 'machine') {
          const mPatch = sanitizedPatch as Partial<MachineNode>;
          if (mPatch.overclock !== undefined) {
            mPatch.overclock = clampOverclock(mPatch.overclock, s.plannerConstraints);
          }
          if (mPatch.somersloops !== undefined && s.plannerConstraints.noSomersloops) {
            mPatch.somersloops = 0;
          }
          if ('purityCounts' in mPatch) {
            const clean = sanitizePurityCounts(mPatch.purityCounts);
            mPatch.purityCounts = clean;
            if (clean) {
              mPatch.machineCount = clean.impure + clean.normal + clean.pure;
              mPatch.purity = getDominantPurity(clean);
              mPatch.autoScale = false;
            }
          } else if (mPatch.autoScale === true) {
            mPatch.purityCounts = undefined;
          }
        }

        return {
          nodes: scope.nodes.map((n) =>
            n.id === nodeId ? ({ ...n, ...extraNodePatch, ...sanitizedPatch } as FactoryNode) : n
          ),
          edges: nextEdges,
        };
      });
      if (nextGraph !== s.graph) {
        get().commitGraph(nextGraph);
      }
    },

    deleteNode: (nodeId) => {
      get().deleteNodes([nodeId]);
    },

    deleteNodes: (nodeIds) => {
      const idSet = new Set(nodeIds);
      if (idSet.size === 0) return;
      const s = get();

      // Group target nodeIds by their actual containing scope path (supports deleting Outpost nodes from Full Factory Layout View)
      const activeScope = getScopeAtPath(s.graph, s.activeSubGraphPath);
      const activeNodeIds = new Set(activeScope.nodes.map((n) => n.id));
      const idsByPath = new Map<string, { path: string[]; ids: Set<string> }>();
      const addToPathGroup = (path: string[], id: string) => {
        const key = path.join('/');
        let grp = idsByPath.get(key);
        if (!grp) {
          grp = { path, ids: new Set() };
          idsByPath.set(key, grp);
        }
        grp.ids.add(id);
      };

      for (const id of idSet) {
        if (activeNodeIds.has(id)) {
          addToPathGroup(s.activeSubGraphPath, id);
        } else {
          const found = findNodeScopePath(s.graph, id);
          if (found) addToPathGroup(found.path, id);
        }
      }

      let nextGraph = s.graph;
      for (const { path, ids } of idsByPath.values()) {
        nextGraph = updateScopeAtPath(nextGraph, path, (scope) => ({
          nodes: scope.nodes.filter((n) => !ids.has(n.id)),
          edges: scope.edges.filter((e) => !ids.has(e.source) && !ids.has(e.target)),
        }));

        // If deleting internal nodes inside an Outpost, also prune dangling boundary ports on parent SubGraphNode
        if (path.length > 0) {
          const parentPath = path.slice(0, -1);
          const currentSgId = path[path.length - 1];
          nextGraph = updateScopeAtPath(nextGraph, parentPath, (parentScope) => {
            const removedPortIds = new Set<string>();
            const nodes = parentScope.nodes.map((n) => {
              if (n.kind !== 'subgraph' || n.id !== currentSgId) return n;
              const inputPorts = n.inputPorts.filter((p) => {
                if (ids.has(p.internalNodeId)) {
                  removedPortIds.add(p.id);
                  return false;
                }
                return true;
              });
              const outputPorts = n.outputPorts.filter((p) => {
                if (ids.has(p.internalNodeId)) {
                  removedPortIds.add(p.id);
                  return false;
                }
                return true;
              });
              return { ...n, inputPorts, outputPorts };
            });
            const edges =
              removedPortIds.size > 0
                ? parentScope.edges.filter(
                    (e) =>
                      !(e.target === currentSgId && e.targetHandle && removedPortIds.has(e.targetHandle)) &&
                      !(e.source === currentSgId && e.sourceHandle && removedPortIds.has(e.sourceHandle))
                  )
                : parentScope.edges;
            return { nodes, edges };
          });
        }
      }

      get().commitGraph(nextGraph);
      set((cur) => {
        const remaining = cur.selectedNodeIds.filter((id) => !idSet.has(id));
        return {
          selectedNodeIds: remaining,
          selectedNodeId: remaining.length === 1 ? remaining[0] : null,
        };
      });
    },

    addEdge: (edge) => {
      if (edge.source === edge.target && edge.sourceHandle === edge.targetHandle) return;
      get().updateActiveScope(
        (scope) => ({
          ...scope,
          edges: [...scope.edges, edge],
        }),
        true
      );
    },

    updateEdge: (edgeId, patch) => {
      const s = get();
      const activeScope = getScopeAtPath(s.graph, s.activeSubGraphPath);
      const targetPath = activeScope.edges.some((e) => e.id === edgeId)
        ? s.activeSubGraphPath
        : findEdgeScopePath(s.graph, edgeId)?.path ?? s.activeSubGraphPath;
      const nextGraph = updateScopeAtPath(s.graph, targetPath, (scope) => ({
        ...scope,
        edges: scope.edges.map((e) => (e.id === edgeId ? { ...e, ...patch } : e)),
      }));
      get().commitGraph(nextGraph);
    },

    deleteEdge: (edgeId) => {
      const s = get();
      const activeScope = getScopeAtPath(s.graph, s.activeSubGraphPath);
      const targetPath = activeScope.edges.some((e) => e.id === edgeId)
        ? s.activeSubGraphPath
        : findEdgeScopePath(s.graph, edgeId)?.path ?? s.activeSubGraphPath;
      const nextGraph = updateScopeAtPath(s.graph, targetPath, (scope) => ({
        ...scope,
        edges: scope.edges.filter((e) => e.id !== edgeId),
      }));
      get().commitGraph(nextGraph);
      if (get().selectedEdgeId === edgeId) {
        set({ selectedEdgeId: null });
      }
    },

    applyDiagnosticFix: (action, targetEdgeId, itemId, targetNodeId) => {
      const current = get().graph;
      const next =
        action === 'INSERT_PRIORITY_MERGER'
          ? applyInsertPriorityMerger(current, targetEdgeId, targetNodeId)
          : applyInsertOverflowSink(current, targetEdgeId, itemId, targetNodeId);
      get().commitGraph(next);
      set({ selectedEdgeId: null });
    },

    undo: () => {
      const { past, graph, future, activeSubGraphPath } = get();
      if (past.length === 0) return;
      const previous = past[past.length - 1];
      set({
        past: past.slice(0, -1),
        graph: previous,
        future: pushRedoSnapshot(future, graph),
        activeSubGraphPath: sanitizeSubGraphPath(previous, activeSubGraphPath),
        selectedNodeIds: [],
        selectedNodeId: null,
        selectedEdgeId: null,
      });
      ctx.scheduleSolve();
    },

    redo: () => {
      const { past, graph, future, activeSubGraphPath } = get();
      if (future.length === 0) return;
      const next = future[0];
      set({
        past: pushUndoSnapshot(past, graph, next),
        graph: next,
        future: future.slice(1),
        activeSubGraphPath: sanitizeSubGraphPath(next, activeSubGraphPath),
        selectedNodeIds: [],
        selectedNodeId: null,
        selectedEdgeId: null,
      });
      ctx.scheduleSolve();
    },
  };
}
