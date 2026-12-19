import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FactoryGraph } from '../../types/graph';
import type { ModProfile, ModProfileId } from '../../types/profile';
import { solveFactoryGraph } from '../../solver/engine';
import { compileFactoryLayout } from '../compiler';
import type { LayoutOptions, PhysicalFactoryLayout } from '../types';

const PUBLIC_DIR = path.resolve(import.meta.dirname, '../../../public');

function loadProfile(id: ModProfileId): ModProfile {
  return JSON.parse(
    fs.readFileSync(path.join(PUBLIC_DIR, 'profiles', id, 'profile.json'), 'utf-8')
  ) as ModProfile;
}

function findRecipeByName(profile: ModProfile, name: string) {
  const lower = name.toLowerCase();
  const r = Object.values(profile.recipes).find(
    (rec) =>
      rec.name.toLowerCase() === lower ||
      rec.name.toLowerCase() === `alternate: ${lower}`
  );
  if (!r) throw new Error(`Recipe "${name}" not found in profile ${profile.id}`);
  return r;
}

function findItemByName(profile: ModProfile, name: string) {
  const item = Object.values(profile.items).find(
    (it) =>
      it.name.toLowerCase() === name.toLowerCase() ||
      it.aliases?.some((a) => a.toLowerCase() === name.toLowerCase())
  );
  if (!item) throw new Error(`Item "${name}" not found in profile ${profile.id}`);
  return item;
}

function buildManifoldMultiStageGraph(vanilla: ModProfile): FactoryGraph {
  const ironOre = findItemByName(vanilla, 'Iron Ore');
  const ironIngot = findItemByName(vanilla, 'Iron Ingot');
  const ironPlate = findItemByName(vanilla, 'Iron Plate');
  const ironRod = findItemByName(vanilla, 'Iron Rod');
  const screws = findItemByName(vanilla, 'Screws');
  const rip = findItemByName(vanilla, 'Reinforced Iron Plate');

  const ingotRec = findRecipeByName(vanilla, 'Iron Ingot');
  const plateRec = findRecipeByName(vanilla, 'Iron Plate');
  const rodRec = findRecipeByName(vanilla, 'Iron Rod');
  const screwRec = findRecipeByName(vanilla, 'Screws');
  const ripRec = findRecipeByName(vanilla, 'Reinforced Iron Plate');

  return {
    nodes: [
      { id: 'src_ore', kind: 'source', position: { x: 0, y: 100 }, itemId: ironOre.id, ratePerMin: 360 },
      {
        id: 'smelt_ingot',
        kind: 'machine',
        position: { x: 200, y: 100 },
        recipeId: ingotRec.id,
        machineCount: 12,
        overclock: 1,
        somersloops: 0,
      },
      {
        id: 'ctor_plate',
        kind: 'machine',
        position: { x: 450, y: 0 },
        recipeId: plateRec.id,
        machineCount: 6,
        overclock: 1,
        somersloops: 0,
      },
      {
        id: 'ctor_rod',
        kind: 'machine',
        position: { x: 450, y: 200 },
        recipeId: rodRec.id,
        machineCount: 6,
        overclock: 1,
        somersloops: 0,
      },
      {
        id: 'ctor_screw',
        kind: 'machine',
        position: { x: 700, y: 200 },
        recipeId: screwRec.id,
        machineCount: 9,
        overclock: 1,
        somersloops: 0,
      },
      {
        id: 'asm_rip',
        kind: 'machine',
        position: { x: 950, y: 100 },
        recipeId: ripRec.id,
        machineCount: 4.5,
        overclock: 1,
        somersloops: 0,
      },
      { id: 'sink_rip', kind: 'sink', position: { x: 1200, y: 100 }, itemId: rip.id },
    ],
    edges: [
      { id: 'e_ore_ingot', source: 'src_ore', target: 'smelt_ingot', itemId: ironOre.id },
      { id: 'e_ingot_plate', source: 'smelt_ingot', target: 'ctor_plate', itemId: ironIngot.id },
      { id: 'e_ingot_rod', source: 'smelt_ingot', target: 'ctor_rod', itemId: ironIngot.id },
      { id: 'e_rod_screw', source: 'ctor_rod', target: 'ctor_screw', itemId: ironRod.id },
      { id: 'e_plate_rip', source: 'ctor_plate', target: 'asm_rip', itemId: ironPlate.id },
      { id: 'e_screw_rip', source: 'ctor_screw', target: 'asm_rip', itemId: screws.id },
      { id: 'e_rip_sink', source: 'asm_rip', target: 'sink_rip', itemId: rip.id },
    ],
  };
}

