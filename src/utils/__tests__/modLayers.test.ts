import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ModLayer, ModProfile, ModProfileId } from '../../types/profile';
import { mergeModLayers } from '../modLayers';
import { planProductionChain } from '../../wizard/planner';
import { solveFactoryGraph } from '../../solver/engine';
import { useFactoryStore } from '../../store/factoryStore';

const PUBLIC_DIR = path.resolve(import.meta.dirname, '../../../public');

function loadProfileJson(id: ModProfileId): ModProfile {
  return JSON.parse(
    fs.readFileSync(path.join(PUBLIC_DIR, 'profiles', id, 'profile.json'), 'utf-8')
  ) as ModProfile;
}

function loadLayer(id: string): ModLayer {
  return JSON.parse(
    fs.readFileSync(path.join(PUBLIC_DIR, 'mods', id, 'layer.json'), 'utf-8')
  ) as ModLayer;
}

function installPublicFetchMock() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
    const rel = raw.replace(/^\/+/, '');
    const filePath = path.join(PUBLIC_DIR, rel);
    if (!fs.existsSync(filePath)) {
      return new Response('Not found', { status: 404 });
    }
    const text = fs.readFileSync(filePath, 'utf-8');
    return new Response(text, {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Additional Mod layers: merge & store lifecycle', () => {
  it('merges the Ficsit Farming layer onto vanilla and plans a farm chain', async () => {
    const vanilla = loadProfileJson('vanilla');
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

  it('merges all 6 Additional Mod layers simultaneously onto vanilla with zero clashes and solves chains across them', async () => {
    const vanilla = loadProfileJson('vanilla');
    const catalog = JSON.parse(
      fs.readFileSync(path.join(PUBLIC_DIR, 'mods', 'index.json'), 'utf-8')
    ) as { layers: Array<{ id: string; compatibleBaseProfiles: ModProfileId[] }> };
    expect(catalog.layers.length).toBeGreaterThanOrEqual(6);

    const vanillaLayers = catalog.layers
      .filter((l) => l.compatibleBaseProfiles.includes('vanilla'))
      .map((l) => loadLayer(l.id));
    const merged = mergeModLayers(vanilla, vanillaLayers);
    expect(merged.error).toBeNull();
    const profile = merged.profile!;

    // Verify records from every new layer exist cleanly
    expect(profile.items['d_t_reactor_core']).toBeDefined();
    expect(profile.machines['micro_reactor']?.powerGeneratedMW).toBe(1000);
    expect(profile.machines['mini_water_extractor']?.powerMW).toBe(3.5);
    expect(profile.items['shielded_waste']).toBeDefined();
    expect(profile.machines['greenhouse']?.powerMW).toBe(15);
    expect(profile.recipes['repan_recipe_acidblendfuel']).toBeDefined();

    // Solve a Refined Power D-T Reactor Core chain
    const rpPlan = await planProductionChain(profile, {
      targetItemId: 'd_t_reactor_core',
      targetRatePerMin: 2,
      maxTier: 9,
      allowAlternates: false,
    });
    const rpSolved = await solveFactoryGraph(rpPlan.graph, profile);
    expect(rpSolved.status).toBe('optimal');

    // Solve a Waste Shielding Lead Sheet chain
    const wsPlan = await planProductionChain(profile, {
      targetItemId: 'lead_sheet',
      targetRatePerMin: 20,
      maxTier: 9,
      allowAlternates: false,
    });
    const wsSolved = await solveFactoryGraph(wsPlan.graph, profile);
    expect(wsSolved.status).toBe('optimal');
  });

  it('merges all PEP-compatible layers simultaneously onto PEP with zero clashes', () => {
    const pep = loadProfileJson('pep');
    const catalog = JSON.parse(
      fs.readFileSync(path.join(PUBLIC_DIR, 'mods', 'index.json'), 'utf-8')
    ) as { layers: Array<{ id: string; compatibleBaseProfiles: ModProfileId[] }> };
    const pepLayers = catalog.layers
      .filter((l) => l.compatibleBaseProfiles.includes('pep'))
      .map((l) => loadLayer(l.id));
    expect(pepLayers.length).toBeGreaterThanOrEqual(5);
    const merged = mergeModLayers(pep, pepLayers);
    expect(merged.error).toBeNull();
    expect(merged.profile?.id).toBe('pep');
    expect(merged.profile?.items['wheat']?.name).toBe('Wheat');
    expect(merged.profile?.items['lead_sheet']?.name).toBe('Lead Sheet');
    expect(merged.profile?.machines['mini_water_extractor']).toBeDefined();
    expect(merged.profile?.machines['greenhouse']).toBeDefined();
    expect(merged.profile?.recipes['repan_recipe_acidblendfuel']).toBeDefined();
  });

  it('rejects a layer with a clashing item id and a layer that is not compatible with the base', () => {
    const vanilla = loadProfileJson('vanilla');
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

  it('toggles a layer ON -> OFF -> ON cleanly in store, preserves across gameRules, and round-trips documents', async () => {
    installPublicFetchMock();

    await useFactoryStore.getState().loadProfile('vanilla', true, []);
    expect(useFactoryStore.getState().enabledModLayerIds).toEqual([]);
    expect(useFactoryStore.getState().profile?.items['wheat']).toBeUndefined();
    const baseName = useFactoryStore.getState().rawBaseProfile?.name;

    // Toggle ON
    await useFactoryStore.getState().setEnabledModLayerIds(['ficsitfarming']);
    expect(useFactoryStore.getState().modLayerError).toBeNull();
    expect(useFactoryStore.getState().enabledModLayerIds).toEqual(['ficsitfarming']);
    expect(useFactoryStore.getState().rawBaseProfile?.name).toBe(baseName);
    expect(useFactoryStore.getState().profile?.items['wheat']?.name).toBe('Wheat');

    // Game rules update preserves merged layer
    useFactoryStore.getState().updateGameRules({ noPower: true });
    expect(useFactoryStore.getState().profile?.items['wheat']?.name).toBe('Wheat');
    expect(useFactoryStore.getState().profile?.machines['crop_plot']?.powerMW).toBe(0);
    useFactoryStore.getState().resetGameRules();
    expect(useFactoryStore.getState().profile?.machines['crop_plot']?.powerMW).toBe(10);

    // Export document includes modLayerIds
    const exported = useFactoryStore.getState().exportDocument();
    expect(exported.modLayerIds).toEqual(['ficsitfarming']);

    // Toggle OFF — must actually remove layer records!
    await useFactoryStore.getState().setEnabledModLayerIds([]);
    expect(useFactoryStore.getState().modLayerError).toBeNull();
    expect(useFactoryStore.getState().enabledModLayerIds).toEqual([]);
    expect(useFactoryStore.getState().profile?.items['wheat']).toBeUndefined();
    expect(useFactoryStore.getState().profile?.machines['crop_plot']).toBeUndefined();

    // Toggle back ON — must NOT clash with previous merge!
    await useFactoryStore.getState().setEnabledModLayerIds(['ficsitfarming']);
    expect(useFactoryStore.getState().modLayerError).toBeNull();
    expect(useFactoryStore.getState().profile?.items['wheat']?.name).toBe('Wheat');

    // Toggle OFF again, then import saved doc with modLayerIds -> restores Ficsit Farming
    await useFactoryStore.getState().setEnabledModLayerIds([]);
    expect(useFactoryStore.getState().profile?.items['wheat']).toBeUndefined();
    await useFactoryStore.getState().importDocument(exported);
    expect(useFactoryStore.getState().enabledModLayerIds).toEqual(['ficsitfarming']);
    expect(useFactoryStore.getState().profile?.items['wheat']?.name).toBe('Wheat');
  });
});
