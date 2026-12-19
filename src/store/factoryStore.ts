import { create } from 'zustand';
import {
  SAVE_SCHEMA_VERSION,
  type FactoryEdge,
  type FactoryGraph,
  type FactoryNode,
  type MachineNode,
  type ResourceNodePurity,
  type SavedFactoryDocument,
  type SubGraphNode,
  type SubGraphPort,
} from '../types/graph';
import {
  profileSupportsRateSplitter,
  type ModProfile,
  type ModProfileId,
} from '../types/profile';
import type { SolverResult } from '../types/solver';
import { applyInsertOverflowSink, applyInsertPriorityMerger } from '../solver/fixes';
import { solverClient } from '../solver/workerClient';
import { assetUrl } from '../utils/assets';
import { getCookie, setCookie } from '../utils/cookies';
import { alignNodesInScope, type AlignMode } from '../utils/alignment';
import { autoLayoutGraph, tidyLayoutGraph } from '../utils/layout';
import { getMaxProfileTier } from '../utils/search';
import { parseSfmdToFactoryGraph, type SfmdDocument, type SfmdImportResult } from '../utils/sfmdImporter';
import { DEFAULT_LAYOUT_OPTIONS, type LayoutOptions } from '../layout/types';
import { DEFAULT_GAME_RULES, type GameRulesSettings } from '../types/gameRules';
import { applyGameRulesToProfile, sanitizeGameRules } from '../utils/gameRules';
import { clampOverclock } from '../utils/effectiveMachine';
import {
  DEFAULT_PLANNER_CONSTRAINTS,
  sanitizePlannerConstraints,
  type PlannerConstraints,
} from '../types/plannerConstraints';

const MAX_HISTORY = 50;
const AUTOSAVE_PREFIX = 'sf_forge_autosave_v1_';
const COLOR_MODE_KEY = 'sf_forge_color_mode';
const PANES_STATE_KEY = 'sf_forge_panes_v1';
const CANVAS_SETTINGS_KEY = 'sf_forge_canvas_settings_v2';
const LEGACY_CANVAS_SETTINGS_KEY = 'sf_forge_canvas_settings_v1';
const LAYOUT_OPTIONS_KEY = 'sf_forge_layout_options_v1';
const GAME_RULES_KEY = 'sf_forge_game_rules_v1';
const PLANNER_CONSTRAINTS_KEY = 'sf_forge_planner_constraints_v1';
const ACTIVE_PROFILE_COOKIE = 'sf_forge_active_profile';
const ACTIVE_VIEW_COOKIE = 'sf_forge_active_view';
const VALID_PROFILE_IDS: readonly ModProfileId[] = [
  'vanilla',
  'sf_plus',
  'pep',
  'fantisfactory',
];
const profileCache = new Map<ModProfileId, ModProfile>();

export type ColorMode = 'dark' | 'light';
export type ConnectionStyle = 'curved' | 'angled' | 'avoidance';
export type GridStyle = 'lines' | 'dots';
export type ActiveView = 'flow' | 'layout';

export interface CanvasSettings {
  gridSize: number;
  snapToGrid: boolean;
  showGrid: boolean;
  gridStyle: GridStyle;
  showAlignmentGuides: boolean;
  connectionStyle: ConnectionStyle;
}

const DEFAULT_CANVAS_SETTINGS: CanvasSettings = {
  gridSize: 100,
  snapToGrid: true,
  showGrid: true,
  gridStyle: 'lines',
  showAlignmentGuides: true,
  connectionStyle: 'curved',
};

