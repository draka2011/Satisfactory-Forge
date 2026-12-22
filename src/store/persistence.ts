import { isInGameMod, saveInGameDocument } from '../bridge/inGameBridge';
import type { SavedFactoryDocument } from '../types/graph';
import type { ModProfileId } from '../types/profile';
import { getCookie, setCookie } from '../utils/cookies';
import { DEFAULT_LAYOUT_OPTIONS, type LayoutOptions } from '../layout/types';
import { DEFAULT_GAME_RULES, type GameRulesSettings } from '../types/gameRules';
import { sanitizeGameRules } from '../utils/gameRules';
import {
  DEFAULT_PLANNER_CONSTRAINTS,
  sanitizePlannerConstraints,
  type PlannerConstraints,
} from '../types/plannerConstraints';
import type { ActiveView, CanvasSettings, ColorMode, ConnectionStyle } from './types';

export const MAX_HISTORY = 50;
export const AUTOSAVE_PREFIX = 'sf_forge_autosave_v1_';
export const COLOR_MODE_KEY = 'sf_forge_color_mode';
export const PANES_STATE_KEY = 'sf_forge_panes_v1';
export const CANVAS_SETTINGS_KEY = 'sf_forge_canvas_settings_v2';
export const LEGACY_CANVAS_SETTINGS_KEY = 'sf_forge_canvas_settings_v1';
export const LAYOUT_OPTIONS_KEY = 'sf_forge_layout_options_v1';
export const GAME_RULES_KEY = 'sf_forge_game_rules_v1';
export const PLANNER_CONSTRAINTS_KEY = 'sf_forge_planner_constraints_v1';
export const ACTIVE_PROFILE_COOKIE = 'sf_forge_active_profile';
export const ACTIVE_VIEW_COOKIE = 'sf_forge_active_view';

export const VALID_PROFILE_IDS: readonly ModProfileId[] = [
  'vanilla',
  'sf_plus',
  'pep',
  'fantisfactory',
];

export const DEFAULT_CANVAS_SETTINGS: CanvasSettings = {
  gridSize: 100,
  snapToGrid: true,
  showGrid: true,
  gridStyle: 'lines',
  showAlignmentGuides: true,
  connectionStyle: 'curved',
};

export function getBrowserStorage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function isCompactViewport(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    const narrow = window.innerWidth < 1024;
    const coarseTouch =
      typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    return narrow || coarseTouch;
  } catch {
    return false;
  }
}

export function loadCanvasSettings(): CanvasSettings {
  try {
    const storage = getBrowserStorage();
    if (!storage) return { ...DEFAULT_CANVAS_SETTINGS };
    const rawV2 = storage.getItem(CANVAS_SETTINGS_KEY);
    if (rawV2) {
      const parsed = JSON.parse(rawV2) as Partial<CanvasSettings>;
      const gridSize =
        typeof parsed.gridSize === 'number' && Number.isFinite(parsed.gridSize)
          ? Math.max(20, Math.min(320, Math.round(parsed.gridSize)))
          : DEFAULT_CANVAS_SETTINGS.gridSize;
      const connectionStyle: ConnectionStyle =
        parsed.connectionStyle === 'angled' || parsed.connectionStyle === 'avoidance'
          ? parsed.connectionStyle
          : 'curved';
      return {
        gridSize,
        snapToGrid: parsed.snapToGrid !== false,
        showGrid: parsed.showGrid !== false,
        gridStyle: parsed.gridStyle === 'dots' ? 'dots' : 'lines',
        showAlignmentGuides: parsed.showAlignmentGuides !== false,
        connectionStyle,
      };
    }

    // One-time migration from v1 (where grid maxed at 64px / defaulted to 20px): preserve user's
    // connectionStyle/snap/visibility while upgrading to the new Modeler-scale 100px grid + crisp lines.
    const rawV1 = storage.getItem(LEGACY_CANVAS_SETTINGS_KEY);
    if (rawV1) {
      const parsed = JSON.parse(rawV1) as Partial<CanvasSettings>;
      const connectionStyle: ConnectionStyle =
        parsed.connectionStyle === 'angled' || parsed.connectionStyle === 'avoidance'
          ? parsed.connectionStyle
          : 'curved';
      const migrated: CanvasSettings = {
        gridSize: DEFAULT_CANVAS_SETTINGS.gridSize,
        snapToGrid: parsed.snapToGrid !== false,
        showGrid: parsed.showGrid !== false,
        gridStyle: 'lines',
        showAlignmentGuides: true,
        connectionStyle,
      };
      saveCanvasSettings(migrated);
      return migrated;
    }

    return { ...DEFAULT_CANVAS_SETTINGS };
  } catch {
    return { ...DEFAULT_CANVAS_SETTINGS };
  }
}

