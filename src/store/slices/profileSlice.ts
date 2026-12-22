import type { ModLayer, ModLayerSummary, ModProfile, ModProfileId } from '../../types/profile';
import { mergeModLayers } from '../../utils/modLayers';
import { fetchLiveGameProfile, loadInGameSave } from '../../bridge/inGameBridge';
import { assetUrl } from '../../utils/assets';
import { getMaxProfileTier } from '../../utils/search';
import { DEFAULT_GAME_RULES } from '../../types/gameRules';
import { applyGameRulesToProfile, sanitizeGameRules } from '../../utils/gameRules';
import {
  DEFAULT_PLANNER_CONSTRAINTS,
  sanitizePlannerConstraints,
} from '../../types/plannerConstraints';
import {
  loadAutosave,
  loadEnabledModLayerIds,
  loadGameRules,
  loadPlannerConstraints,
  loadSavedProfileId,
  saveActiveProfileId,
  saveEnabledModLayerIds,
  saveGameRules,
  savePlannerConstraints,
} from '../persistence';
import { buildStarterGraph } from '../starterGraphs';
import type {
  ColorMode,
  ProfileSlice,
  StoreGet,
  StoreSet,
  StoreSliceContext,
} from '../types';

const profileCache = new Map<ModProfileId, ModProfile>();
const modLayerCatalogCache: { value: ModLayerSummary[] | null } = { value: null };
const modLayerCache = new Map<string, ModLayer>();
let profileLoadSeq = 0;

/** Catalog of toggleable Additional Mod layers (/mods/index.json). Missing catalog = no layers. */
export async function fetchModLayerCatalog(): Promise<ModLayerSummary[]> {
  if (modLayerCatalogCache.value) return modLayerCatalogCache.value;
  try {
    const resp = await fetch(assetUrl('mods/index.json'));
    if (!resp.ok) return [];
    const data = (await resp.json()) as { layers?: ModLayerSummary[] };
    const layers = Array.isArray(data.layers) ? data.layers : [];
    modLayerCatalogCache.value = layers;
    return layers;
  } catch {
    return [];
  }
}

/** Load one Additional Mod layer data file (/mods/<id>/layer.json). */
export async function fetchModLayer(id: string): Promise<ModLayer | null> {
  const cached = modLayerCache.get(id);
  if (cached) return cached;
  try {
    const resp = await fetch(assetUrl(`mods/${id}/layer.json`));
    if (!resp.ok) return null;
    const data = (await resp.json()) as ModLayer;
    for (const item of Object.values(data.items)) item.icon = assetUrl(item.icon);
    for (const machine of Object.values(data.machines)) machine.icon = assetUrl(machine.icon);
    modLayerCache.set(id, data);
    return data;
  } catch {
    return null;
  }
}

export async function fetchModProfile(id: ModProfileId): Promise<ModProfile> {
  if (id === 'live') {
    // Always fetch fresh live game state (newly unlocked milestones / alternates / mods)
    return fetchLiveGameProfile();
  }
  const cached = profileCache.get(id);
  if (cached) return cached;
  const resp = await fetch(assetUrl(`profiles/${id}/profile.json`));
  if (!resp.ok) {
    throw new Error(`Failed to load profile "${id}" (HTTP ${resp.status})`);
  }
  const data = (await resp.json()) as ModProfile;
  // Normalize all icon paths against Vite BASE_URL once at load time (zero UI branching!)
  for (const item of Object.values(data.items)) {
    item.icon = assetUrl(item.icon);
  }
  for (const machine of Object.values(data.machines)) {
    machine.icon = assetUrl(machine.icon);
  }
  profileCache.set(id, data);
  return data;
}

const DARK_PALETTE = {
  bg: '#0e1219',
  surface: '#161b24',
  surfaceAlt: '#1e2532',
  border: '#2d3748',
  text: '#f1f5f9',
  textMuted: '#94a3b8',
};

const LIGHT_PALETTE = {
  bg: '#eef2f6',
  surface: '#ffffff',
  surfaceAlt: '#f8fafc',
  border: '#cbd5e1',
  text: '#0f172a',
  textMuted: '#475569',
};