function buildLoadBalancedPrimeAndMNCorridorGraph(vanilla: ModProfile): FactoryGraph {
  const ironOre = findItemByName(vanilla, 'Iron Ore');
  const ironIngot = findItemByName(vanilla, 'Iron Ingot');
  const ironPlate = findItemByName(vanilla, 'Iron Plate');
  const ingotRec = findRecipeByName(vanilla, 'Iron Ingot');
  const plateRec = findRecipeByName(vanilla, 'Iron Plate');

  // On Belt Mk.2 (120/m):
  // - 8 smelters @100% -> 2 lanes of 4 (240/m total)
  // - 10 constructors @75% -> 22.5/m each; manifold would put 5/lane, load_balanced shrinks to 4/lane
  //   with BALANCER_LOOPBACK_OVERHEAD -> 3 lanes (4 + 4 + 2), forming a 2->3 coprime corridor from smelters!
  // - Plus a 7-machine bank downstream on Belt Mk.4 or parallel branch for prime loopback merger coverage.
  return {
    nodes: [
      { id: 'src_ore', kind: 'source', position: { x: 0, y: 0 }, itemId: ironOre.id, ratePerMin: 240 },
      {
        id: 'smelt_bank',
        kind: 'machine',
        position: { x: 250, y: 0 },
        recipeId: ingotRec.id,
        machineCount: 8,
        overclock: 1,
        somersloops: 0,
      },
      {
        id: 'plate_bank',
        kind: 'machine',
        position: { x: 550, y: 0 },
        recipeId: plateRec.id,
        machineCount: 10,
        overclock: 0.75,
        somersloops: 0,
      },
      { id: 'sink_plate', kind: 'sink', position: { x: 850, y: 0 }, itemId: ironPlate.id },
    ],
    edges: [
      { id: 'e1', source: 'src_ore', target: 'smelt_bank', itemId: ironOre.id },
      { id: 'e2', source: 'smelt_bank', target: 'plate_bank', itemId: ironIngot.id },
      { id: 'e3', source: 'plate_bank', target: 'sink_plate', itemId: ironPlate.id },
    ],
  };
}

