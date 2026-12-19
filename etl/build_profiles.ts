import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ItemForm,
  LogisticsRole,
  LogisticsTier,
  MachineCategory,
  MachineFootprint,
  ModProfile,
  ModProfileId,
  ProfileItem,
  ProfileMachine,
  ProfileRecipe,
  ProfileTheme,
} from '../src/types/profile';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '..');
const PUBLIC_PROFILES_DIR = path.join(WORKSPACE_ROOT, 'public', 'profiles');
const OVERRIDES_DIR = path.join(WORKSPACE_ROOT, 'etl', 'overrides');

const SOURCES = {
  vanillaCsv: '/mnt/Workspace/Antigravity/SkyblockPlusRedux/vanilla_satisfactory_recipes.csv',
  sfPlusCsv: '/mnt/Workspace/Antigravity/SkyblockPlusRedux/sf_plus_recipes.csv',
  pepSmod: '/mnt/Workspace/Antigravity/SkyblockPlusRedux/Platform_Expansion_Program-Windows-1.1.5.smod',
  fantisCsv: '/mnt/Workspace/Antigravity/fantisfactory/docs/FANTISFACTORY_RECIPES.csv',
  fantisGlossary: '/mnt/Workspace/Antigravity/fantisfactory/docs/NAME_CHANGES_GLOSSARY.json',
  fantisTierBuildables: '/mnt/Workspace/Antigravity/fantisfactory/docs/tier_buildables_registry.json',
  fantisIconCatalog: '/mnt/Workspace/Antigravity/fantisfactory/build/item_icons/item_icon_catalog.json',
  fantisRepoRoot: '/mnt/Workspace/Antigravity/fantisfactory',
  enUsJson: '/mnt/Games/SteamLibrary/steamapps/common/Satisfactory/CommunityResources/Docs/en-US.json',
};

interface MachineOverride {
  category: MachineCategory;
  logisticsRole?: LogisticsRole;
  supportsPurity?: boolean;
  powerMW: number;
  powerMinMW?: number;
  powerMaxMW?: number;
  powerGeneratedMW?: number;
  somersloopSlots: number;
  aliases?: string[];
  footprint?: MachineFootprint;
  buildCost?: Array<{ itemName: string; amount: number }>;
}

interface ExtraRecipeOverride {
  id: string;
  name: string;
  aliases?: string[];
  machineName: string;
  durationSec: number;
  tier: number;
  isAlternate: boolean;
  powerGeneratedMW?: number;
  powerBoostPercent?: number;
  powerMinMW?: number;
  powerMaxMW?: number;
  inputs: Array<{ itemName: string; amount: number; form?: ItemForm }>;
  outputs: Array<{ itemName: string; amount: number; form?: ItemForm }>;
}

interface ProfileOverrideFile {
  id: ModProfileId;
  name: string;
  version: string;
  theme: ProfileTheme;
  logistics: {
    belts: LogisticsTier[];
    pipes: LogisticsTier[];
  };
  machines: Record<string, MachineOverride>;
  extraRecipes?: ExtraRecipeOverride[];
}

interface EnUsItemMeta {
  displayName: string;
  className: string;
  form: ItemForm;
  sinkPoints: number;
  stackSize: number;
}

interface IconCatalogEntry {
  assetId: string;
  vanillaName: string;
  newName: string;
  thumbOld?: string;
  thumbNew?: string;
  newIconPng?: string;
}

interface GlossaryEntry {
  category: string;
  original: string;
  new: string;
  abbrev?: string;
}

const ETL_RAW_KEYWORDS = [
  'ore',
  'water',
  'crude oil',
  'limestone',
  'fieldstone',
  'coal',
  'bauxite',
  'sulfur',
  'brimstone',
  'raw quartz',
  'quartz',
  'nitrogen',
  'uranium',
  'void-shard',
  'sam',
  'wood',
  'timber logs',
  'leaves',
  'mycelia',
  'air',
  'salt',
  'dirt',
  'loam',
  'peat',
  'kerr crystal',
  'bio water',
  'oil',
  'bog iron',
  'malachite',
  'sun-gold',
  'sky-silver',
  'aether vapor',
];

const ETL_PROCESSED_WORDS = [
  'ingot',
  'plate',
  'rod',
  'wire',
  'sheet',
  'beam',
  'pipe',
  'bar',
  'dust',
  'crystal oscillator',
  'packaged',
  'bottled',
  'flask',
  'fuel',
  'solution',
  'slurry',
  'scrap',
  'casing',
  'powder',
  'coke',
  'compacted',
  'reanimated',
  'fluctuator',
  'residue',
  'resin',
  'plastic',
  'rubber',
  'acid',
  'soda',
  'steam',
  'toxic',
  'chlorine',
  'fragment',
  'cell',
  'waste',
];

function classifyEtlRawResource(
  item: ProfileItem,
  producingRecipes: ProfileRecipe[],
  machines: Record<string, ProfileMachine>
): boolean {
  if (producingRecipes.length === 0) return true;
  if (producingRecipes.every((r) => r.inputs.length === 0)) return true;
  if (
    producingRecipes.some(
      (r) => r.inputs.length === 0 && machines[r.machineId]?.category === 'extraction'
    )
  ) {
    return true;
  }

  const names = [item.name.toLowerCase(), ...(item.aliases ?? []).map((a) => a.toLowerCase())];
  for (const n of names) {
    if (ETL_PROCESSED_WORDS.some((pw) => n.includes(pw))) continue;
    if (
      ETL_RAW_KEYWORDS.some(
        (kw) => n === kw || n.endsWith(` ${kw}`) || n.startsWith(`${kw} `)
      )
    ) {
      return true;
    }
  }
  return false;
}

