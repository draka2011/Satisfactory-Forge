import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { MachineCategory, MachineFootprint, ModProfile, ModProfileId } from '../../src/types/profile';
import { VENDORED_FILES, VENDORED_SOURCES_DIR } from '../source_paths';

/**
 * D5/D6 guards: the ETL must be reproducible from vendored sources and must not rely on hidden
 * name heuristics (purity, raw resources, item form, footprints all come from explicit metadata).
 */

const ROOT = path.resolve(import.meta.dirname, '../..');
const PROFILE_IDS: ModProfileId[] = ['vanilla', 'sf_plus', 'pep', 'fantisfactory'];

// Must mirror CATEGORY_DEFAULT_FOOTPRINTS_M in etl/build_profiles.ts.
const CATEGORY_DEFAULT_FOOTPRINTS_M: Record<MachineCategory, MachineFootprint> = {
  logistics: { widthM: 6, lengthM: 8, heightM: 6 },
  extraction: { widthM: 10, lengthM: 14, heightM: 16 },
  boiler: { widthM: 12, lengthM: 16, heightM: 16 },
  power: { widthM: 16, lengthM: 20, heightM: 24 },
  production: { widthM: 10, lengthM: 14, heightM: 12 },
};
const FOOTPRINT_REQUIRED_CATEGORIES: MachineCategory[] = ['production', 'extraction', 'power', 'boiler'];
// "<profileId>:<machineId>" entries allowed to keep a generic category-default footprint.
const DEFAULT_FOOTPRINT_WHITELIST = new Set<string>([]);

const PURITY_EXTRACTOR_PATTERN = /\b(miner|oil extractor|resource well)\b/i;

function loadProfile(id: ModProfileId): ModProfile {
  return JSON.parse(
    fs.readFileSync(path.join(ROOT, 'public', 'profiles', id, 'profile.json'), 'utf-8')
  ) as ModProfile;
}

function loadOverride(id: ModProfileId): {
  machines: Record<string, { category: MachineCategory; supportsPurity?: boolean; footprint?: MachineFootprint }>;
  rawResources?: string[];
  itemForms?: Record<string, string>;
} {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'etl', 'overrides', `${id}.json`), 'utf-8'));
}

describe('D5: vendored ETL sources', () => {
  for (const [key, file] of Object.entries(VENDORED_FILES)) {
    it(`vendors ${key} (${file}) in etl/sources/`, () => {
      const p = path.join(VENDORED_SOURCES_DIR, file);
      expect(fs.existsSync(p), `Missing vendored source ${p} (run npm run etl:sync-sources)`).toBe(true);
      expect(fs.statSync(p).size).toBeGreaterThan(1000);
    });
  }

  it('en-US snapshot is the slim extract (not the raw multi-MB game file)', () => {
    const p = path.join(VENDORED_SOURCES_DIR, VENDORED_FILES.enUsItems);
    expect(fs.statSync(p).size).toBeLessThan(500_000);
    const parsed = JSON.parse(fs.readFileSync(p, 'utf-8')) as { items: Array<Record<string, unknown>> };
    expect(parsed.items.length).toBeGreaterThan(100);
    for (const it of parsed.items) {
      expect(Object.keys(it).sort()).toEqual(['className', 'displayName', 'form', 'sinkPoints', 'stackSize']);
      expect(['solid', 'fluid', 'gas']).toContain(it.form);
    }
  });

  it('build_profiles.ts contains no machine-specific absolute source paths', () => {
    const src = fs.readFileSync(path.join(ROOT, 'etl', 'build_profiles.ts'), 'utf-8');
    expect(src).not.toMatch(/['"`]\/mnt\//);
    expect(src).not.toMatch(/SteamLibrary/);
  });
});

describe('D6: explicit ETL metadata (no hidden name heuristics)', () => {
  for (const id of PROFILE_IDS) {
    describe(`Profile: ${id}`, () => {
      const profile = loadProfile(id);
      const override = loadOverride(id);
      const machines = Object.values(profile.machines);
      const recipes = Object.values(profile.recipes);

      it('every miner / oil / resource-well extractor supports purity and has ≥1 extraction recipe', () => {
        const extractors = machines.filter(
          (m) =>
            m.category === 'extraction' &&
            PURITY_EXTRACTOR_PATTERN.test([m.name, ...(m.aliases ?? [])].join(' | '))
        );
        expect(extractors.length).toBeGreaterThan(0);
        for (const m of extractors) {
          expect(m.supportsPurity, `${id}: ${m.name} must have supportsPurity: true`).toBe(true);
          const recs = recipes.filter((r) => r.machineId === m.id && r.inputs.length === 0);
          expect(recs.length, `${id}: ${m.name} has no extraction recipes`).toBeGreaterThan(0);
        }
      });

      it('supportsPurity comes from explicit override metadata only', () => {
        for (const m of machines) {
          if (!m.supportsPurity) continue;
          const ov = override.machines[m.name];
          expect(ov?.supportsPurity, `${id}: ${m.name} purity must be explicit in etl/overrides/${id}.json`).toBe(true);
          expect(m.category).toBe('extraction');
        }
      });

      it('no production/extraction/power/boiler machine uses the generic category-default footprint', () => {
        for (const m of machines) {
          if (!FOOTPRINT_REQUIRED_CATEGORIES.includes(m.category)) continue;
          if (DEFAULT_FOOTPRINT_WHITELIST.has(`${id}:${m.id}`)) continue;
          expect(override.machines[m.name]?.footprint, `${id}: ${m.name} needs an explicit footprint`).toBeDefined();
          expect(m.footprint, `${id}: ${m.name} uses the category-default footprint`).not.toEqual(
            CATEGORY_DEFAULT_FOOTPRINTS_M[m.category]
          );
        }
      });

      it('every item has a valid form and every non-solid item is fluid|gas', () => {
        for (const item of Object.values(profile.items)) {
          expect(['solid', 'fluid', 'gas'], `${id}: ${item.name} form`).toContain(item.form);
          if (item.form !== 'solid') expect(['fluid', 'gas']).toContain(item.form);
        }
      });

      it('explicit rawResources / itemForms entries reference real items with the declared flags', () => {
        const byName = new Map(Object.values(profile.items).map((i) => [i.name.toLowerCase(), i]));
        for (const name of override.rawResources ?? []) {
          const item = byName.get(name.toLowerCase());
          expect(item, `${id}: rawResources lists unknown item ${name}`).toBeDefined();
          expect(item?.isRawResource).toBe(true);
        }
        for (const [name, form] of Object.entries(override.itemForms ?? {})) {
          const item = byName.get(name.toLowerCase());
          if (item) expect(item.form, `${id}: ${name}`).toBe(form);
        }
      });
    });
  }
});