function buildCyclicFluidAwesomeSinkGraph(vanilla: ModProfile): FactoryGraph {
  const bauxite = findItemByName(vanilla, 'Bauxite');
  const water = findItemByName(vanilla, 'Water');
  const coal = findItemByName(vanilla, 'Coal');
  const aluminaSol = findItemByName(vanilla, 'Alumina Solution');
  const silica = findItemByName(vanilla, 'Silica');
  const alumScrap = findItemByName(vanilla, 'Aluminum Scrap');

  const aluminaRecipe = findRecipeByName(vanilla, 'Alumina Solution');
  const scrapRecipe = findRecipeByName(vanilla, 'Aluminum Scrap');

  return {
    nodes: [
      { id: 'src_baux', kind: 'source', position: { x: 0, y: 0 }, itemId: bauxite.id, ratePerMin: 240 },
      { id: 'src_water', kind: 'source', position: { x: 0, y: 150 }, itemId: water.id, ratePerMin: 360 },
      { id: 'src_coal', kind: 'source', position: { x: 0, y: 300 }, itemId: coal.id, ratePerMin: 240 },
      { id: 'pm_water', kind: 'priority_merger', position: { x: 200, y: 150 }, itemId: water.id },
      {
        id: 'ref_alumina',
        kind: 'machine',
        position: { x: 400, y: 100 },
        recipeId: aluminaRecipe.id,
        machineCount: 2,
        overclock: 1,
        somersloops: 0,
      },
      {
        id: 'ref_scrap',
        kind: 'machine',
        position: { x: 650, y: 100 },
        recipeId: scrapRecipe.id,
        machineCount: 1,
        overclock: 1,
        somersloops: 0,
      },
      {
        id: 'sink_silica_awesome',
        kind: 'sink',
        position: { x: 650, y: 300 },
        itemId: silica.id,
        sinkMode: 'awesome',
      },
      { id: 'sink_scrap', kind: 'sink', position: { x: 900, y: 100 }, itemId: alumScrap.id },
    ],
    edges: [
      { id: 'e_baux', source: 'src_baux', target: 'ref_alumina', itemId: bauxite.id },
      { id: 'e_fresh_w', source: 'src_water', target: 'pm_water', itemId: water.id, priority: 'secondary' },
      { id: 'e_pm_to_alum', source: 'pm_water', target: 'ref_alumina', itemId: water.id },
      { id: 'e_sol', source: 'ref_alumina', target: 'ref_scrap', itemId: aluminaSol.id },
      { id: 'e_coal', source: 'src_coal', target: 'ref_scrap', itemId: coal.id },
      { id: 'e_sil', source: 'ref_alumina', target: 'sink_silica_awesome', itemId: silica.id },
      { id: 'e_scrap', source: 'ref_scrap', target: 'sink_scrap', itemId: alumScrap.id },
      { id: 'e_loop_w', source: 'ref_scrap', target: 'pm_water', itemId: water.id, priority: 'primary' },
    ],
  };
}

function assertLayoutStructuralInvariants(layout: PhysicalFactoryLayout) {
  expect(layout.foundationSizeM).toBe(8);
  expect(layout.widthM % 8).toBe(0);
  expect(layout.heightM % 8).toBe(0);
  expect(layout.widthM).toBe(layout.bom.foundationsX * 8);
  expect(layout.heightM).toBe(layout.bom.foundationsY * 8);
  expect(layout.bom.totalFoundations).toBe(layout.bom.foundationsX * layout.bom.foundationsY);
  expect(layout.bom.fullScaleFoundations).toBeGreaterThanOrEqual(layout.bom.totalFoundations);

  // Every placed machine and logistics box fits within declared world bounds
  for (const m of layout.machines) {
    expect(m.x).toBeGreaterThanOrEqual(0);
    expect(m.y).toBeGreaterThanOrEqual(0);
    expect(m.x + m.widthM).toBeLessThanOrEqual(layout.widthM);
    expect(m.y + m.heightM).toBeLessThanOrEqual(layout.heightM);
  }
  for (const l of layout.logistics) {
    expect(l.x).toBeGreaterThanOrEqual(0);
    expect(l.y).toBeGreaterThanOrEqual(0);
    expect(l.x + l.widthM).toBeLessThanOrEqual(layout.widthM);
    expect(l.y + l.heightM).toBeLessThanOrEqual(layout.heightM);
  }
  for (const c of layout.conduits) {
    expect(c.points.length).toBeGreaterThanOrEqual(2);
    expect(c.lengthM).toBeGreaterThan(0);
  }
}