export function applyProfileTheme(profile: ModProfile | null, colorMode: ColorMode) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.colorMode = colorMode;
  const pal = colorMode === 'light' ? LIGHT_PALETTE : DARK_PALETTE;
  root.style.setProperty('--theme-primary', profile?.theme.primary ?? '#f97316');
  root.style.setProperty('--theme-accent', profile?.theme.accent ?? '#38bdf8');
  root.style.setProperty('--theme-bg', pal.bg);
  root.style.setProperty('--theme-surface', pal.surface);
  root.style.setProperty('--theme-surface-alt', pal.surfaceAlt);
  root.style.setProperty('--theme-border', pal.border);
  root.style.setProperty('--theme-text', pal.text);
  root.style.setProperty('--theme-text-muted', pal.textMuted);
  root.style.setProperty('--theme-font-display', "'Inter', system-ui, sans-serif");
}

export function createProfileSlice(
  set: StoreSet,
  get: StoreGet,
  ctx: StoreSliceContext
): ProfileSlice {
  return {
    profileId: loadSavedProfileId(),
    rawBaseProfile: null,
    baseProfile: null,
    profile: null,
    profileLoading: false,
    profileError: null,
    modLayerCatalog: [],
    enabledModLayerIds: [],
    modLayerError: null,
    gameRules: loadGameRules(),
    plannerConstraints: loadPlannerConstraints(),
    selectedBeltTierId: 'belt_mk5',
    selectedPipeTierId: 'pipe_mk2',
    maxUnlockedTier: 9,
    allowAlternates: true,

    loadProfile: async (id, resetGraph = true, layerIds) => {
      const myLoadSeq = ++profileLoadSeq;
      saveActiveProfileId(id);
      set({ profileId: id, profileLoading: true, profileError: null });
      try {
        const fetchedBase = await fetchModProfile(id);
        if (myLoadSeq !== profileLoadSeq) return;
        const saved = resetGraph
          ? (id === 'live' ? (await loadInGameSave()) ?? loadAutosave(id) : loadAutosave(id))
          : null;
        if (myLoadSeq !== profileLoadSeq) return;
        const catalog = id === 'live' ? [] : await fetchModLayerCatalog();
        if (myLoadSeq !== profileLoadSeq) return;
        const rawRequested = layerIds ?? saved?.modLayerIds ?? loadEnabledModLayerIds(id);
        const requestedLayers = Array.from(
          new Set(rawRequested.filter((lid) => catalog.some((l) => l.id === lid)))
        );
        const layers = (
          await Promise.all(requestedLayers.map((lid) => fetchModLayer(lid)))
        ).filter((l): l is ModLayer => l !== null);
        if (myLoadSeq !== profileLoadSeq) return;
        const merged =
          id === 'live' ? { profile: fetchedBase, error: null } : mergeModLayers(fetchedBase, layers);
        const activeBase = merged.profile ?? fetchedBase;
        const enabledLayers = merged.profile
          ? requestedLayers.filter((lid) => layers.some((l) => l.id === lid))
          : [];
        if (id !== 'live' && layerIds !== undefined) {
          saveEnabledModLayerIds(id, enabledLayers);
        }
        const resolvedRules = saved?.gameRules ? sanitizeGameRules(saved.gameRules) : get().gameRules;
        const profile = applyGameRulesToProfile(activeBase, resolvedRules);
        applyProfileTheme(profile, get().colorMode);
        const defaultBelt =
          profile.logistics.belts[profile.logistics.belts.length - 1]?.id ?? 'belt_mk5';
        const defaultPipe =
          profile.logistics.pipes[profile.logistics.pipes.length - 1]?.id ?? 'pipe_mk2';
        const nextGraph = resetGraph ? (saved?.graph ?? buildStarterGraph(profile)) : get().graph;
        const maxProfileTier = getMaxProfileTier(profile);
        const liveTier = fetchedBase.liveMeta?.unlockedTier;
        const resolvedMaxTier =
          saved?.maxUnlockedTier !== undefined
            ? Math.min(saved.maxUnlockedTier, maxProfileTier)
            : liveTier !== undefined
              ? Math.min(liveTier, maxProfileTier)
              : maxProfileTier;

        set({
          profileId: id,
          rawBaseProfile: fetchedBase,
          baseProfile: activeBase,
          profile,
          modLayerCatalog: catalog,
          enabledModLayerIds: enabledLayers,
          modLayerError: merged.error,
          gameRules: resolvedRules,
          profileLoading: false,
          selectedBeltTierId: saved?.selectedBeltTierId ?? defaultBelt,
          selectedPipeTierId: saved?.selectedPipeTierId ?? defaultPipe,
          maxUnlockedTier: resolvedMaxTier,
          ...(saved?.allowAlternates !== undefined ? { allowAlternates: saved.allowAlternates } : {}),
          ...(saved?.name ? { factoryName: saved.name } : {}),
          activeSubGraphPath: [],
          selectedNodeIds: [],
          selectedNodeId: null,
          selectedEdgeId: null,
          ...(resetGraph ? { graph: nextGraph, past: [], future: [] } : {}),
        });
        ctx.scheduleSolve();
      } catch (err) {
        if (myLoadSeq !== profileLoadSeq) return;
        set({
          profileLoading: false,
          profileError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    setEnabledModLayerIds: async (ids) => {
      const targetProfileId = get().profileId;
      if (targetProfileId === 'live') return;
      const rawBase = get().rawBaseProfile ?? get().baseProfile;
      if (!rawBase) return;
      const myLoadSeq = ++profileLoadSeq;
      const catalog =
        get().modLayerCatalog.length > 0 ? get().modLayerCatalog : await fetchModLayerCatalog();
      if (myLoadSeq !== profileLoadSeq || get().profileId !== targetProfileId) return;
      const valid = Array.from(new Set(ids.filter((lid) => catalog.some((l) => l.id === lid))));
      const fetched = await Promise.all(
        valid.map(async (lid) => ({ lid, layer: await fetchModLayer(lid) }))
      );
      if (myLoadSeq !== profileLoadSeq || get().profileId !== targetProfileId) return;
      const missing = fetched.find((f) => f.layer === null);
      if (missing) {
        set({ modLayerError: `Failed to load mod layer "${missing.lid}".` });
        return;
      }
      const layers = fetched.map((f) => f.layer as ModLayer);
      const merged = mergeModLayers(rawBase, layers);
      if (!merged.profile) {
        set({ modLayerError: merged.error });
        return;
      }
      saveEnabledModLayerIds(targetProfileId, valid);
      const profile = applyGameRulesToProfile(merged.profile, get().gameRules);
      set({
        modLayerCatalog: catalog,
        enabledModLayerIds: valid,
        modLayerError: null,
        baseProfile: merged.profile,
        profile,
      });
      ctx.scheduleSolve();
    },

    updateGameRules: (patch) => {
      const next = sanitizeGameRules({ ...get().gameRules, ...patch });
      saveGameRules(next);
      const base = get().baseProfile;
      set({
        gameRules: next,
        ...(base ? { profile: applyGameRulesToProfile(base, next) } : {}),
      });
      ctx.scheduleSolve();
    },

    resetGameRules: () => {
      get().updateGameRules({ ...DEFAULT_GAME_RULES });
    },

    updatePlannerConstraints: (patch) => {
      const next = sanitizePlannerConstraints({ ...get().plannerConstraints, ...patch });
      savePlannerConstraints(next);
      set({ plannerConstraints: next });
      ctx.scheduleSolve();
    },

    resetPlannerConstraints: () => {
      get().updatePlannerConstraints({ ...DEFAULT_PLANNER_CONSTRAINTS });
    },

    setSelectedBeltTierId: (tierId) => {
      set({ selectedBeltTierId: tierId });
      ctx.scheduleSolve();
    },

    setSelectedPipeTierId: (tierId) => {
      set({ selectedPipeTierId: tierId });
      ctx.scheduleSolve();
    },

    setMaxUnlockedTier: (tier) => set({ maxUnlockedTier: tier }),
    setAllowAlternates: (allow) => set({ allowAlternates: allow }),
  };
}