const CANONICAL_FOOTPRINTS_M: Record<string, MachineFootprint> = {
  smelter: { widthM: 6, lengthM: 9, heightM: 9 },
  constructor: { widthM: 8, lengthM: 10, heightM: 8 },
  foundry: { widthM: 10, lengthM: 9, heightM: 9 },
  assembler: { widthM: 10, lengthM: 15, heightM: 11 },
  refinery: { widthM: 10, lengthM: 20, heightM: 31 },
  packager: { widthM: 8, lengthM: 8, heightM: 12 },
  'a.i. fluid packer': { widthM: 8, lengthM: 10, heightM: 12 },
  manufacturer: { widthM: 18, lengthM: 20, heightM: 12 },
  blender: { widthM: 18, lengthM: 16, heightM: 15 },
  'particle accelerator': { widthM: 24, lengthM: 38, heightM: 32 },
  converter: { widthM: 16, lengthM: 16, heightM: 16 },
  'quantum encoder': { widthM: 22, lengthM: 50, heightM: 18 },
  'miner mk.1': { widthM: 6, lengthM: 14, heightM: 18 },
  'miner mk.2': { widthM: 6, lengthM: 14, heightM: 18 },
  'miner mk.3': { widthM: 6, lengthM: 14, heightM: 18 },
  'modular miner': { widthM: 8, lengthM: 14, heightM: 18 },
  'water extractor': { widthM: 20, lengthM: 20, heightM: 26 },
  'mini water extractor': { widthM: 8, lengthM: 8, heightM: 10 },
  'oil extractor': { widthM: 10, lengthM: 16, heightM: 20 },
  'resource well pressurizer': { widthM: 20, lengthM: 20, heightM: 28 },
  'biomass burner': { widthM: 8, lengthM: 8, heightM: 7 },
  'coal-powered generator': { widthM: 10, lengthM: 26, heightM: 36 },
  'fuel-powered generator': { widthM: 20, lengthM: 20, heightM: 27 },
  'geothermal generator': { widthM: 20, lengthM: 20, heightM: 32 },
  'nuclear power plant': { widthM: 36, lengthM: 43, heightM: 49 },
  'alien power augmenter': { widthM: 28, lengthM: 28, heightM: 38 },
  'awesome sink': { widthM: 16, lengthM: 13, heightM: 24 },
  'storage container': { widthM: 5, lengthM: 10, heightM: 4 },
  'industrial storage container': { widthM: 5, lengthM: 10, heightM: 8 },
  'dimensional depot uploader': { widthM: 6, lengthM: 6, heightM: 8 },
  'faxit storage nexus': { widthM: 12, lengthM: 12, heightM: 12 },
  'conveyor rate splitter': { widthM: 4, lengthM: 4, heightM: 2 },
  crusher: { widthM: 10, lengthM: 12, heightM: 12 },
  sorter: { widthM: 12, lengthM: 16, heightM: 12 },
  'wet washer': { widthM: 10, lengthM: 18, heightM: 16 },
  'chemical reactor': { widthM: 12, lengthM: 18, heightM: 18 },
  'flexible blast furnace': { widthM: 14, lengthM: 18, heightM: 22 },
  reformer: { widthM: 12, lengthM: 18, heightM: 16 },
  composter: { widthM: 8, lengthM: 10, heightM: 8 },
  'cooking hub': { widthM: 10, lengthM: 12, heightM: 8 },
  'crop plot': { widthM: 8, lengthM: 8, heightM: 4 },
  'tree plot': { widthM: 8, lengthM: 8, heightM: 10 },
  'mycelia plot': { widthM: 8, lengthM: 8, heightM: 6 },
  'air collector': { widthM: 12, lengthM: 12, heightM: 16 },
  'atmosphere collector': { widthM: 12, lengthM: 12, heightM: 16 },
  'algal mass extractor': { widthM: 12, lengthM: 14, heightM: 10 },
  'science processor': { widthM: 12, lengthM: 16, heightM: 14 },
  'boiler mk1': { widthM: 10, lengthM: 16, heightM: 14 },
  'boiler mk2': { widthM: 12, lengthM: 18, heightM: 18 },
  'firetube steam boiler': { widthM: 10, lengthM: 16, heightM: 14 },
  'mithril watertube boiler mk.2': { widthM: 12, lengthM: 18, heightM: 18 },
  'runic aether-core boiler mk.3': { widthM: 16, lengthM: 20, heightM: 24 },
  'steam turbine mk.1': { widthM: 10, lengthM: 18, heightM: 16 },
  'steam turbine mk.2': { widthM: 14, lengthM: 22, heightM: 20 },
  'brass steam turbine': { widthM: 10, lengthM: 18, heightM: 16 },
  'mithril compound turbine': { widthM: 14, lengthM: 22, heightM: 20 },
  'astral steam dynamo': { widthM: 16, lengthM: 24, heightM: 24 },
  'water turbine mk1': { widthM: 12, lengthM: 16, heightM: 12 },
  'solar panel mk1': { widthM: 12, lengthM: 12, heightM: 6 },
  'solar panel mk2': { widthM: 12, lengthM: 12, heightM: 6 },
  'wind turbine mk.1': { widthM: 12, lengthM: 12, heightM: 24 },
  'wind turbine mk.2': { widthM: 12, lengthM: 12, heightM: 32 },
  'wind turbine mk.3': { widthM: 12, lengthM: 12, heightM: 40 },
  'timber windmill': { widthM: 10, lengthM: 10, heightM: 18 },
  'masonry windmill': { widthM: 12, lengthM: 12, heightM: 26 },
  'aether wind spire': { widthM: 12, lengthM: 12, heightM: 36 },
};

function resolveMachineFootprint(
  name: string,
  aliases: string[],
  category: MachineCategory,
  explicit?: MachineFootprint
): MachineFootprint {
  if (explicit) return explicit;
  for (const candidate of [name, ...aliases]) {
    const hit = CANONICAL_FOOTPRINTS_M[candidate.trim().toLowerCase()];
    if (hit) return hit;
  }
  switch (category) {
    case 'logistics':
      return { widthM: 6, lengthM: 8, heightM: 6 };
    case 'extraction':
      return { widthM: 10, lengthM: 14, heightM: 16 };
    case 'boiler':
      return { widthM: 12, lengthM: 16, heightM: 16 };
    case 'power':
      return { widthM: 16, lengthM: 20, heightM: 24 };
    default:
      return { widthM: 10, lengthM: 14, heightM: 12 };
  }
}

const NON_FACTORY_PRODUCERS = new Set([
  'Craft Bench',
  'Stone Workbench',
  'Equipment Workshop',
  'Timber Workshop',
  'Automated Workshop',
  'Build Gun',
  "Architect's Staff",
  'Recipe Helper',
]);

function slugify(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'unknown';
}