export function saveCanvasSettings(settings: CanvasSettings) {
  try {
    const storage = getBrowserStorage();
    if (!storage) return;
    storage.setItem(CANVAS_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

export function loadSavedProfileId(): ModProfileId {
  if (isInGameMod()) return 'live';
  const v = getCookie(ACTIVE_PROFILE_COOKIE);
  if (v && (VALID_PROFILE_IDS as readonly string[]).includes(v)) {
    return v as ModProfileId;
  }
  return 'vanilla';
}

export function saveActiveProfileId(id: ModProfileId) {
  setCookie(ACTIVE_PROFILE_COOKIE, id);
}

export function loadActiveView(): ActiveView {
  return getCookie(ACTIVE_VIEW_COOKIE) === 'layout' ? 'layout' : 'flow';
}

export function saveActiveView(view: ActiveView) {
  setCookie(ACTIVE_VIEW_COOKIE, view);
}

export function loadLayoutOptions(): LayoutOptions {
  try {
    const storage = getBrowserStorage();
    if (!storage) return { ...DEFAULT_LAYOUT_OPTIONS };
    const raw = storage.getItem(LAYOUT_OPTIONS_KEY);
    if (!raw) return { ...DEFAULT_LAYOUT_OPTIONS };
    const parsed = JSON.parse(raw) as Partial<LayoutOptions>;
    return {
      ...DEFAULT_LAYOUT_OPTIONS,
      clockMode: parsed.clockMode === 'balanced_even' ? 'balanced_even' : 'underclock_last',
      distributionMode: parsed.distributionMode === 'load_balanced' ? 'load_balanced' : 'manifold',
      beltTierStrategy:
        parsed.beltTierStrategy === 'uniform_max' ? 'uniform_max' : 'optimize_per_segment',
      scopeMode: parsed.scopeMode === 'active' ? 'active' : 'flattened',
      colorMode: parsed.colorMode === 'by_tier' ? 'by_tier' : 'by_item',
      includeIdleMachines: parsed.includeIdleMachines !== false,
      showFoundations: parsed.showFoundations !== false,
      showConduits: parsed.showConduits !== false,
      showLogistics: parsed.showLogistics !== false,
      showLabels: parsed.showLabels !== false,
      megaFactoryCompact: parsed.megaFactoryCompact !== false,
    };
  } catch {
    return { ...DEFAULT_LAYOUT_OPTIONS };
  }
}

export function saveLayoutOptions(opts: LayoutOptions) {
  try {
    const storage = getBrowserStorage();
    if (!storage) return;
    storage.setItem(LAYOUT_OPTIONS_KEY, JSON.stringify(opts));
  } catch {
    // Ignore storage errors
  }
}

export function loadGameRules(): GameRulesSettings {
  try {
    const storage = getBrowserStorage();
    if (!storage) return { ...DEFAULT_GAME_RULES };
    const raw = storage.getItem(GAME_RULES_KEY);
    if (!raw) return { ...DEFAULT_GAME_RULES };
    return sanitizeGameRules(JSON.parse(raw) as Partial<GameRulesSettings>);
  } catch {
    return { ...DEFAULT_GAME_RULES };
  }
}

export function saveGameRules(rules: GameRulesSettings) {
  try {
    const storage = getBrowserStorage();
    if (!storage) return;
    storage.setItem(GAME_RULES_KEY, JSON.stringify(rules));
  } catch {
    // Ignore storage errors
  }
}

/**
 * Loads Planner Constraints, migrating the short-lived v1 location where
 * noUnderclocking / noOverclocking / noSomersloops were stored inside Game Rules.
 */
export function loadPlannerConstraints(): PlannerConstraints {
  try {
    const storage = getBrowserStorage();
    if (!storage) return { ...DEFAULT_PLANNER_CONSTRAINTS };
    const raw = storage.getItem(PLANNER_CONSTRAINTS_KEY);
    if (raw) return sanitizePlannerConstraints(JSON.parse(raw) as Partial<PlannerConstraints>);
    const legacy = storage.getItem(GAME_RULES_KEY);
    if (legacy) return sanitizePlannerConstraints(JSON.parse(legacy) as Partial<PlannerConstraints>);
    return { ...DEFAULT_PLANNER_CONSTRAINTS };
  } catch {
    return { ...DEFAULT_PLANNER_CONSTRAINTS };
  }
}

export function savePlannerConstraints(c: PlannerConstraints) {
  try {
    const storage = getBrowserStorage();
    if (!storage) return;
    storage.setItem(PLANNER_CONSTRAINTS_KEY, JSON.stringify(c));
  } catch {
    // Ignore storage errors
  }
}

export function loadPaneState(): { left: boolean; right: boolean } {
  // On tablets and phones (< 1024px), start with both drawers collapsed so the canvas gets 100% width
  if (isCompactViewport()) {
    return { left: false, right: false };
  }
  try {
    const storage = getBrowserStorage();
    if (!storage) return { left: true, right: true };
    const raw = storage.getItem(PANES_STATE_KEY);
    if (!raw) return { left: true, right: true };
    const parsed = JSON.parse(raw) as Partial<{ left: boolean; right: boolean }>;
    return {
      left: parsed.left !== false,
      right: parsed.right !== false,
    };
  } catch {
    return { left: true, right: true };
  }
}

export function savePaneState(left: boolean, right: boolean) {
  try {
    const storage = getBrowserStorage();
    if (!storage) return;
    storage.setItem(PANES_STATE_KEY, JSON.stringify({ left, right }));
  } catch {
    // Ignore storage errors
  }
}

export function loadColorMode(): ColorMode {
  try {
    const storage = getBrowserStorage();
    if (!storage) return 'dark';
    const v = storage.getItem(COLOR_MODE_KEY);
    return v === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function saveColorMode(mode: ColorMode) {
  try {
    const storage = getBrowserStorage();
    if (!storage) return;
    storage.setItem(COLOR_MODE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}

export function saveAutosave(doc: SavedFactoryDocument) {
  if (doc.profileId === 'live') {
    saveInGameDocument(doc);
  }
  try {
    const storage = getBrowserStorage();
    if (!storage) return;
    storage.setItem(`${AUTOSAVE_PREFIX}${doc.profileId}`, JSON.stringify(doc));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

const MOD_LAYERS_KEY_PREFIX = 'sf_forge_mod_layers_v1_';

/** Toggleable Additional Mod layer IDs remembered for a base profile. */
export function loadEnabledModLayerIds(baseProfileId: ModProfileId): string[] {
  try {
    const storage = getBrowserStorage();
    if (!storage) return [];
    const raw = storage.getItem(`${MOD_LAYERS_KEY_PREFIX}${baseProfileId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export function saveEnabledModLayerIds(baseProfileId: ModProfileId, ids: string[]) {
  try {
    const storage = getBrowserStorage();
    if (!storage) return;
    storage.setItem(`${MOD_LAYERS_KEY_PREFIX}${baseProfileId}`, JSON.stringify(ids));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function loadAutosave(id: ModProfileId): SavedFactoryDocument | null {
  try {
    const storage = getBrowserStorage();
    if (!storage) return null;
    const raw = storage.getItem(`${AUTOSAVE_PREFIX}${id}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedFactoryDocument;
    if (parsed && parsed.profileId === id && parsed.graph && Array.isArray(parsed.graph.nodes)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}
