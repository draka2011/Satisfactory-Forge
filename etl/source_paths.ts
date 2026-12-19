/**
 * Source-path resolution for the profile ETL.
 *
 * Every ETL input resolves as:  env var override  ->  vendored snapshot in etl/sources/.
 * The vendored snapshots make `npm run etl` reproducible on any machine (including CI).
 *
 * Optional *icon* sources (FantisFactory repo export PNGs / icon thumbs, PEP .smod) have no
 * vendored copy: when they are unavailable the ETL reuses the icons already committed under
 * public/profiles/<id>/icons/.
 *
 * Refresh the vendored snapshots from your local upstream checkouts with:
 *   npm run etl:sync-sources        (copies CSV/JSON + re-extracts en-US.items.json)
 *   npm run etl:extract-enus        (only re-extracts en-US.items.json)
 */
import fs from 'node:fs';
import path from 'node:path';
import type { ItemForm } from '../src/types/profile';

export const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '..');
export const VENDORED_SOURCES_DIR = path.join(WORKSPACE_ROOT, 'etl', 'sources');

/** Vendored snapshot file names (relative to etl/sources/). */
export const VENDORED_FILES = {
  vanillaCsv: 'vanilla_satisfactory_recipes.csv',
  sfPlusCsv: 'sf_plus_recipes.csv',
  fantisCsv: 'FANTISFACTORY_RECIPES.csv',
  fantisGlossary: 'NAME_CHANGES_GLOSSARY.json',
  fantisIconCatalog: 'item_icon_catalog.json',
  enUsItems: 'en-US.items.json',
} as const;

export type VendoredSourceKey = keyof typeof VENDORED_FILES;

/** Env var that overrides each ETL input (absolute or cwd-relative path). */
export const SOURCE_ENV_VARS: Record<VendoredSourceKey, string> = {
  vanillaCsv: 'SF_FORGE_VANILLA_CSV',
  sfPlusCsv: 'SF_FORGE_SFPLUS_CSV',
  fantisCsv: 'SF_FORGE_FANTIS_CSV',
  fantisGlossary: 'SF_FORGE_FANTIS_GLOSSARY',
  fantisIconCatalog: 'SF_FORGE_FANTIS_ICON_CATALOG',
  // May point at either the slim en-US.items.json or the raw game en-US.json (UTF-16LE).
  enUsItems: 'SF_FORGE_ENUS_JSON',
};

function envPath(name: string): string | undefined {
  const v = process.env[name];
  return v && v.trim() ? path.resolve(v.trim()) : undefined;
}

/** Resolve an ETL input: env override -> vendored etl/sources/ snapshot. */
export function resolveSource(key: VendoredSourceKey): string {
  return envPath(SOURCE_ENV_VARS[key]) ?? path.join(VENDORED_SOURCES_DIR, VENDORED_FILES[key]);
}

// ---------------------------------------------------------------------------
// Upstream (local-only) locations used by `etl:sync-sources` and as optional icon sources.
// Defaults are sibling checkouts next to this repo; override with env vars.
// ---------------------------------------------------------------------------

export function upstreamSkyblockRoot(): string {
  return envPath('SF_FORGE_SKYBLOCK_ROOT') ?? path.resolve(WORKSPACE_ROOT, '..', 'SkyblockPlusRedux');
}

export function upstreamFantisRoot(): string {
  return envPath('SF_FORGE_FANTIS_ROOT') ?? path.resolve(WORKSPACE_ROOT, '..', 'fantisfactory');
}

export function upstreamSatisfactoryDir(): string {
  return (
    envPath('SF_FORGE_SATISFACTORY_DIR') ??
    '/mnt/Games/SteamLibrary/steamapps/common/Satisfactory'
  );
}

export function upstreamEnUsRaw(): string {
  return (
    envPath('SF_FORGE_ENUS_RAW') ??
    path.join(upstreamSatisfactoryDir(), 'CommunityResources', 'Docs', 'en-US.json')
  );
}

/** Optional PEP .smod archive (only used to extract 14 official PEP icons). */
export function upstreamPepSmod(): string {
  return (
    envPath('SF_FORGE_PEP_SMOD') ??
    path.join(upstreamSkyblockRoot(), 'Platform_Expansion_Program-Windows-1.1.5.smod')
  );
}

/** Upstream origin of every vendored text snapshot (except en-US, which is extracted). */
export function upstreamTextSources(): Record<Exclude<VendoredSourceKey, 'enUsItems'>, string> {
  const sky = upstreamSkyblockRoot();
  const fantis = upstreamFantisRoot();
  return {
    vanillaCsv: path.join(sky, 'vanilla_satisfactory_recipes.csv'),
    sfPlusCsv: path.join(sky, 'sf_plus_recipes.csv'),
    fantisCsv: path.join(fantis, 'docs', 'FANTISFACTORY_RECIPES.csv'),
    fantisGlossary: path.join(fantis, 'docs', 'NAME_CHANGES_GLOSSARY.json'),
    fantisIconCatalog: path.join(fantis, 'build', 'item_icons', 'item_icon_catalog.json'),
  };
}

// ---------------------------------------------------------------------------
// en-US item metadata
// ---------------------------------------------------------------------------

export interface EnUsItemMeta {
  displayName: string;
  className: string;
  form: ItemForm;
  sinkPoints: number;
  stackSize: number;
}

export interface EnUsItemsFile {
  source: string;
  items: EnUsItemMeta[];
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

function decodeJsonText(buf: Buffer): string {
  // Game en-US.json is UTF-16LE with BOM; vendored slim file is UTF-8.
  return buf[0] === 0xff && buf[1] === 0xfe
    ? buf.toString('utf16le').replace(/^\uFEFF/, '')
    : buf.toString('utf8').replace(/^\uFEFF/, '');
}

/** Extract the item fields the ETL uses from the raw game en-US.json sections. */
export function extractEnUsItems(
  sections: Array<{ NativeClass: string; Classes: Array<Record<string, string>> }>
): EnUsItemMeta[] {
  const byName = new Map<string, EnUsItemMeta>();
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
      // Last definition wins (matches historical ETL behaviour); Map keeps first-insert order.
      byName.set(displayName.toLowerCase(), {
        displayName,
        className: cls.ClassName ?? '',
        form: mapForm(cls.mForm),
        sinkPoints: Number(cls.mResourceSinkPoints ?? 0) || 0,
        stackSize: mapStackSize(cls.mStackSize),
      });
    }
  }
  return Array.from(byName.values());
}

/** Parse either a slim en-US.items.json or a raw game en-US.json into EnUsItemMeta[]. */
export function parseEnUsFile(filePath: string): EnUsItemMeta[] {
  const parsed = JSON.parse(decodeJsonText(fs.readFileSync(filePath))) as unknown;
  if (Array.isArray(parsed)) {
    return extractEnUsItems(parsed as Parameters<typeof extractEnUsItems>[0]);
  }
  const slim = parsed as Partial<EnUsItemsFile>;
  if (!slim || !Array.isArray(slim.items)) {
    throw new Error(`[etl] ${filePath} is neither a raw en-US.json nor an en-US.items.json snapshot`);
  }
  return slim.items;
}

export function serializeEnUsItems(items: EnUsItemMeta[]): string {
  const file: EnUsItemsFile = {
    source:
      'Satisfactory CommunityResources/Docs/en-US.json (slim extract: displayName, className, form, sinkPoints, stackSize). Regenerate with `npm run etl:extract-enus`.',
    items,
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}
