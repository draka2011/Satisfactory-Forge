import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ModProfile, ModProfileId } from '../../types/profile';
import { SAVE_SCHEMA_VERSION, type SavedFactoryDocument } from '../../types/graph';
import { buildDeadlockDemoGraph, buildStarterGraph } from '../factoryStore';
import { filterRecipes, searchItems } from '../../utils/search';
import { solveFactoryGraph } from '../../solver/engine';

const PUBLIC_DIR = path.resolve(import.meta.dirname, '../../../public');

function loadProfile(id: ModProfileId): ModProfile {
  return JSON.parse(
    fs.readFileSync(path.join(PUBLIC_DIR, 'profiles', id, 'profile.json'), 'utf-8')
  ) as ModProfile;
}

describe('Phase 3 Hard Gate: Profile Switching, Bilingual Search, and Save/Load Serialization', () => {
  it('supports bilingual search on FantisFactory matching both fantasy names and [Vanilla] aliases', () => {
    const ff = loadProfile('fantisfactory');

    const byVanilla = searchItems(ff, 'iron plate');
    expect(byVanilla.some((i) => i.name === 'Wrought Iron Plate')).toBe(true);

    const byFantasy = searchItems(ff, 'wrought iron plate');
    expect(byFantasy.some((i) => i.name === 'Wrought Iron Plate')).toBe(true);

    const boilerRecipes = filterRecipes(ff, 'Firetube Steam Boiler', 10, true);
    expect(boilerRecipes.length).toBeGreaterThanOrEqual(4);

    // Tier filter hides high-tier recipes cleanly
    const t1Only = filterRecipes(ff, '', 1, false);
    expect(t1Only.every((r) => r.tier <= 1 && !r.isAlternate)).toBe(true);
  });

  it('builds valid starter graphs and round-trips JSON Save/Load cleanly across all 4 profiles', async () => {
    for (const id of ['vanilla', 'sf_plus', 'pep', 'fantisfactory'] as ModProfileId[]) {
      const profile = loadProfile(id);
      const starter = buildStarterGraph(profile);
      expect(starter.nodes.length).toBeGreaterThanOrEqual(3);
      expect(starter.edges.length).toBeGreaterThanOrEqual(2);

      const doc: SavedFactoryDocument = {
        schemaVersion: SAVE_SCHEMA_VERSION,
        profileId: id,
        name: `Test ${id}`,
        savedAt: new Date().toISOString(),
        graph: starter,
      };
      const parsed = JSON.parse(JSON.stringify(doc)) as SavedFactoryDocument;
      expect(parsed.profileId).toBe(id);
      expect(parsed.schemaVersion).toBe(SAVE_SCHEMA_VERSION);

      const res = await solveFactoryGraph(parsed.graph, profile);
      expect(res.status).toBe('optimal');
      expect(Object.values(res.edges).some((e) => e.flowPerMin > 0)).toBe(true);
    }
  });

  it('builds deadlock demos that trigger CYCLIC_DEADLOCK across all 4 profiles', async () => {
    for (const id of ['vanilla', 'sf_plus', 'pep', 'fantisfactory'] as ModProfileId[]) {
      const profile = loadProfile(id);
      const demo = buildDeadlockDemoGraph(profile);
      const res = await solveFactoryGraph(demo, profile);
      const hasCyclicDeadlock = Object.values(res.diagnosticsByEdge)
        .flat()
        .some((d) => d.code === 'CYCLIC_DEADLOCK');
      expect(hasCyclicDeadlock, `Expected CYCLIC_DEADLOCK in demo for ${id}`).toBe(true);
    }
  });
});