describe('Physical Factory Layout Compiler — Regression & Determinism Snapshots', () => {
  const vanilla = loadProfile('vanilla');

  it('1. Standard manifold multi-stage factory compiles deterministically with stable geometry & BOM', async () => {
    const graph = buildManifoldMultiStageGraph(vanilla);
    const solved = await solveFactoryGraph(graph, vanilla, { selectedBeltTierId: 'belt_mk3' });
    const opts: Partial<LayoutOptions> = {
      distributionMode: 'manifold',
      clockMode: 'underclock_last',
      beltTierStrategy: 'optimize_per_segment',
      megaFactoryCompact: false,
    };

    const run1 = compileFactoryLayout(graph, vanilla, solved, 'belt_mk3', 'pipe_mk2', opts);
    const run2 = compileFactoryLayout(graph, vanilla, solved, 'belt_mk3', 'pipe_mk2', opts);

    expect(run1).toEqual(run2);
    assertLayoutStructuralInvariants(run1);
    expect(run1.stageCount).toBe(6);
    expect(run1.totalPhysicalMachines).toBe(38);
    expect(run1.machines).toHaveLength(38);
    expect(run1.isCompactSummary).toBe(false);
    expect(run1.bom.splitters).toBeGreaterThan(0);
    expect(run1.bom.mergers).toBeGreaterThan(0);
    expect(run1.bom.totalBeltMeters).toBeGreaterThan(0);
  });

  it('2. Load-balanced factory with prime loopback cap & M:N coprime corridor compiles deterministically', async () => {
    const graph = buildLoadBalancedPrimeAndMNCorridorGraph(vanilla);
    const solved = await solveFactoryGraph(graph, vanilla, { selectedBeltTierId: 'belt_mk2' });
    const opts: Partial<LayoutOptions> = {
      distributionMode: 'load_balanced',
      clockMode: 'underclock_last',
      beltTierStrategy: 'optimize_per_segment',
      megaFactoryCompact: false,
    };

    const run1 = compileFactoryLayout(graph, vanilla, solved, 'belt_mk2', 'pipe_mk1', opts);
    const run2 = compileFactoryLayout(graph, vanilla, solved, 'belt_mk2', 'pipe_mk1', opts);

    expect(run1).toEqual(run2);
    assertLayoutStructuralInvariants(run1);
    expect(run1.warnings.some((w) => w.code === 'BALANCER_LOOPBACK_OVERHEAD')).toBe(true);
    expect(run1.logistics.filter((l) => l.label === 'Balancer 2→3')).toHaveLength(2);
    expect(run1.logistics.filter((l) => l.label === 'Balancer 2→3 Merge')).toHaveLength(3);
    expect(run1.logistics.some((l) => l.label === 'Manifold Splitter')).toBe(false);
  });

  it('3. Cyclic fluid factory with pipes, Priority Merger, and AWESOME Sink compiles deterministically', async () => {
    const graph = buildCyclicFluidAwesomeSinkGraph(vanilla);
    const solved = await solveFactoryGraph(graph, vanilla, {
      selectedBeltTierId: 'belt_mk4',
      selectedPipeTierId: 'pipe_mk2',
    });
    const opts: Partial<LayoutOptions> = {
      distributionMode: 'manifold',
      clockMode: 'balanced_even',
      beltTierStrategy: 'optimize_per_segment',
      megaFactoryCompact: false,
    };

    const run1 = compileFactoryLayout(graph, vanilla, solved, 'belt_mk4', 'pipe_mk2', opts);
    const run2 = compileFactoryLayout(graph, vanilla, solved, 'belt_mk4', 'pipe_mk2', opts);

    expect(run1).toEqual(run2);
    assertLayoutStructuralInvariants(run1);
    expect(run1.bom.priorityMergers).toBe(1);
    expect(run1.bom.pipeJunctions).toBeGreaterThan(0);
    expect(run1.bom.totalPipeMeters).toBeGreaterThan(0);
    expect(run1.conduits.some((c) => c.isLoopback && c.form !== 'solid')).toBe(true);
    const awesomeSink = run1.logistics.find((l) => l.sourceNodeId === 'sink_silica_awesome');
    expect(awesomeSink).toBeDefined();
    expect(awesomeSink!.badge).toBe('30 MW');
  });
});
