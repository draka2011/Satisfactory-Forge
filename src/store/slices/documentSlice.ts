import { SAVE_SCHEMA_VERSION } from '../../types/graph';
import type { ModProfileId } from '../../types/profile';
import { getMaxProfileTier } from '../../utils/search';
import { parseSfmdToFactoryGraph } from '../../utils/sfmdImporter';
import { applyGameRulesToProfile, sanitizeGameRules } from '../../utils/gameRules';
import {
  sanitizePlannerConstraints,
  type PlannerConstraints,
} from '../../types/plannerConstraints';
import { pushUndoSnapshot } from '../history';
import {
  VALID_PROFILE_IDS,
  saveGameRules,
  savePlannerConstraints,
} from '../persistence';
import type {
  DocumentSlice,
  StoreGet,
  StoreSet,
  StoreSliceContext,
} from '../types';

export function createDocumentSlice(
  set: StoreSet,
  get: StoreGet,
  ctx: StoreSliceContext
): DocumentSlice {
  return {
    factoryName: 'Untitled Factory',
    solverResult: null,
    solving: false,

    setFactoryName: (name) => set({ factoryName: name }),

    exportDocument: () => {
      const s = get();
      return {
        schemaVersion: SAVE_SCHEMA_VERSION,
        profileId: s.profileId,
        name: s.factoryName,
        savedAt: new Date().toISOString(),
        selectedBeltTierId: s.selectedBeltTierId,
        selectedPipeTierId: s.selectedPipeTierId,
        maxUnlockedTier: s.maxUnlockedTier,
        allowAlternates: s.allowAlternates,
        gameRules: s.gameRules,
        plannerConstraints: s.plannerConstraints,
        ...(s.enabledModLayerIds.length > 0 ? { modLayerIds: s.enabledModLayerIds } : {}),
        graph: s.graph,
      };
    },

    importDocument: async (doc) => {
      if (
        !doc ||
        typeof doc !== 'object' ||
        !doc.graph ||
        !Array.isArray(doc.graph.nodes) ||
        !Array.isArray(doc.graph.edges) ||
        !doc.profileId
      ) {
        throw new Error('Invalid factory save document format.');
      }
      const rawId = String(doc.profileId) === 'sf_plus_pep' ? 'sf_plus' : String(doc.profileId);
      if (!(VALID_PROFILE_IDS as readonly string[]).includes(rawId)) {
        throw new Error(`Unsupported profileId "${String(doc.profileId)}" in save document.`);
      }
      const targetProfileId = rawId as ModProfileId;
      const wantedLayers = Array.isArray(doc.modLayerIds)
        ? doc.modLayerIds.filter((v): v is string => typeof v === 'string')
        : [];
      const currentLayers = get().enabledModLayerIds;
      const sameLayers =
        wantedLayers.length === currentLayers.length &&
        wantedLayers.every((lid) => currentLayers.includes(lid));
      if (targetProfileId !== get().profileId || !get().profile || !sameLayers) {
        await get().loadProfile(targetProfileId, false, wantedLayers);
        if (get().profileError || !get().profile) {
          throw new Error(get().profileError ?? `Failed to load profile "${targetProfileId}".`);
        }
      }
      const loadedBase = get().baseProfile;
      const importedRules = doc.gameRules ? sanitizeGameRules(doc.gameRules) : get().gameRules;
      if (doc.gameRules) saveGameRules(importedRules);
      // Planner Constraints: explicit field, or legacy fields saved inside gameRules by v1.2 builds
      const constraintSource = doc.plannerConstraints ?? (doc.gameRules as Partial<PlannerConstraints> | undefined);
      const importedConstraints = constraintSource
        ? sanitizePlannerConstraints(constraintSource)
        : get().plannerConstraints;
      if (constraintSource) savePlannerConstraints(importedConstraints);
      const loadedProfile = loadedBase
        ? applyGameRulesToProfile(loadedBase, importedRules)
        : get().profile;
      const maxProfileTier = loadedProfile ? getMaxProfileTier(loadedProfile) : 9;
      set((s) => ({
        factoryName: doc.name || 'Imported Factory',
        graph: doc.graph,
        ...(loadedProfile ? { profile: loadedProfile } : {}),
        gameRules: importedRules,
        plannerConstraints: importedConstraints,
        past: pushUndoSnapshot(s.past, s.graph, doc.graph),
        future: [],
        activeSubGraphPath: [],
        selectedNodeIds: [],
        selectedNodeId: null,
        selectedEdgeId: null,
        selectedBeltTierId: doc.selectedBeltTierId ?? s.selectedBeltTierId,
        selectedPipeTierId: doc.selectedPipeTierId ?? s.selectedPipeTierId,
        maxUnlockedTier: Math.min(doc.maxUnlockedTier ?? maxProfileTier, maxProfileTier),
        allowAlternates: doc.allowAlternates ?? s.allowAlternates,
      }));
      ctx.scheduleSolve();
    },

    importSfmdDocument: (doc, name) => {
      const baseProfile = get().baseProfile ?? get().profile;
      if (!baseProfile) {
        throw new Error('Wait for the active profile to finish loading before importing an .sfmd file.');
      }
      const res = parseSfmdToFactoryGraph(doc, get().profile ?? baseProfile);
      set((s) => ({
        factoryName: name ? name.replace(/\.sfmd$/i, '') : 'Imported Modeler Factory',
        graph: res.graph,
        past: pushUndoSnapshot(s.past, s.graph, res.graph),
        future: [],
        activeSubGraphPath: [],
        selectedNodeIds: [],
        selectedNodeId: null,
        selectedEdgeId: null,
      }));
      if (res.suggestedConnectionStyle || res.suggestedGridSize !== undefined) {
        get().updateCanvasSettings({
          ...(res.suggestedConnectionStyle ? { connectionStyle: res.suggestedConnectionStyle } : {}),
          ...(res.suggestedGridSize !== undefined ? { gridSize: res.suggestedGridSize } : {}),
        });
      }
      if (res.suggestedGameRules) {
        get().updateGameRules(res.suggestedGameRules);
      }
      ctx.scheduleSolve();
      return res;
    },

    runSolve: () => {
      ctx.scheduleSolve();
    },
  };
}
