import { create } from 'zustand';
import { solverClient } from '../solver/workerClient';
import { saveAutosave } from './persistence';
import { createCanvasOpsSlice } from './slices/canvasOpsSlice';
import { createDocumentSlice } from './slices/documentSlice';
import { createGraphSlice } from './slices/graphSlice';
import { createProfileSlice } from './slices/profileSlice';
import { createSubGraphSlice } from './slices/subGraphSlice';
import { createUiSlice } from './slices/uiSlice';
import type { FactoryStoreState, StoreSliceContext } from './types';

export type {
  ActiveView,
  CanvasSettings,
  ColorMode,
  ConnectionStyle,
  FactoryState,
  FactoryStoreState,
  GridStyle,
  SettingsTabId,
} from './types';

export { applyProfileTheme, fetchModProfile } from './slices/profileSlice';

export {
  cloneFragmentWithFreshIds,
  collectDownstreamNodeIds,
  collectUpstreamNodeIds,
  findEdgeScopePath,
  findNodeScopePath,
  genId,
  getBreadcrumbLabels,
  getScopeAtPath,
  updateScopeAtPath,
} from './graphOps';

export { buildDeadlockDemoGraph, buildStarterGraph } from './starterGraphs';

let solveTimer: ReturnType<typeof setTimeout> | null = null;
let autosaveTimer: ReturnType<typeof setTimeout> | null = null;
let solveSeq = 0;

export const useFactoryStore = create<FactoryStoreState>((set, get) => {
  const scheduleAutosave = () => {
    if (autosaveTimer) clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => {
      const state = get();
      if (!state.profile) return;
      saveAutosave(state.exportDocument());
    }, 300);
  };

  const scheduleSolve = () => {
    scheduleAutosave();
    if (solveTimer) clearTimeout(solveTimer);
    solveTimer = setTimeout(async () => {
      const state = get();
      if (!state.profile) return;
      const mySeq = ++solveSeq;
      set({ solving: true });
      try {
        const res = await solverClient.solve(state.graph, state.profile, {
          selectedBeltTierId: state.selectedBeltTierId,
          selectedPipeTierId: state.selectedPipeTierId,
          constraints: state.plannerConstraints,
        });
        if (mySeq === solveSeq) {
          set({ solverResult: res, solving: false });
        }
      } catch (err) {
        if (mySeq === solveSeq) {
          set({
            solving: false,
            solverResult: {
              solveTimeMs: 0,
              status: 'error',
              error: err instanceof Error ? err.message : String(err),
              nodes: {},
              edges: {},
              sccs: [],
              power: {
                consumedMinMW: 0,
                consumedAvgMW: 0,
                consumedMaxMW: 0,
                generatedMW: 0,
                powerBoostPercent: 0,
                boostedGeneratedMW: 0,
                boilerGeneratedMW: 0,
                netAvgMW: 0,
                totalSomersloops: 0,
                totalPowerShards: 0,
              },
              bom: [],
              machineSummary: [],
              factoryIO: { inputs: [], outputs: [], missingInputs: [] },
              sinkPointsPerMin: 0,
              diagnosticsByEdge: {},
            },
          });
        }
      }
    }, 35);
  };

  const ctx: StoreSliceContext = { scheduleSolve, scheduleAutosave };

  return {
    ...createProfileSlice(set, get, ctx),
    ...createUiSlice(set, get),
    ...createSubGraphSlice(set, get),
    ...createGraphSlice(set, get, ctx),
    ...createCanvasOpsSlice(set, get),
    ...createDocumentSlice(set, get, ctx),
  };
});