function splitBilingualLabel(raw: string): { displayName: string; alias?: string } {
  const trimmed = raw.trim();
  const match = trimmed.match(/^(.+?)\s*\[([^\]]+)\]\s*$/);
  if (match) {
    const displayName = match[1].trim();
    const alias = match[2].trim();
    if (alias && alias.toLowerCase() !== displayName.toLowerCase()) {
      return { displayName, alias };
    }
    return { displayName };
  }
  return { displayName: trimmed };
}

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        fields.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
  }
  fields.push(cur);
  return fields;
}

function parseCsvFile(filePath: string): Array<Record<string, string>> {
  let content = fs.readFileSync(filePath, 'utf-8');
  if (content.charCodeAt(0) === 0xfeff) content = content.slice(1);
  const lines = content.split(/\r?\n/).filter((l: string) => l.trim().length > 0);
  if (lines.length === 0) return [];
  const headers = parseCsvLine(lines[0]).map((h) => h.trim());
  const rows: Array<Record<string, string>> = [];
  for (let i = 1; i < lines.length; i++) {
    const vals = parseCsvLine(lines[i]);
    const row: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      row[headers[j]] = (vals[j] ?? '').trim();
    }
    rows.push(row);
  }
  return rows;
}

interface ParsedToken {
  amount: number;
  isFluidOrGas: boolean;
  rawName: string;
  displayName: string;
  alias?: string;
}

function parseIngredientTokens(raw: string): ParsedToken[] {
  if (!raw || !raw.trim()) return [];
  const tokens: ParsedToken[] = [];
  for (const part of raw.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const m = trimmed.match(/^([\d.]+)\s*(x|m³)\s+(.+)$/);
    if (!m) {
      throw new Error(`Unable to parse ingredient/product token: "${trimmed}"`);
    }
    const amount = Number(m[1]);
    const isFluidOrGas = m[2] === 'm³';
    const { displayName, alias } = splitBilingualLabel(m[3]);
    tokens.push({
      amount,
      isFluidOrGas,
      rawName: m[3].trim(),
      displayName,
      alias,
    });
  }
  return tokens;
}

function mapStackSize(raw?: string): number {
  switch (raw) {
    case 'SS_ONE':
      return 1;
    case 'SS_SMALL':
      return 50;
    case 'SS_MEDIUM':
      return 100;
    case 'SS_BIG':
      return 200;
    case 'SS_HUGE':
      return 500;
    case 'SS_FLUID':
      return 50000;
    default:
      return 100;
  }
}

function mapForm(raw?: string): ItemForm {
  if (raw === 'RF_LIQUID') return 'fluid';
  if (raw === 'RF_GAS') return 'gas';
  return 'solid';
}

function inferFormFromName(name: string, isFluidOrGasToken: boolean): ItemForm {
  const lower = name.toLowerCase();
  if (
    lower.includes('gas') ||
    lower.includes('steam') ||
    lower.includes('vapor') ||
    lower.includes('air') ||
    lower.includes('nitrogen') ||
    lower.includes('oxygen') ||
    lower.includes('hydrogen') ||
    lower.includes('chlorine') ||
    lower.includes('helium') ||
    lower.includes('ammonia') ||
    lower.includes('smoke') ||
    lower.includes('fume') ||
    lower.includes('photonic matter') ||
    lower.includes('starlight condensate') ||
    lower.includes('dark matter') ||
    lower.includes('void essence')
  ) {
    return isFluidOrGasToken ? 'gas' : 'solid';
  }
  if (isFluidOrGasToken) return 'fluid';
  return 'solid';
}

function loadEnUsItemMetadata(): Map<string, EnUsItemMeta> {
  const byName = new Map<string, EnUsItemMeta>();
  if (!fs.existsSync(SOURCES.enUsJson)) return byName;

  // en-US.json is UTF-16LE with BOM
  const buf = fs.readFileSync(SOURCES.enUsJson);
  const text =
    buf[0] === 0xff && buf[1] === 0xfe
      ? buf.toString('utf16le').replace(/^\uFEFF/, '')
      : buf.toString('utf8').replace(/^\uFEFF/, '');
  const sections = JSON.parse(text) as Array<{ NativeClass: string; Classes: Array<Record<string, string>> }>;

  for (const sec of sections) {
    const nc = sec.NativeClass ?? '';
    if (
      !nc.includes('Descriptor') &&
      !nc.includes('ResourceDescriptor') &&
      !nc.includes('AmmoType') &&
      !nc.includes('Equipment')
    ) {
      continue;
    }
    for (const cls of sec.Classes ?? []) {
      const displayName = (cls.mDisplayName ?? '').trim();
      if (!displayName) continue;
      const meta: EnUsItemMeta = {
        displayName,
        className: cls.ClassName ?? '',
        form: mapForm(cls.mForm),
        sinkPoints: Number(cls.mResourceSinkPoints ?? 0) || 0,
        stackSize: mapStackSize(cls.mStackSize),
      };
      byName.set(displayName.toLowerCase(), meta);
    }
  }
  return byName;
}

function loadIconCatalog(): IconCatalogEntry[] {
  if (!fs.existsSync(SOURCES.fantisIconCatalog)) return [];
  const raw = JSON.parse(fs.readFileSync(SOURCES.fantisIconCatalog, 'utf-8')) as {
    items?: IconCatalogEntry[];
  };
  return raw.items ?? [];
}

function loadGlossary(): GlossaryEntry[] {
  if (!fs.existsSync(SOURCES.fantisGlossary)) return [];
  const raw = JSON.parse(fs.readFileSync(SOURCES.fantisGlossary, 'utf-8')) as {
    entries?: GlossaryEntry[];
  };
  return raw.entries ?? [];
}