function loadCanvasSettings(): CanvasSettings {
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

function saveCanvasSettings(settings: CanvasSettings) {
  try {
    const storage = getBrowserStorage();
    if (!storage) return;
    storage.setItem(CANVAS_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

function loadSavedProfileId(): ModProfileId {
  const v = getCookie(ACTIVE_PROFILE_COOKIE);
  if (v && (VALID_PROFILE_IDS as readonly string[]).includes(v)) {
    return v as ModProfileId;
  }
  return 'vanilla';
}

function saveActiveProfileId(id: ModProfileId) {
  setCookie(ACTIVE_PROFILE_COOKIE, id);
}

function loadActiveView(): ActiveView {
  return getCookie(ACTIVE_VIEW_COOKIE) === 'layout' ? 'layout' : 'flow';
}

function saveActiveView(view: ActiveView) {
  setCookie(ACTIVE_VIEW_COOKIE, view);
}

function loadLayoutOptions(): LayoutOptions {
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

function saveLayoutOptions(opts: LayoutOptions) {
  try {
    const storage = getBrowserStorage();
    if (!storage) return;
    storage.setItem(LAYOUT_OPTIONS_KEY, JSON.stringify(opts));
  } catch {
    // Ignore storage errors
  }
}

function loadGameRules(): GameRulesSettings {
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

/**
 * Loads Planner Constraints, migrating the short-lived v1 location where
 * noUnderclocking / noOverclocking / noSomersloops were stored inside Game Rules.
 */
function loadPlannerConstraints(): PlannerConstraints {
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

function savePlannerConstraints(c: PlannerConstraints) {
  try {
    const storage = getBrowserStorage();
    if (!storage) return;
    storage.setItem(PLANNER_CONSTRAINTS_KEY, JSON.stringify(c));
  } catch {
    // Ignore storage errors
  }
}

function saveGameRules(rules: GameRulesSettings) {
  try {
    const storage = getBrowserStorage();
    if (!storage) return;
    storage.setItem(GAME_RULES_KEY, JSON.stringify(rules));
  } catch {
    // Ignore storage errors
  }
}

function getBrowserStorage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function isCompactViewport(): boolean {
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

function loadPaneState(): { left: boolean; right: boolean } {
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

function savePaneState(left: boolean, right: boolean) {
  try {
    const storage = getBrowserStorage();
    if (!storage) return;
    storage.setItem(PANES_STATE_KEY, JSON.stringify({ left, right }));
  } catch {
    // Ignore storage errors
  }
}

function loadColorMode(): ColorMode {
  try {
    const storage = getBrowserStorage();
    if (!storage) return 'dark';
    const v = storage.getItem(COLOR_MODE_KEY);
    return v === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function saveColorMode(mode: ColorMode) {
  try {
    const storage = getBrowserStorage();
    if (!storage) return;
    storage.setItem(COLOR_MODE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}

function saveAutosave(doc: SavedFactoryDocument) {
  try {
    const storage = getBrowserStorage();
    if (!storage) return;
    storage.setItem(`${AUTOSAVE_PREFIX}${doc.profileId}`, JSON.stringify(doc));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function loadAutosave(id: ModProfileId): SavedFactoryDocument | null {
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

export async function fetchModProfile(id: ModProfileId): Promise<ModProfile> {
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

export function collectUpstreamNodeIds(scope: FactoryGraph, startNodeId: string): Set<string> {
  const upstream = new Set<string>();
  const queue: string[] = [startNodeId];
  const visited = new Set<string>([startNodeId]);

  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const e of scope.edges) {
      if (e.target === cur && !visited.has(e.source)) {
        visited.add(e.source);
        upstream.add(e.source);
        queue.push(e.source);
      }
    }
  }
  return upstream;
}

export function getScopeAtPath(graph: FactoryGraph, path: string[]): FactoryGraph {
  let current: FactoryGraph = graph;
  for (const sgId of path) {
    const sg = current.nodes.find(
      (n): n is SubGraphNode => n.kind === 'subgraph' && n.id === sgId
    );
    if (!sg) return current;
    current = { nodes: sg.nodes, edges: sg.edges };
  }
  return current;
}

export function findNodeScopePath(
  graph: FactoryGraph,
  nodeId: string,
  prefix: string[] = [],
  outpostLabels: string[] = []
): { node: FactoryNode; path: string[]; outpostLabels: string[] } | null {
  const direct = graph.nodes.find((n) => n.id === nodeId);
  if (direct) {
    return { node: direct, path: prefix, outpostLabels };
  }
  for (const n of graph.nodes) {
    if (n.kind === 'subgraph') {
      const found = findNodeScopePath(
        { nodes: n.nodes, edges: n.edges },
        nodeId,
        [...prefix, n.id],
        [...outpostLabels, n.label]
      );
      if (found) return found;
    }
  }
  return null;
}

export function findEdgeScopePath(
  graph: FactoryGraph,
  edgeId: string,
  prefix: string[] = []
): { edge: FactoryEdge; path: string[] } | null {
  const direct = graph.edges.find((e) => e.id === edgeId);
  if (direct) {
    return { edge: direct, path: prefix };
  }
  for (const n of graph.nodes) {
    if (n.kind === 'subgraph') {
      const found = findEdgeScopePath({ nodes: n.nodes, edges: n.edges }, edgeId, [...prefix, n.id]);
      if (found) return found;
    }
  }
  return null;
}

export function getBreadcrumbLabels(
  graph: FactoryGraph,
  path: string[]
): Array<{ id: string | null; label: string }> {
  const crumbs: Array<{ id: string | null; label: string }> = [
    { id: null, label: 'Root Factory' },
  ];
  let current: FactoryGraph = graph;
  for (const sgId of path) {
    const sg = current.nodes.find(
      (n): n is SubGraphNode => n.kind === 'subgraph' && n.id === sgId
    );
    if (!sg) break;
    crumbs.push({ id: sg.id, label: sg.label });
    current = { nodes: sg.nodes, edges: sg.edges };
  }
  return crumbs;
}

function updateScopeAtPath(
  graph: FactoryGraph,
  path: string[],
  updater: (scope: FactoryGraph) => FactoryGraph
): FactoryGraph {
  if (path.length === 0) {
    return updater(graph);
  }
  const [head, ...rest] = path;
  return {
    ...graph,
    nodes: graph.nodes.map((n) => {
      if (n.kind !== 'subgraph' || n.id !== head) return n;
      const updatedChild = updateScopeAtPath({ nodes: n.nodes, edges: n.edges }, rest, updater);
      return {
        ...n,
        nodes: updatedChild.nodes,
        edges: updatedChild.edges,
      };
    }),
  };
}

let idSeq = 1;
export function genId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${idSeq++}`;
}

/**
 * Builds a clean profile-agnostic starter factory (1 basic smelting/crafting chain)
 * purely by inspecting the active ModProfile's Tier 0/1 recipes.
 */
export function buildStarterGraph(profile: ModProfile): FactoryGraph {
  const recipes = Object.values(profile.recipes).filter(
    (r) => !r.isAlternate && r.inputs.length === 1 && r.outputs.length === 1 && r.tier <= 1
  );
  // Find a 2-step chain: raw -> intermediate -> product
  const producedItems = new Set(recipes.map((r) => r.outputs[0].itemId));
  const step1 =
    recipes.find((r) => !producedItems.has(r.inputs[0].itemId)) ?? recipes[0];
  if (!step1) return { nodes: [], edges: [] };

  const step2 = recipes.find(
    (r) => r.id !== step1.id && r.inputs[0].itemId === step1.outputs[0].itemId
  );

  const rawItem = step1.inputs[0].itemId;
  const midItem = step1.outputs[0].itemId;
  const rawRate = (step1.inputs[0].amount / step1.durationSec) * 60;

  const nodes: FactoryNode[] = [
    {
      id: 'starter_src',
      kind: 'source',
      position: { x: 0, y: 100 },
      itemId: rawItem,
      ratePerMin: Math.round(rawRate * 100) / 100,
    },
    {
      id: 'starter_m1',
      kind: 'machine',
      position: { x: 300, y: 100 },
      recipeId: step1.id,
      machineCount: 1,
      overclock: 1.0,
      somersloops: 0,
    },
  ];
  const edges: FactoryEdge[] = [
    {
      id: 'starter_e1',
      source: 'starter_src',
      target: 'starter_m1',
      sourceHandle: 'out-source',
      targetHandle: `in-${rawItem}`,
      itemId: rawItem,
    },
  ];

  if (step2) {
    const outItem = step2.outputs[0].itemId;
    nodes.push(
      {
        id: 'starter_m2',
        kind: 'machine',
        position: { x: 700, y: 100 },
        recipeId: step2.id,
        machineCount: 1,
        overclock: 1.0,
        somersloops: 0,
      },
      {
        id: 'starter_sink',
        kind: 'sink',
        position: { x: 1100, y: 100 },
        itemId: outItem,
      }
    );
    edges.push(
      {
        id: 'starter_e2',
        source: 'starter_m1',
        target: 'starter_m2',
        sourceHandle: `out-${midItem}`,
        targetHandle: `in-${midItem}`,
        itemId: midItem,
      },
      {
        id: 'starter_e3',
        source: 'starter_m2',
        target: 'starter_sink',
        sourceHandle: `out-${outItem}`,
        targetHandle: 'in-sink',
        itemId: outItem,
      }
    );
  } else {
    nodes.push({
      id: 'starter_sink',
      kind: 'sink',
      position: { x: 700, y: 100 },
      itemId: midItem,
    });
    edges.push({
      id: 'starter_e2',
      source: 'starter_m1',
      target: 'starter_sink',
      sourceHandle: `out-${midItem}`,
      targetHandle: 'in-sink',
      itemId: midItem,
    });
  }

  return { nodes, edges };
}

/**
 * Builds a profile-agnostic cyclic deadlock demo from the active ModProfile
 * (finds any multi-output recipe whose byproduct can loop back into an upstream recipe,
 * or creates a multi-output byproduct backup example) so users can test the Deadlock Inspector on any profile.
 */
export function buildDeadlockDemoGraph(profile: ModProfile): FactoryGraph {
  const recipes = Object.values(profile.recipes);

  // Look for a 2-recipe cycle (e.g. Alumina Solution -> Aluminum Scrap water loop, or Acid-Base -> Deacon water loop)
  for (const r1 of recipes) {
    if (r1.inputs.length < 2 || r1.outputs.length < 1) continue;
    for (const r2 of recipes) {
      if (r2.id === r1.id || r2.outputs.length < 2) continue;
      const forwardItem = r1.outputs.find((o) =>
        r2.inputs.some((i) => i.itemId === o.itemId)
      );
      if (!forwardItem) continue;
      const loopItem = r2.outputs.find(
        (o) =>
          o.itemId !== forwardItem.itemId &&
          r1.inputs.some((i) => i.itemId === o.itemId)
      );
      if (!loopItem) continue;

      const r1LoopIn = r1.inputs.find((i) => i.itemId === loopItem.itemId)!;
      const r1LoopRate = (r1LoopIn.amount / r1.durationSec) * 60;
      const r2LoopRate = (loopItem.amount / r2.durationSec) * 60;
      // Scale counts so r1 feeds r2 smoothly
      const fwdOutRate = (forwardItem.amount / r1.durationSec) * 60;
      const fwdInRate =
        (r2.inputs.find((i) => i.itemId === forwardItem.itemId)!.amount / r2.durationSec) * 60;
      const r1Count = Math.max(1, Math.round((fwdInRate / fwdOutRate) * 10) / 10);

      const nodes: FactoryNode[] = [];
      const edges: FactoryEdge[] = [];

      // Regular non-priority merger for the loopback item -> causes CYCLIC_DEADLOCK!
      const mergerId = 'demo_merger';
      nodes.push({
        id: mergerId,
        kind: 'merger',
        position: { x: 240, y: 240 },
        label: 'Loopback Merger',
        itemId: loopItem.itemId,
      });

      // Fresh source for loopback item (unthrottled so it chokes the non-priority merger!)
      const freshRate = Math.max(r1LoopRate * r1Count, r2LoopRate * 1.5);
      nodes.push({
        id: 'demo_src_loop',
        kind: 'source',
        position: { x: 20, y: 240 },
        itemId: loopItem.itemId,
        ratePerMin: Math.round(freshRate),
      });
      edges.push({
        id: 'demo_e_fresh',
        source: 'demo_src_loop',
        target: mergerId,
        itemId: loopItem.itemId,
      });
      edges.push({
        id: 'demo_e_merged',
        source: mergerId,
        target: 'demo_m1',
        targetHandle: `in-${loopItem.itemId}`,
        itemId: loopItem.itemId,
      });

      // Other inputs to r1
      let yOff = 40;
      for (const inp of r1.inputs) {
        if (inp.itemId === loopItem.itemId) continue;
        const sid = `demo_src_r1_${inp.itemId}`;
        nodes.push({
          id: sid,
          kind: 'source',
          position: { x: 20, y: yOff },
          itemId: inp.itemId,
          ratePerMin: Math.ceil((inp.amount / r1.durationSec) * 60 * r1Count),
        });
        edges.push({
          id: `demo_e_${sid}`,
          source: sid,
          target: 'demo_m1',
          targetHandle: `in-${inp.itemId}`,
          itemId: inp.itemId,
        });
        yOff += 100;
      }

      // Machines r1 and r2
      nodes.push(
        {
          id: 'demo_m1',
          kind: 'machine',
          position: { x: 460, y: 120 },
          recipeId: r1.id,
          machineCount: r1Count,
          overclock: 1,
          somersloops: 0,
        },
        {
          id: 'demo_m2',
          kind: 'machine',
          position: { x: 780, y: 120 },
          recipeId: r2.id,
          machineCount: 1,
          overclock: 1,
          somersloops: 0,
        }
      );

      // Forward edge r1 -> r2
      edges.push({
        id: 'demo_e_fwd',
        source: 'demo_m1',
        sourceHandle: `out-${forwardItem.itemId}`,
        target: 'demo_m2',
        targetHandle: `in-${forwardItem.itemId}`,
        itemId: forwardItem.itemId,
      });

      // Sink any secondary byproduct of r1 so only the cyclic loopback deadlocks
      for (const out of r1.outputs) {
        if (out.itemId === forwardItem.itemId) continue;
        const sk = `demo_sink_r1_${out.itemId}`;
        nodes.push({
          id: sk,
          kind: 'sink',
          position: { x: 760, y: 340 },
          itemId: out.itemId,
        });
        edges.push({
          id: `demo_e_${sk}`,
          source: 'demo_m1',
          sourceHandle: `out-${out.itemId}`,
          target: sk,
          itemId: out.itemId,
        });
      }

      // Other inputs to r2
      let y2 = 340;
      for (const inp of r2.inputs) {
        if (inp.itemId === forwardItem.itemId) continue;
        const sid = `demo_src_r2_${inp.itemId}`;
        nodes.push({
          id: sid,
          kind: 'source',
          position: { x: 500, y: y2 },
          itemId: inp.itemId,
          ratePerMin: Math.ceil((inp.amount / r2.durationSec) * 60),
        });
        edges.push({
          id: `demo_e_${sid}`,
          source: sid,
          target: 'demo_m2',
          targetHandle: `in-${inp.itemId}`,
          itemId: inp.itemId,
        });
        y2 += 90;
      }

      // Recycled loopback edge r2 -> merger
      edges.push({
        id: 'demo_e_recycled',
        source: 'demo_m2',
        sourceHandle: `out-${loopItem.itemId}`,
        target: mergerId,
        itemId: loopItem.itemId,
      });

      // Sink primary output of r2
      for (const out of r2.outputs) {
        if (out.itemId === loopItem.itemId) continue;
        const sk = `demo_sink_r2_${out.itemId}`;
        nodes.push({
          id: sk,
          kind: 'sink',
          position: { x: 1080, y: 120 },
          itemId: out.itemId,
        });
        edges.push({
          id: `demo_e_${sk}`,
          source: 'demo_m2',
          sourceHandle: `out-${out.itemId}`,
          target: sk,
          itemId: out.itemId,
        });
      }

      return { nodes, edges };
    }
  }

  return buildStarterGraph(profile);
}

interface FactoryStoreState {
  profileId: ModProfileId;
  baseProfile: ModProfile | null;
  profile: ModProfile | null;
  profileLoading: boolean;
  profileError: string | null;
  colorMode: ColorMode;
  leftPaneOpen: boolean;
  rightPaneOpen: boolean;
  canvasSettings: CanvasSettings;
  activeView: ActiveView;
  layoutOptions: LayoutOptions;
  gameRules: GameRulesSettings;
  plannerConstraints: PlannerConstraints;

  factoryName: string;
  graph: FactoryGraph;
  past: FactoryGraph[];
  future: FactoryGraph[];

  activeSubGraphPath: string[];
  selectedNodeIds: string[];
  selectedNodeId: string | null;
  selectedEdgeId: string | null;

  selectedBeltTierId: string;
  selectedPipeTierId: string;
  maxUnlockedTier: number;
  allowAlternates: boolean;
  searchQuery: string;

  solverResult: SolverResult | null;
  solving: boolean;
  wizardOpen: boolean;

  // Actions
  loadProfile: (id: ModProfileId, resetGraph?: boolean) => Promise<void>;
  setColorMode: (mode: ColorMode) => void;
  toggleColorMode: () => void;
  setLeftPaneOpen: (open: boolean) => void;
  toggleLeftPane: () => void;
  setRightPaneOpen: (open: boolean) => void;
  toggleRightPane: () => void;
  updateCanvasSettings: (patch: Partial<CanvasSettings>) => void;
  setActiveView: (view: ActiveView) => void;
  updateLayoutOptions: (patch: Partial<LayoutOptions>) => void;
  updateGameRules: (patch: Partial<GameRulesSettings>) => void;
  resetGameRules: () => void;
  updatePlannerConstraints: (patch: Partial<PlannerConstraints>) => void;
  resetPlannerConstraints: () => void;
  setFactoryName: (name: string) => void;
  setSelectedBeltTierId: (tierId: string) => void;
  setSelectedPipeTierId: (tierId: string) => void;
  setMaxUnlockedTier: (tier: number) => void;
  setAllowAlternates: (allow: boolean) => void;
  setSearchQuery: (query: string) => void;
  setWizardOpen: (open: boolean) => void;
  selectNode: (id: string | null) => void;
  setSelectedNodeIds: (ids: string[]) => void;
  applyNodeSelectionChanges: (changes: Array<{ id: string; selected: boolean }>) => void;
  selectEdge: (id: string | null) => void;

  // Sub-Graph Navigation & Manual Port Editing
  enterSubGraph: (subGraphId: string) => void;
  navigateToBreadcrumb: (depth: number) => void;
  setActiveSubGraphPath: (path: string[], keepSelection?: boolean) => void;
  wrapNodesInSubGraph: (nodeIds: string[], label: string) => void;
  exposePortOnCurrentSubGraph: (
    direction: 'input' | 'output',
    internalNodeId: string,
    itemId: string,
    label: string,
    internalHandleId?: string,
    targetPath?: string[]
  ) => void;
  removeSubGraphPort: (subGraphId: string, portId: string) => void;

  // Graph Mutations (with Undo/Redo)
  commitGraph: (nextGraph: FactoryGraph) => void;
  updateActiveScope: (updater: (scope: FactoryGraph) => FactoryGraph, recordHistory?: boolean) => void;
  moveNodesInActiveScope: (
    positions: Map<string, { x: number; y: number }>,
    commitHistoryFrom?: FactoryGraph | null
  ) => void;
  addNode: (node: FactoryNode) => void;
  addMachineByRecipe: (
    recipeId: string,
    position?: { x: number; y: number },
    purity?: ResourceNodePurity
  ) => void;
  updateNode: (nodeId: string, patch: Partial<FactoryNode>) => void;
  autoScaleUpstreamOfNode: (nodeId: string) => void;
  lockUpstreamAutoScaleOfNode: (nodeId: string) => void;
  deleteNode: (nodeId: string) => void;
  deleteNodes: (nodeIds: string[]) => void;
  addEdge: (edge: FactoryEdge) => void;
  updateEdge: (edgeId: string, patch: Partial<FactoryEdge>) => void;
  deleteEdge: (edgeId: string) => void;
  insertGraphFragment: (fragment: FactoryGraph, wrapAsSubGraphLabel?: string) => void;
  tidyLayoutActiveScope: (measuredDims?: Record<string, { width: number; height: number }>) => void;
  alignSelectedNodes: (
    mode: AlignMode,
    measuredDims?: Record<string, { width: number; height: number }>
  ) => void;
  autoLayoutActiveScope: () => void;
  copySelection: () => void;
  pasteClipboard: () => void;
  duplicateSelection: () => void;
  clearCanvas: () => void;
  resetToStarter: () => void;
  loadDeadlockDemo: () => void;

  // 1-Click Deadlock Fixes
  applyDiagnosticFix: (
    action: 'INSERT_PRIORITY_MERGER' | 'INSERT_OVERFLOW_SINK',
    targetEdgeId: string,
    itemId: string,
    targetNodeId?: string
  ) => void;

  // History
  undo: () => void;
  redo: () => void;

  // Save/Load
  exportDocument: () => SavedFactoryDocument;
  importDocument: (doc: SavedFactoryDocument) => Promise<void>;
  importSfmdDocument: (doc: SfmdDocument, name?: string) => SfmdImportResult;

  // Solver Trigger
  runSolve: () => void;
}

let solveTimer: ReturnType<typeof setTimeout> | null = null;
let autosaveTimer: ReturnType<typeof setTimeout> | null = null;
let solveSeq = 0;
let profileLoadSeq = 0;
let clipboardFragment: FactoryGraph | null = null;

function sanitizeSubGraphPath(graph: FactoryGraph, path: string[]): string[] {
  const valid: string[] = [];
  let current: FactoryGraph = graph;
  for (const sgId of path) {
    const sg = current.nodes.find(
      (n): n is SubGraphNode => n.kind === 'subgraph' && n.id === sgId
    );
    if (!sg) break;
    valid.push(sgId);
    current = { nodes: sg.nodes, edges: sg.edges };
  }
  return valid;
}

export function cloneFragmentWithFreshIds(fragment: FactoryGraph, offset = 48): FactoryGraph {
  const nodeIdMap = new Map<string, string>();
  const portIdMap = new Map<string, string>();
  const edgeIdMap = new Map<string, string>();

  function assignIds(nodes: FactoryNode[], edges: FactoryEdge[]) {
    for (const n of nodes) {
      nodeIdMap.set(n.id, genId(n.kind));
      if (n.kind === 'subgraph') {
        for (const p of n.inputPorts) portIdMap.set(p.id, genId('inport'));
        for (const p of n.outputPorts) portIdMap.set(p.id, genId('outport'));
        assignIds(n.nodes, n.edges);
      }
    }
    for (const e of edges) {
      edgeIdMap.set(e.id, genId('edge'));
    }
  }

  assignIds(fragment.nodes, fragment.edges);

  function buildScope(nodes: FactoryNode[], edges: FactoryEdge[], shift: number): FactoryGraph {
    const clonedNodes: FactoryNode[] = nodes.map((n) => {
      const newId = nodeIdMap.get(n.id)!;
      const nextPos = { x: n.position.x + shift, y: n.position.y + shift };

      if (n.kind === 'subgraph') {
        const inner = buildScope(n.nodes, n.edges, 0);
        const remapPort = (p: SubGraphPort): SubGraphPort => ({
          ...p,
          id: portIdMap.get(p.id) ?? p.id,
          internalNodeId: nodeIdMap.get(p.internalNodeId) ?? p.internalNodeId,
          ...(p.internalHandleId && portIdMap.has(p.internalHandleId)
            ? { internalHandleId: portIdMap.get(p.internalHandleId) }
            : {}),
        });
        return {
          ...n,
          id: newId,
          position: nextPos,
          nodes: inner.nodes,
          edges: inner.edges,
          inputPorts: n.inputPorts.map(remapPort),
          outputPorts: n.outputPorts.map(remapPort),
        };
      }

      if (
        (n.kind === 'priority_merger' || n.kind === 'priority_splitter') &&
        n.priorityEdgeId !== undefined
      ) {
        return {
          ...n,
          id: newId,
          position: nextPos,
          priorityEdgeId: edgeIdMap.get(n.priorityEdgeId),
        };
      }

      return {
        ...n,
        id: newId,
        position: nextPos,
      };
    });

    const clonedEdges: FactoryEdge[] = edges
      .filter((e) => nodeIdMap.has(e.source) && nodeIdMap.has(e.target))
      .map((e) => ({
        ...e,
        id: edgeIdMap.get(e.id)!,
        source: nodeIdMap.get(e.source)!,
        target: nodeIdMap.get(e.target)!,
        ...(e.sourceHandle && portIdMap.has(e.sourceHandle)
          ? { sourceHandle: portIdMap.get(e.sourceHandle) }
          : {}),
        ...(e.targetHandle && portIdMap.has(e.targetHandle)
          ? { targetHandle: portIdMap.get(e.targetHandle) }
          : {}),
      }));

    return { nodes: clonedNodes, edges: clonedEdges };
  }

  return buildScope(fragment.nodes, fragment.edges, offset);
}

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

  const initialPanes = loadPaneState();

  return {
    profileId: loadSavedProfileId(),
    baseProfile: null,
    profile: null,
    profileLoading: false,
    profileError: null,
    colorMode: loadColorMode(),
    leftPaneOpen: initialPanes.left,
    rightPaneOpen: initialPanes.right,
    canvasSettings: loadCanvasSettings(),
    activeView: loadActiveView(),
    layoutOptions: loadLayoutOptions(),
    gameRules: loadGameRules(),
    plannerConstraints: loadPlannerConstraints(),

    factoryName: 'Untitled Factory',
    graph: { nodes: [], edges: [] },
    past: [],
    future: [],

    activeSubGraphPath: [],
    selectedNodeIds: [],
    selectedNodeId: null,
    selectedEdgeId: null,

    selectedBeltTierId: 'belt_mk5',
    selectedPipeTierId: 'pipe_mk2',
    maxUnlockedTier: 9,
    allowAlternates: true,
    searchQuery: '',

    solverResult: null,
    solving: false,
    wizardOpen: false,

    loadProfile: async (id, resetGraph = true) => {
      const myLoadSeq = ++profileLoadSeq;
      saveActiveProfileId(id);
      set({ profileId: id, profileLoading: true, profileError: null });
      try {
        const fetchedBase = await fetchModProfile(id);
        if (myLoadSeq !== profileLoadSeq) return;
        const saved = resetGraph ? loadAutosave(id) : null;
        const resolvedRules = saved?.gameRules ? sanitizeGameRules(saved.gameRules) : get().gameRules;
        const profile = applyGameRulesToProfile(fetchedBase, resolvedRules);
        applyProfileTheme(profile, get().colorMode);
        const defaultBelt =
          profile.logistics.belts[profile.logistics.belts.length - 1]?.id ?? 'belt_mk5';
        const defaultPipe =
          profile.logistics.pipes[profile.logistics.pipes.length - 1]?.id ?? 'pipe_mk2';
        const nextGraph = resetGraph ? (saved?.graph ?? buildStarterGraph(profile)) : get().graph;
        const maxProfileTier = getMaxProfileTier(profile);
        const resolvedMaxTier =
          saved?.maxUnlockedTier !== undefined
            ? Math.min(saved.maxUnlockedTier, maxProfileTier)
            : maxProfileTier;

        set({
          profileId: id,
          baseProfile: fetchedBase,
          profile,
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
        scheduleSolve();
      } catch (err) {
        if (myLoadSeq !== profileLoadSeq) return;
        set({
          profileLoading: false,
          profileError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    setColorMode: (mode) => {
      saveColorMode(mode);
      set({ colorMode: mode });
      applyProfileTheme(get().profile, mode);
    },

    toggleColorMode: () => {
      const next: ColorMode = get().colorMode === 'dark' ? 'light' : 'dark';
      get().setColorMode(next);
    },

    setLeftPaneOpen: (open) => {
      const compact = isCompactViewport();
      const nextRight = compact && open ? false : get().rightPaneOpen;
      if (!compact) savePaneState(open, nextRight);
      set({ leftPaneOpen: open, rightPaneOpen: nextRight });
    },

    toggleLeftPane: () => {
      const next = !get().leftPaneOpen;
      get().setLeftPaneOpen(next);
    },

    setRightPaneOpen: (open) => {
      const compact = isCompactViewport();
      const nextLeft = compact && open ? false : get().leftPaneOpen;
      if (!compact) savePaneState(nextLeft, open);
      set({ leftPaneOpen: nextLeft, rightPaneOpen: open });
    },

    toggleRightPane: () => {
      const next = !get().rightPaneOpen;
      get().setRightPaneOpen(next);
    },

    updateCanvasSettings: (patch) => {
      const current = get().canvasSettings;
      const next: CanvasSettings = {
        ...current,
        ...patch,
        gridSize:
          patch.gridSize !== undefined && Number.isFinite(patch.gridSize)
            ? Math.max(20, Math.min(320, Math.round(patch.gridSize)))
            : current.gridSize,
      };
      saveCanvasSettings(next);
      set({ canvasSettings: next });
    },

    setActiveView: (view) => {
      saveActiveView(view);
      set({ activeView: view });
    },

    updateLayoutOptions: (patch) => {
      const next: LayoutOptions = {
        ...get().layoutOptions,
        ...patch,
      };
      saveLayoutOptions(next);
      set({ layoutOptions: next });
    },

    updateGameRules: (patch) => {
      const next = sanitizeGameRules({ ...get().gameRules, ...patch });
      saveGameRules(next);
      const base = get().baseProfile;
      set({
        gameRules: next,
        ...(base ? { profile: applyGameRulesToProfile(base, next) } : {}),
      });
      scheduleSolve();
    },

    resetGameRules: () => {
      get().updateGameRules({ ...DEFAULT_GAME_RULES });
    },

    updatePlannerConstraints: (patch) => {
      const next = sanitizePlannerConstraints({ ...get().plannerConstraints, ...patch });
      savePlannerConstraints(next);
      set({ plannerConstraints: next });
      scheduleSolve();
    },

    resetPlannerConstraints: () => {
      get().updatePlannerConstraints({ ...DEFAULT_PLANNER_CONSTRAINTS });
    },

    setFactoryName: (name) => set({ factoryName: name }),

    setSelectedBeltTierId: (tierId) => {
      set({ selectedBeltTierId: tierId });
      scheduleSolve();
    },

    setSelectedPipeTierId: (tierId) => {
      set({ selectedPipeTierId: tierId });
      scheduleSolve();
    },

    setMaxUnlockedTier: (tier) => set({ maxUnlockedTier: tier }),
    setAllowAlternates: (allow) => set({ allowAlternates: allow }),
    setSearchQuery: (query) => set({ searchQuery: query }),
    setWizardOpen: (open) => set({ wizardOpen: open }),
    selectNode: (id) =>
      set((s) => ({
        selectedNodeIds: id ? [id] : [],
        selectedNodeId: id,
        selectedEdgeId: id ? null : s.selectedEdgeId,
      })),

    setSelectedNodeIds: (ids) => {
      const unique = Array.from(new Set(ids));
      set((s) => ({
        selectedNodeIds: unique,
        selectedNodeId: unique.length === 1 ? unique[0] : null,
        selectedEdgeId: unique.length > 0 ? null : s.selectedEdgeId,
      }));
    },

    applyNodeSelectionChanges: (changes) => {
      if (changes.length === 0) return;
      set((s) => {
        const next = new Set(s.selectedNodeIds);
        for (const ch of changes) {
          if (ch.selected) next.add(ch.id);
          else next.delete(ch.id);
        }
        const arr = Array.from(next);
        return {
          selectedNodeIds: arr,
          selectedNodeId: arr.length === 1 ? arr[0] : null,
          selectedEdgeId: arr.length > 0 ? null : s.selectedEdgeId,
        };
      });
    },

    selectEdge: (id) =>
      set((s) => ({
        selectedEdgeId: id,
        selectedNodeIds: id ? [] : s.selectedNodeIds,
        selectedNodeId: id ? null : s.selectedNodeId,
      })),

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

    commitGraph: (nextGraph) => {
      set((s) => ({
        past: [...s.past.slice(-(MAX_HISTORY - 1)), s.graph],
        graph: nextGraph,
        future: [],
      }));
      scheduleSolve();
    },

    updateActiveScope: (updater, recordHistory = true) => {
      const s = get();
      const nextGraph = updateScopeAtPath(s.graph, s.activeSubGraphPath, updater);
      if (recordHistory) {
        set({
          past: [...s.past.slice(-(MAX_HISTORY - 1)), s.graph],
          graph: nextGraph,
          future: [],
        });
      } else {
        set({ graph: nextGraph });
      }
      scheduleSolve();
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
        set({
          past: [...s.past.slice(-(MAX_HISTORY - 1)), commitHistoryFrom],
          graph: nextGraph,
          future: [],
        });
        scheduleAutosave();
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

        // 4. Enforce active Clock & Somersloop constraints on MachineNode updates
        const sanitizedPatch: Partial<FactoryNode> = { ...patch };
        if (target.kind === 'machine') {
          const mPatch = sanitizedPatch as Partial<MachineNode>;
          if (mPatch.overclock !== undefined) {
            mPatch.overclock = clampOverclock(mPatch.overclock, s.plannerConstraints);
          }
          if (mPatch.somersloops !== undefined && s.plannerConstraints.noSomersloops) {
            mPatch.somersloops = 0;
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
        future: [graph, ...future.slice(0, MAX_HISTORY - 1)],
        activeSubGraphPath: sanitizeSubGraphPath(previous, activeSubGraphPath),
        selectedNodeIds: [],
        selectedNodeId: null,
        selectedEdgeId: null,
      });
      scheduleSolve();
    },

    redo: () => {
      const { past, graph, future, activeSubGraphPath } = get();
      if (future.length === 0) return;
      const next = future[0];
      set({
        past: [...past.slice(-(MAX_HISTORY - 1)), graph],
        graph: next,
        future: future.slice(1),
        activeSubGraphPath: sanitizeSubGraphPath(next, activeSubGraphPath),
        selectedNodeIds: [],
        selectedNodeId: null,
        selectedEdgeId: null,
      });
      scheduleSolve();
    },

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
      if (targetProfileId !== get().profileId || !get().profile) {
        await get().loadProfile(targetProfileId, false);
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
        past: [...s.past.slice(-(MAX_HISTORY - 1)), s.graph],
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
      scheduleSolve();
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
        past: [...s.past.slice(-(MAX_HISTORY - 1)), s.graph],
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
      scheduleSolve();
      return res;
    },

    runSolve: () => {
      scheduleSolve();
    },
  };
});
