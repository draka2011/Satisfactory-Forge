import type { GameRulesSettings } from './gameRules';

export type ModProfileId = 'vanilla' | 'sf_plus' | 'pep' | 'fantisfactory' | 'live';

export type ItemForm = 'solid' | 'fluid' | 'gas';

export type MachineCategory =
  | 'production'
  | 'extraction'
  | 'power'
  | 'boiler'
  | 'logistics';

export interface ProfileTheme {
  primary: string;
  surface: string;
  accent: string;
  fontDisplay?: string;
  bg?: string;
  surfaceAlt?: string;
  border?: string;
  text?: string;
  textMuted?: string;
  isLight?: boolean;
}

export interface ProfileItem {
  id: string;
  name: string;
  aliases?: string[];
  form: ItemForm;
  /** Precomputed at ETL time: true if item is a natural raw / harvestable resource rather than an intermediate part. */
  isRawResource?: boolean;
  sinkPoints: number;
  stackSize: number;
  icon: string;
}

export type LogisticsRole =
  | 'sink_awesome'
  | 'sink_storage'
  | 'rate_splitter'
  | 'priority_splitter'
  | 'priority_merger'
  | 'splitter'
  | 'merger';

export interface MachineFootprint {
  /** Building width perpendicular to belt flow, in Satisfactory meters (1 Foundation = 8 m). */
  widthM: number;
  /** Building length along belt flow (input side -> output side), in Satisfactory meters. */
  lengthM: number;
  /** Optional building height in meters. */
  heightM?: number;
}

export interface ProfileMachine {
  id: string;
  name: string;
  aliases?: string[];
  category: MachineCategory;
  /** Optional placement role for category='logistics' buildings in the searchable palette. */
  logisticsRole?: LogisticsRole;
  /** True for resource-node extractors (Miners, Oil Extractor, Resource Well) supporting Impure (0.5x) / Normal (1x) / Pure (2x) purity. */
  supportsPurity?: boolean;
  powerMW: number;
  powerMinMW?: number;
  powerMaxMW?: number;
  powerGeneratedMW?: number;
  somersloopSlots: number;
  buildCost: Array<{ itemId: string; amount: number }>;
  /** Physical 2D footprint in Satisfactory meters for the Factory Layout View. */
  footprint?: MachineFootprint;
  icon: string;
}

export interface RecipeIngredient {
  itemId: string;
  amount: number;
}

export interface ProfileRecipe {
  id: string;
  name: string;
  aliases?: string[];
  machineId: string;
  durationSec: number;
  isAlternate: boolean;
  tier: number;
  inputs: RecipeIngredient[];
  outputs: RecipeIngredient[];
  powerMinMW?: number;
  powerMaxMW?: number;
  powerGeneratedMW?: number;
  /** Optional grid-wide power generation boost percentage (e.g. 10 or 30 for Alien Power Augmenter). */
  powerBoostPercent?: number;
  unlockedBy?: string;
}

export interface LogisticsTier {
  id: string;
  name: string;
  ratePerMin: number;
}

/** Toggleable Additional Mod layer: only its own items, machines and recipes (merged onto a base profile at runtime). */
export interface ModLayer {
  id: string;
  name: string;
  version: string;
  description: string;
  color?: string;
  /** Base profiles this layer can be merged onto (e.g. SF+ already ships its own farming, so it is excluded). */
  compatibleBaseProfiles: ModProfileId[];
  items: Record<string, ProfileItem>;
  machines: Record<string, ProfileMachine>;
  recipes: Record<string, ProfileRecipe>;
}

/** Lightweight layer entry from /mods/index.json (everything except the data records). */
export type ModLayerSummary = Omit<ModLayer, 'items' | 'machines' | 'recipes'>;

export interface ModProfile {
  id: ModProfileId;
  name: string;
  version: string;
  theme: ProfileTheme;
  items: Record<string, ProfileItem>;
  machines: Record<string, ProfileMachine>;
  recipes: Record<string, ProfileRecipe>;
  logistics: {
    belts: LogisticsTier[];
    pipes: LogisticsTier[];
  };
  /** Present when Satisfactory 1.2 Game Modes / Creative rules have been applied to this profile. */
  appliedGameRules?: GameRulesSettings;
  /** Present when loaded dynamically inside Satisfactory via the SatisfactoryForge in-game mod. */
  liveMeta?: {
    sessionName?: string;
    unlockedTier?: number;
    activeModCount?: number;
  };
}

/** True only when the active ModProfile catalog defines a rate_splitter building (e.g. SF+). */
export function profileSupportsRateSplitter(profile: ModProfile | null | undefined): boolean {
  if (!profile) return false;
  return Object.values(profile.machines).some((m) => m.logisticsRole === 'rate_splitter');
}

/** Returns the active ModProfile's display name for its point-generating sink building (e.g. "AWESOME Sink" or "Arcane Tribute Altar"). */
export function getProfileAwesomeSinkName(profile: ModProfile | null | undefined): string {
  if (!profile) return 'AWESOME Sink';
  return (
    Object.values(profile.machines).find((m) => m.logisticsRole === 'sink_awesome')?.name ??
    'AWESOME Sink'
  );
}

/** True for resource-node extractors supporting Impure (0.5x) / Normal (1x) / Pure (2x) purity. */
export function machineSupportsPurity(machine?: ProfileMachine | null): boolean {
  // Explicit ETL metadata only (D6): every purity-capable extractor sets supportsPurity in its override JSON.
  return Boolean(machine?.supportsPurity);
}
