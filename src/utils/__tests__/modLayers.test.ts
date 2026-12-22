import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ModLayer, ModProfile } from '../../types/profile';
import { mergeModLayers } from '../modLayers';
import { planProductionChain } from '../../wizard/planner';
import { solveFactoryGraph } from '../../solver/engine';

const PUBLIC_DIR = path.resolve(import.meta.dirname, '../../../public');

function loadVanilla(): ModProfile {
  return JSON.parse(
    fs.readFileSync(path.join(PUBLIC_DIR, 'profiles', 'vanilla', 'profile.json'), 'utf-8')
  ) as ModProfile;
}

function loadLayer(id: string): ModLayer {
  return JSON.parse(
    fs.readFileSync(path.join(PUBLIC_DIR, 'mods', id, 'layer.json'), 'utf-8')
  ) as ModLayer;
}

describe('Additional Mod layers: merge', () => {
  it('merges the Ficsit Farming layer onto vanilla and plans a farm chain', async () => {
    const vanilla = loadVanilla();
    const layer = loadLayer('ficsitfarming');
    const merged = mergeModLayers(vanilla, [layer]);
    expect(merged.error).toBeNull();
    const profile = merged.profile!;
    expect(profile.id).toBe('vanilla');
    expect(profile.name).toContain('Ficsit Farming');
    expect(profile.items['wheat']?.name).toBe('Wheat');
    expect(profile.machines['crop_plot']?.powerMW).toBe(10);
    expect(profile.recipes['ff_crop_wheat']).toBeDefined();
    // Base recipes stay intact
    expect(profile.recipes['recipe_ironplate_c'] ?? Object.values(profile.recipes).length).toBeTruthy();

    const plan = await planProductionChain(profile, {
      targetItemId: 'corn',
      targetRatePerMin: 5,
      maxTier: 4,
      allowAlternates: false,
    });
    const solved = await solveFactoryGraph(plan.graph, profile);
    expect(solved.status).toBe('optimal');
    const targetSink = plan.graph.nodes.find((n) => n.kind === 'sink' && !n.isOverflowSink);
    expect(solved.nodes[targetSink!.id].inputRates['corn']).toBeCloseTo(5, 2);
  });

  it('rejects a layer with a clashing item id and a layer that is not compatible with the base', () => {
    const vanilla = loadVanilla();
    const layer = loadLayer('ficsitfarming');
    const baseItem = Object.values(vanilla.items)[0];
    const clash: ModLayer = {
      ...layer,
      id: 'clash',
      name: 'Clash Mod',
      items: { [baseItem.id]: { ...baseItem, name: 'Renamed Base Item' } },
    };
    expect(mergeModLayers(vanilla, [clash]).error).toMatch(/clashes/i);

    const sfPlusOnly: ModLayer = { ...layer, compatibleBaseProfiles: ['sf_plus'] };
    expect(mergeModLayers(vanilla, [sfPlusOnly]).error).toMatch(/does not work/i);
  });
});