function generateFallbackSvg(
  label: string,
  accentHex: string,
  secondaryHex: string,
  category?: MachineCategory
): string {
  const words = label
    .replace(/[^A-Za-z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const initials =
    words.length >= 2
      ? (words[0][0] + words[1][0]).toUpperCase()
      : (words[0]?.slice(0, 2) ?? '??').toUpperCase();
  const safeInitials = initials.replace(/&/g, '&amp;').replace(/</g, '&lt;');

  // Crisp industrial glyph overlay for machine categories
  let glyph = '';
  if (category === 'power') {
    glyph = '<path d="M35 14L21 34h10l-2 16 14-20H33l2-16z" fill="#ffffff" fill-opacity="0.92"/>';
  } else if (category === 'boiler') {
    glyph = '<path d="M32 14c5 8 11 12 11 21a11 11 0 1 1-22 0c0-6 4-11 7-15 0 4 2 6 4 6 0-5 0-9 0-12z" fill="#ffffff" fill-opacity="0.92"/>';
  } else if (category === 'extraction') {
    glyph = '<path d="M20 20h24v6l-8 10v12h-8V36l-8-10v-6z" fill="#ffffff" fill-opacity="0.9"/>';
  } else if (category === 'production') {
    glyph = '<circle cx="32" cy="32" r="9" fill="none" stroke="#ffffff" stroke-width="4" stroke-opacity="0.9"/><circle cx="32" cy="32" r="3" fill="#ffffff"/>';
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${accentHex}" stop-opacity="0.92"/>
      <stop offset="100%" stop-color="${secondaryHex}" stop-opacity="0.92"/>
    </linearGradient>
  </defs>
  <rect x="4" y="4" width="56" height="56" rx="12" fill="url(#g)" stroke="#ffffff" stroke-opacity="0.28" stroke-width="2"/>
  ${glyph || `<text x="32" y="40" text-anchor="middle" font-family="system-ui,sans-serif" font-size="24" font-weight="700" fill="#ffffff">${safeInitials}</text>`}
</svg>`;
}

function indexFantisExportIcons(): Map<string, string> {
  const map = new Map<string, string>();
  const exportsDir = path.join(SOURCES.fantisRepoRoot, 'assets', 'exports');
  if (!fs.existsSync(exportsDir)) return map;

  function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith('_256.png')) {
        const m = entry.name.match(/^T_Icon_(?:HC_|Mono_)?(.+)_256\.png$/);
        if (!m) continue;
        const norm = m[1].toLowerCase().replace(/[^a-z0-9]/g, '');
        // Prefer full-color icons over HC/Mono variants
        const isVariant = entry.name.includes('_HC_') || entry.name.includes('_Mono_');
        if (!map.has(norm) || !isVariant) {
          map.set(norm, full);
        }
      }
    }
  }
  walk(exportsDir);
  return map;
}

function pickPrimaryProducer(rawProducedIn: string): { displayName: string; alias?: string } | null {
  const parts = rawProducedIn
    .split(';')
    .map((p) => p.trim())
    .filter(Boolean);
  for (const part of parts) {
    const parsed = splitBilingualLabel(part);
    if (!NON_FACTORY_PRODUCERS.has(parsed.displayName) && (!parsed.alias || !NON_FACTORY_PRODUCERS.has(parsed.alias))) {
      return parsed;
    }
  }
  return null;
}

function parseTier(rawTier: string, unlockedBy: string): number {
  if (rawTier && /^\d+$/.test(rawTier)) {
    return Number(rawTier);
  }
  const m = unlockedBy.match(/Tier\s+(\d+)/i);
  if (m) return Number(m[1]);
  if (/MAM/i.test(unlockedBy)) return 3;
  if (/AWESOME|Shop|Vault/i.test(unlockedBy)) return 2;
  return 0;
}

function buildProfile(
  overridePath: string,
  csvPath: string,
  enUsMeta: Map<string, EnUsItemMeta>,
  iconCatalog: IconCatalogEntry[],
  glossary: GlossaryEntry[],
  fantisExportIcons: Map<string, string>
): ModProfile {
  const override = JSON.parse(fs.readFileSync(overridePath, 'utf-8')) as ProfileOverrideFile;
  const profileDir = path.join(PUBLIC_PROFILES_DIR, override.id);
  const iconsDir = path.join(profileDir, 'icons');
  fs.mkdirSync(iconsDir, { recursive: true });

  // Index icons from FantisFactory's normalized 96x96 icon catalog
  const iconByVanilla = new Map<string, string>();
  const iconByNew = new Map<string, string>();
  for (const entry of iconCatalog) {
    if (entry.thumbOld) {
      const p = path.join(SOURCES.fantisRepoRoot, entry.thumbOld);
      if (fs.existsSync(p)) iconByVanilla.set(entry.vanillaName.toLowerCase(), p);
    }
    if (entry.thumbNew) {
      const p = path.join(SOURCES.fantisRepoRoot, entry.thumbNew);
      if (fs.existsSync(p)) iconByNew.set(entry.newName.toLowerCase(), p);
    } else if (entry.newIconPng) {
      const p = path.join(SOURCES.fantisRepoRoot, entry.newIconPng);
      if (fs.existsSync(p)) iconByNew.set(entry.newName.toLowerCase(), p);
    }
  }

  // Index glossary aliases for FantisFactory
  const glossaryAliasesByNew = new Map<string, Set<string>>();
  if (override.id === 'fantisfactory') {
    for (const g of glossary) {
      if (!g.new || !g.original) continue;
      const key = g.new.trim().toLowerCase();
      if (!glossaryAliasesByNew.has(key)) glossaryAliasesByNew.set(key, new Set());
      glossaryAliasesByNew.get(key)!.add(g.original.trim());
      if (g.abbrev && g.abbrev.trim()) {
        glossaryAliasesByNew.get(key)!.add(g.abbrev.trim());
      }
    }
  }

  const rows = parseCsvFile(csvPath);
  const items: Record<string, ProfileItem> = {};
  const itemIdByLowerName = new Map<string, string>();
  const machines: Record<string, ProfileMachine> = {};
  const machineIdByLowerName = new Map<string, string>();
  const recipes: Record<string, ProfileRecipe> = {};

  // Extract official PEP icons from Platform_Expansion_Program .smod if building the standalone PEP profile
  const pepIconByLowerName = new Map<string, Buffer>();
  if (override.id === 'pep' && fs.existsSync(SOURCES.pepSmod)) {
    const pepIconMap: Record<string, string> = {
      'atmosphere collector': 'Resources/Blender/Icons/Other/SKBK_Icon_AtmosphereHarvester.png',
      'science processor': 'Resources/Blender/Icons/Other/SKBK_Icon_ScienceFacility.png',
      'cooked science': 'Resources/Blender/Icons/Science/Icon_Science.png',
      'iron node fragment': 'Resources/Blender/Icons/Nodes/SKBK_Icon_Fragment_Iron.png',
      'copper node fragment': 'Resources/Blender/Icons/Nodes/SKBK_Icon_Fragment_Copper.png',
      'limestone node fragment': 'Resources/Blender/Icons/Nodes/SKBK_Icon_Fragment_Limestone.png',
      'coal node fragment': 'Resources/Blender/Icons/Nodes/SKBK_Icon_Fragment_Coal.png',
      'caterium node fragment': 'Resources/Blender/Icons/Nodes/SKBK_Icon_Fragment_Caterium.png',
      'raw quartz node fragment': 'Resources/Blender/Icons/Nodes/SKBK_Icon_Fragment_RawQuartz.png',
      'sulfur node fragment': 'Resources/Blender/Icons/Nodes/SKBK_Icon_Fragment_Sulfur.png',
      'bauxite node fragment': 'Resources/Blender/Icons/Nodes/SKBK_Icon_Fragment_Bauxite.png',
      'uranium node fragment': 'Resources/Blender/Icons/Nodes/SKBK_Icon_Fragment_Uranium.png',
      'sam node fragment': 'Resources/Blender/Icons/Nodes/SKBK_Icon_Fragment_SAM.png',
      'biomass node fragment': 'Resources/Blender/Icons/Nodes/SKBK_Icon_Fragment_Biomass.png',
    };
    for (const [label, entryPath] of Object.entries(pepIconMap)) {
      try {
        const buf = execFileSync('unzip', ['-p', SOURCES.pepSmod, entryPath], {
          maxBuffer: 10 * 1024 * 1024,
        });
        if (buf.length > 0) pepIconByLowerName.set(label, buf);
      } catch {
        // Fallback to generated SVG if unzip unavailable
      }
    }
  }

  function resolveIconAsset(
    id: string,
    displayName: string,
    aliases: string[] = [],
    machineCategory?: MachineCategory
  ): string {
    const pepBuf = pepIconByLowerName.get(displayName.toLowerCase());
    if (pepBuf) {
      const destName = `${id}.png`;
      const destPath = path.join(iconsDir, destName);
      fs.writeFileSync(destPath, pepBuf);
      return `/profiles/${override.id}/icons/${destName}`;
    }

    let sourcePng: string | undefined;
    if (override.id === 'fantisfactory') {
      sourcePng = iconByNew.get(displayName.toLowerCase());
      if (!sourcePng) {
        const candidates = [
          displayName,
          ...aliases,
          displayName.replace(/^Pressurized\s+/i, ''),
          displayName === 'Arcane Tribute Altar' ? 'Guild Tribute Kiln' : '',
          displayName === 'Guild Shaping Mill' ? 'Timber Sawmill' : '',
          displayName === 'Celestial Transmutation Altar' ? 'Celestial Altar' : '',
          displayName === 'Firetube Steam Boiler' ? 'Steam Boiler' : '',
          displayName === 'Brass Steam Turbine' ? 'Steam Turbine' : '',
          displayName === 'Alchemical Fuel Dynamo' ? 'Aether Combustion Engine' : '',
          displayName === 'Astral Power Conduit' ? 'Astral Power Augmenter' : '',
        ].filter(Boolean);
        for (const c of candidates) {
          const norm = c.toLowerCase().replace(/[^a-z0-9]/g, '');
          sourcePng = fantisExportIcons.get(norm);
          if (sourcePng) break;
        }
      }
      if (!sourcePng) {
        for (const a of [displayName, ...aliases]) {
          sourcePng = iconByVanilla.get(a.toLowerCase());
          if (sourcePng) break;
        }
      }
    } else {
      sourcePng = iconByVanilla.get(displayName.toLowerCase());
    }

    if (sourcePng && fs.existsSync(sourcePng)) {
      const destName = `${id}.png`;
      const destPath = path.join(iconsDir, destName);
      if (!fs.existsSync(destPath)) {
        fs.copyFileSync(sourcePng, destPath);
      }
      return `/profiles/${override.id}/icons/${destName}`;
    }

    // Generate deterministic lightweight SVG badge fallback so there are ZERO broken icons
    const destName = `${id}.svg`;
    const destPath = path.join(iconsDir, destName);
    const svg = generateFallbackSvg(
      displayName,
      override.theme.primary,
      override.theme.accent,
      machineCategory
    );
    fs.writeFileSync(destPath, svg, 'utf-8');
    return `/profiles/${override.id}/icons/${destName}`;
  }

  function ensureItem(
    displayName: string,
    isFluidOrGasToken: boolean,
    alias?: string,
    explicitForm?: ItemForm,
    allowPromoteToFluid = true
  ): string {
    const cleanName = displayName.trim();
    const lower = cleanName.toLowerCase();
    const existingId = itemIdByLowerName.get(lower);
    if (existingId) {
      const item = items[existingId];
      if (alias && alias.toLowerCase() !== lower) {
        const set = new Set(item.aliases ?? []);
        set.add(alias);
        item.aliases = Array.from(set);
      }
      if (explicitForm) {
        item.form = explicitForm;
      } else if (allowPromoteToFluid && isFluidOrGasToken && item.form === 'solid') {
        item.form = inferFormFromName(cleanName, true);
      }
      return existingId;
    }

    let id = slugify(cleanName);
    if (items[id] && items[id].name.toLowerCase() !== lower) {
      let suffix = 2;
      while (items[`${id}_${suffix}`]) suffix++;
      id = `${id}_${suffix}`;
    }

    const aliasSet = new Set<string>();
    if (alias && alias.toLowerCase() !== lower) aliasSet.add(alias);
    const gl = glossaryAliasesByNew.get(lower);
    if (gl) {
      for (const a of gl) {
        if (a.toLowerCase() !== lower) aliasSet.add(a);
      }
    }

    const aliasList = Array.from(aliasSet);
    const meta =
      enUsMeta.get(lower) ??
      aliasList.map((a) => enUsMeta.get(a.toLowerCase())).find(Boolean);

    const form: ItemForm =
      explicitForm ??
      (isFluidOrGasToken
        ? meta && meta.form !== 'solid'
          ? meta.form
          : inferFormFromName(cleanName, true)
        : meta?.form ?? 'solid');

    const sinkPoints = meta?.sinkPoints ?? (form === 'solid' ? 10 : 0);
    const stackSize = meta?.stackSize ?? (form === 'solid' ? 100 : 50000);
    const icon = resolveIconAsset(`item_${id}`, cleanName, aliasList);

    items[id] = {
      id,
      name: cleanName,
      ...(aliasList.length > 0 ? { aliases: aliasList } : {}),
      form,
      sinkPoints,
      stackSize,
      icon,
    };
    itemIdByLowerName.set(lower, id);
    return id;
  }

  // First pass: parse Building rows so we know exact mod build costs per machine display name
  const buildingCostsByLowerName = new Map<string, Array<{ itemId: string; amount: number }>>();
  for (const row of rows) {
    if (row.RecipeCategory !== 'Building') continue;
    const { displayName, alias } = splitBilingualLabel(row.RecipeName);
    const ingTokens = parseIngredientTokens(row.Ingredients);
    const cost = ingTokens.map((t) => ({
      itemId: ensureItem(t.displayName, t.isFluidOrGas, t.alias),
      amount: t.amount,
    }));
    if (cost.length > 0) {
      buildingCostsByLowerName.set(displayName.toLowerCase(), cost);
      if (alias) buildingCostsByLowerName.set(alias.toLowerCase(), cost);
    }
  }

  function ensureMachine(displayName: string, alias?: string): string {
    const cleanName = displayName.trim();
    const lower = cleanName.toLowerCase();
    const existingId = machineIdByLowerName.get(lower);
    if (existingId) {
      if (alias && alias.toLowerCase() !== lower) {
        const m = machines[existingId];
        const set = new Set(m.aliases ?? []);
        set.add(alias);
        m.aliases = Array.from(set);
      }
      return existingId;
    }

    const id = slugify(cleanName);
    const ov =
      override.machines[cleanName] ??
      (alias ? override.machines[alias] : undefined);

    const aliasSet = new Set<string>();
    if (alias && alias.toLowerCase() !== lower) aliasSet.add(alias);
    if (ov?.aliases) {
      for (const a of ov.aliases) {
        if (a.toLowerCase() !== lower) aliasSet.add(a);
      }
    }
    const gl = glossaryAliasesByNew.get(lower);
    if (gl) {
      for (const a of gl) {
        if (a.toLowerCase() !== lower) aliasSet.add(a);
      }
    }
    const aliasList = Array.from(aliasSet);

    let buildCost =
      buildingCostsByLowerName.get(lower) ??
      aliasList.map((a) => buildingCostsByLowerName.get(a.toLowerCase())).find(Boolean) ??
      [];

    if (buildCost.length === 0 && ov?.buildCost) {
      buildCost = ov.buildCost.map((c) => ({
        itemId: ensureItem(c.itemName, false),
        amount: c.amount,
      }));
    }

    const category = ov?.category ?? 'production';
    const supportsPurity =
      ov?.supportsPurity ??
      (category === 'extraction' &&
        /\b(miner|oil extractor|resource well)\b/i.test([cleanName, ...aliasList].join(' ')));
    const icon = resolveIconAsset(`machine_${id}`, cleanName, aliasList, category);
    const footprint = resolveMachineFootprint(cleanName, aliasList, category, ov?.footprint);

    machines[id] = {
      id,
      name: cleanName,
      ...(aliasList.length > 0 ? { aliases: aliasList } : {}),
      category,
      ...(ov?.logisticsRole ? { logisticsRole: ov.logisticsRole } : {}),
      ...(supportsPurity ? { supportsPurity: true } : {}),
      powerMW: ov?.powerMW ?? 15,
      ...(ov?.powerMinMW !== undefined ? { powerMinMW: ov.powerMinMW } : {}),
      ...(ov?.powerMaxMW !== undefined ? { powerMaxMW: ov.powerMaxMW } : {}),
      ...(ov?.powerGeneratedMW !== undefined ? { powerGeneratedMW: ov.powerGeneratedMW } : {}),
      somersloopSlots: ov?.somersloopSlots ?? 0,
      buildCost,
      footprint,
      icon,
    };
    machineIdByLowerName.set(lower, id);
    return id;
  }

  // Register all machines defined in overrides so extractors/power/boilers/sink always exist
  for (const [mName] of Object.entries(override.machines)) {
    ensureMachine(mName);
  }

  // Second pass: ingest all production/boiler recipes from CSV
  for (const row of rows) {
    if (row.RecipeCategory === 'Building' || row.RecipeCategory === 'FICSMAS') continue;
    const producer = pickPrimaryProducer(row.ProducedIn);
    if (!producer) continue;

    const durationSec = Number(row.CraftTimeSeconds);
    if (!Number.isFinite(durationSec) || durationSec <= 0) continue;

    const machineId = ensureMachine(producer.displayName, producer.alias);
    const inTokens = parseIngredientTokens(row.Ingredients);
    const outTokens = parseIngredientTokens(row.Products);
    if (inTokens.length === 0 && outTokens.length === 0) continue;

    const inputs = inTokens.map((t) => ({
      itemId: ensureItem(t.displayName, t.isFluidOrGas, t.alias),
      amount: t.amount,
    }));
    const outputs = outTokens.map((t) => ({
      itemId: ensureItem(t.displayName, t.isFluidOrGas, t.alias),
      amount: t.amount,
    }));

    const { displayName, alias } = splitBilingualLabel(row.RecipeName);
    // MAM unlocks Compacted Coal & Polyester Fabric have "Alternate_" in internal class name
    // in Satisfactory 1.0+, but IsAlternate=False in en-US.json. Keep consistent across all profiles!
    const isMamNonAlt =
      row.ClassName === 'Recipe_Alternate_EnrichedCoal_C' ||
      row.ClassName === 'Recipe_Alternate_PolyesterFabric_C';
    const isAlternate =
      !isMamNonAlt &&
      (row.IsAlternate.toLowerCase() === 'true' ||
        row.RecipeCategory === 'Alternate' ||
        displayName.startsWith('Alternate:'));

    const baseId = row.ClassName ? slugify(row.ClassName) : slugify(displayName);
    let recipeId = baseId;
    let dup = 2;
    while (recipes[recipeId]) {
      recipeId = `${baseId}_${dup++}`;
    }

    const powerMinMW = row.VariablePowerMinMW ? Number(row.VariablePowerMinMW) : undefined;
    const powerMaxMW = row.VariablePowerMaxMW ? Number(row.VariablePowerMaxMW) : undefined;
    const tier = parseTier(row.TechTier, row.UnlockedBy);

    const aliasList: string[] = [];
    if (alias && alias.toLowerCase() !== displayName.toLowerCase()) {
      aliasList.push(alias);
    }

    recipes[recipeId] = {
      id: recipeId,
      name: displayName,
      ...(aliasList.length > 0 ? { aliases: aliasList } : {}),
      machineId,
      durationSec,
      isAlternate,
      tier,
      inputs,
      outputs,
      ...(powerMinMW !== undefined && Number.isFinite(powerMinMW) ? { powerMinMW } : {}),
      ...(powerMaxMW !== undefined && Number.isFinite(powerMaxMW) ? { powerMaxMW } : {}),
      ...(row.UnlockedBy ? { unlockedBy: row.UnlockedBy } : {}),
    };
  }

  // Third pass: ingest extra recipes from overrides (Generators, Steam Turbines, Boilers, Extractors)
  for (const extra of override.extraRecipes ?? []) {
    const machineId = ensureMachine(extra.machineName);
    const inputs = extra.inputs.map((inp) => {
      const existing = itemIdByLowerName.get(inp.itemName.toLowerCase());
      const isFluidOrGas =
        inp.form === 'fluid' ||
        inp.form === 'gas' ||
        (existing
          ? items[existing].form !== 'solid'
          : /\b(water|steam|crude oil|liquid biofuel|turbofuel|rocket fuel|ionized fuel|acid|gas|air)\b/i.test(
              inp.itemName
            ));
      return {
        itemId: ensureItem(inp.itemName, isFluidOrGas, undefined, inp.form, false),
        amount: inp.amount,
      };
    });
    const outputs = extra.outputs.map((out) => {
      const existing = itemIdByLowerName.get(out.itemName.toLowerCase());
      const isFluidOrGas =
        out.form === 'fluid' ||
        out.form === 'gas' ||
        (existing
          ? items[existing].form !== 'solid'
          : /\b(water|steam|crude oil|liquid biofuel|turbofuel|rocket fuel|ionized fuel|acid|gas|air)\b/i.test(
              out.itemName
            ));
      return {
        itemId: ensureItem(out.itemName, isFluidOrGas, undefined, out.form, false),
        amount: out.amount,
      };
    });

    recipes[extra.id] = {
      id: extra.id,
      name: extra.name,
      ...(extra.aliases && extra.aliases.length > 0 ? { aliases: extra.aliases } : {}),
      machineId,
      durationSec: extra.durationSec,
      isAlternate: extra.isAlternate,
      tier: extra.tier,
      inputs,
      outputs,
      ...(extra.powerMinMW !== undefined ? { powerMinMW: extra.powerMinMW } : {}),
      ...(extra.powerMaxMW !== undefined ? { powerMaxMW: extra.powerMaxMW } : {}),
      ...(extra.powerGeneratedMW !== undefined ? { powerGeneratedMW: extra.powerGeneratedMW } : {}),
      ...(extra.powerBoostPercent !== undefined ? { powerBoostPercent: extra.powerBoostPercent } : {}),
    };
  }

  // Ensure complete Miner Mk.1/2/3 extraction coverage for all standard mineable solid ores present in the profile
  // (resolved by primary name OR alias so overhaul mods like FantisFactory get Timber-Frame Auger / Deep-Core Drill / Runed Deep-Bore too!)
  const findMachineByNameOrAlias = (canonicalName: string): string | undefined => {
    const target = canonicalName.toLowerCase();
    const direct = machineIdByLowerName.get(target);
    if (direct) return direct;
    for (const m of Object.values(machines)) {
      if (m.name.toLowerCase() === target) return m.id;
      if (m.aliases?.some((a) => a.toLowerCase() === target)) return m.id;
    }
    return undefined;
  };
  const findItemByNameOrAlias = (canonicalName: string): string | undefined => {
    const target = canonicalName.toLowerCase();
    const direct = itemIdByLowerName.get(target);
    if (direct) return direct;
    for (const it of Object.values(items)) {
      if (it.name.toLowerCase() === target) return it.id;
      if (it.aliases?.some((a) => a.toLowerCase() === target)) return it.id;
    }
    return undefined;
  };

  const MINEABLE_SOLID_ORES: Array<{ name: string; minTier: number }> = [
    { name: 'Iron Ore', minTier: 0 },
    { name: 'Copper Ore', minTier: 0 },
    { name: 'Limestone', minTier: 0 },
    { name: 'Coal', minTier: 3 },
    { name: 'Caterium Ore', minTier: 2 },
    { name: 'Raw Quartz', minTier: 2 },
    { name: 'Sulfur', minTier: 2 },
    { name: 'Bauxite', minTier: 7 },
    { name: 'Uranium', minTier: 8 },
    { name: 'SAM', minTier: 3 },
  ];
  const MINER_SPECS: Array<{ machineName: string; amountPerSec: number; tier: number; suffix: string }> = [
    { machineName: 'Miner Mk.1', amountPerSec: 1, tier: 0, suffix: 'mk1' },
    { machineName: 'Miner Mk.2', amountPerSec: 2, tier: 4, suffix: 'mk2' },
    { machineName: 'Miner Mk.3', amountPerSec: 4, tier: 8, suffix: 'mk3' },
  ];
  for (const spec of MINER_SPECS) {
    const mId = findMachineByNameOrAlias(spec.machineName);
    if (!mId) continue;
    const machDisplay = machines[mId].name;
    for (const ore of MINEABLE_SOLID_ORES) {
      const oreId = findItemByNameOrAlias(ore.name);
      if (!oreId) continue;
      const alreadyHas = Object.values(recipes).some(
        (r) =>
          r.machineId === mId &&
          r.inputs.length === 0 &&
          r.outputs.length === 1 &&
          r.outputs[0].itemId === oreId
      );
      if (alreadyHas) continue;
      const recId = `ext_miner_${spec.suffix}_${slugify(ore.name)}`;
      if (recipes[recId]) continue;
      const oreDisplay = items[oreId].name;
      const recName = `Extract ${oreDisplay} (${machDisplay})`;
      const vanillaAlias = `Extract ${ore.name} (${spec.machineName})`;
      recipes[recId] = {
        id: recId,
        name: recName,
        ...(vanillaAlias.toLowerCase() !== recName.toLowerCase() ? { aliases: [vanillaAlias] } : {}),
        machineId: mId,
        durationSec: 1,
        isAlternate: false,
        tier: Math.max(spec.tier, ore.minTier),
        inputs: [],
        outputs: [{ itemId: oreId, amount: spec.amountPerSec }],
      };
    }
  }

  // Prune any orphan items not referenced by any recipe or machine buildCost (keeps profile lean & fast!)
  const referencedItems = new Set<string>();
  for (const r of Object.values(recipes)) {
    for (const i of r.inputs) referencedItems.add(i.itemId);
    for (const o of r.outputs) referencedItems.add(o.itemId);
  }
  for (const m of Object.values(machines)) {
    for (const c of m.buildCost) referencedItems.add(c.itemId);
  }
  for (const itemId of Object.keys(items)) {
    if (!referencedItems.has(itemId)) {
      delete items[itemId];
    }
  }

  // Precompute isRawResource per item at ETL time so runtime Wizard has zero mod-specific string lists
  const nonPowerProducersByItem = new Map<string, ProfileRecipe[]>();
  for (const r of Object.values(recipes)) {
    const mach = machines[r.machineId];
    if (!mach || mach.category === 'power') continue;
    for (const o of r.outputs) {
      if (!nonPowerProducersByItem.has(o.itemId)) nonPowerProducersByItem.set(o.itemId, []);
      nonPowerProducersByItem.get(o.itemId)!.push(r);
    }
  }
  for (const item of Object.values(items)) {
    if (classifyEtlRawResource(item, nonPowerProducersByItem.get(item.id) ?? [], machines)) {
      item.isRawResource = true;
    }
  }

  // Normalize Hard-Drive Alternate recipe tiers so alternates never falsely unlock at Tier 0
  // before their producing machine, primary output's standard recipe, or non-raw ingredients!
  const minMachineTier = new Map<string, number>();
  const minStdItemTier = new Map<string, number>();
  const minStdPrimaryItemTier = new Map<string, number>();
  for (const r of Object.values(recipes)) {
    if (r.isAlternate) continue;
    const mach = machines[r.machineId];
    if (!mach || mach.category === 'power') continue;
    const prevM = minMachineTier.get(r.machineId);
    if (prevM === undefined || r.tier < prevM) {
      minMachineTier.set(r.machineId, r.tier);
    }
    const primaryOut = r.outputs[0];
    if (primaryOut) {
      const prevP = minStdPrimaryItemTier.get(primaryOut.itemId);
      if (prevP === undefined || r.tier < prevP) {
        minStdPrimaryItemTier.set(primaryOut.itemId, r.tier);
      }
    }
    for (const o of r.outputs) {
      const prevI = minStdItemTier.get(o.itemId);
      if (prevI === undefined || r.tier < prevI) {
        minStdItemTier.set(o.itemId, r.tier);
      }
    }
  }
  for (const r of Object.values(recipes)) {
    if (!r.isAlternate) continue;
    const machineFloor = minMachineTier.get(r.machineId) ?? 0;
    const primaryId = r.outputs[0]?.itemId ?? '';
    const primaryOutFloor =
      minStdPrimaryItemTier.get(primaryId) ?? minStdItemTier.get(primaryId) ?? 0;
    let inputFloor = 0;
    for (const inp of r.inputs) {
      if (items[inp.itemId]?.isRawResource) continue;
      const t = minStdItemTier.get(inp.itemId) ?? 0;
      if (t > inputFloor) inputFloor = t;
    }
    r.tier = Math.max(r.tier, machineFloor, primaryOutFloor, inputFloor);
  }

  // Referential integrity check (fail fast if anything is dangling)
  for (const r of Object.values(recipes)) {
    if (!machines[r.machineId]) {
      throw new Error(`[${override.id}] Recipe "${r.id}" references missing machine "${r.machineId}"`);
    }
    for (const i of [...r.inputs, ...r.outputs]) {
      if (!items[i.itemId]) {
        throw new Error(`[${override.id}] Recipe "${r.id}" references missing item "${i.itemId}"`);
      }
    }
  }
  for (const m of Object.values(machines)) {
    for (const c of m.buildCost) {
      if (!items[c.itemId]) {
        throw new Error(`[${override.id}] Machine "${m.id}" buildCost references missing item "${c.itemId}"`);
      }
    }
  }

  const profile: ModProfile = {
    id: override.id,
    name: override.name,
    version: override.version,
    theme: override.theme,
    items,
    machines,
    recipes,
    logistics: override.logistics,
  };

  fs.writeFileSync(path.join(profileDir, 'profile.json'), JSON.stringify(profile, null, 2), 'utf-8');
  return profile;
}

function main() {
  console.log('Loading shared metadata (en-US.json, icon catalog, FantisFactory glossary)...');
  const enUsMeta = loadEnUsItemMetadata();
  const iconCatalog = loadIconCatalog();
  const glossary = loadGlossary();
  const fantisExportIcons = indexFantisExportIcons();
  console.log(
    `Loaded ${enUsMeta.size} en-US items, ${iconCatalog.length} icon catalog entries, ${glossary.length} glossary entries, ${fantisExportIcons.size} export PNGs.`
  );

  const specs: Array<{ id: ModProfileId; override: string; csv: string }> = [
    { id: 'vanilla', override: path.join(OVERRIDES_DIR, 'vanilla.json'), csv: SOURCES.vanillaCsv },
    { id: 'sf_plus', override: path.join(OVERRIDES_DIR, 'sf_plus.json'), csv: SOURCES.sfPlusCsv },
    { id: 'pep', override: path.join(OVERRIDES_DIR, 'pep.json'), csv: SOURCES.vanillaCsv },
    { id: 'fantisfactory', override: path.join(OVERRIDES_DIR, 'fantisfactory.json'), csv: SOURCES.fantisCsv },
  ];

  for (const spec of specs) {
    const profile = buildProfile(
      spec.override,
      spec.csv,
      enUsMeta,
      iconCatalog,
      glossary,
      fantisExportIcons
    );
    const aliasCount = Object.values(profile.items).filter((i) => (i.aliases?.length ?? 0) > 0).length;
    console.log(
      `✓ Built [${profile.id}] "${profile.name}": ${Object.keys(profile.items).length} items (${aliasCount} with aliases), ${Object.keys(profile.machines).length} machines, ${Object.keys(profile.recipes).length} recipes.`
    );
  }
}

main();
