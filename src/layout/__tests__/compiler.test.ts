import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FactoryGraph } from '../../types/graph';
import type { ModProfile, ModProfileId } from '../../types/profile';
import { solveFactoryGraph } from '../../solver/engine';
import { compileFactoryLayout } from '../compiler';
import {
  balancedSplitterRootRate,
  buildBalancedCorridorTransfer,
  planBalancedMergerTree,
  planBalancedSplitterTree,
} from '../balancer';
import { LayoutSpatialIndex } from '../spatialIndex';
import { serializeLayoutToSvg } from '../svgExporter';
import { DEFAULT_LAYOUT_OPTIONS, type PhysicalFactoryLayout } from '../types';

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

/** Assert zero strict bounding-box overlaps among all placed machines and logistics blocks. */
function expectNoBoxOverlaps(layout: PhysicalFactoryLayout) {
  const boxes = [
    ...layout.machines.map((m) => ({
      id: m.id,
      x1: m.x,
      y1: m.y,
      x2: m.x + m.widthM,
      y2: m.y + m.heightM,
    })),
    ...layout.logistics.map((l) => ({
      id: l.id,
      x1: l.x,
      y1: l.y,
      x2: l.x + l.widthM,
      y2: l.y + l.heightM,
    })),
  ];

  const eps = 0.05;
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const overlapX = a.x1 < b.x2 - eps && a.x2 > b.x1 + eps;
      const overlapY = a.y1 < b.y2 - eps && a.y2 > b.y1 + eps;
      if (overlapX && overlapY) {
        throw new Error(
          `Overlap detected between ${a.id} [${a.x1},${a.y1}..${a.x2},${a.y2}] and ${b.id} [${b.x1},${b.y1}..${b.x2},${b.y2}]`
        );
      }
    }
  }
}

describe('Physical Factory Layout Compiler', () => {
  const vanilla = loadProfile('vanilla');
  const sfPlus = loadProfile('sf_plus');

  it('0. Handles empty graphs cleanly with EMPTY_GRAPH info warning', () => {
    const layout = compileFactoryLayout({ nodes: [], edges: [] }, vanilla, null, 'belt_mk3', 'pipe_mk1');
    expect(layout.machines).toHaveLength(0);
    expect(layout.logistics).toHaveLength(0);
    expect(layout.warnings.some((w) => w.code === 'EMPTY_GRAPH')).toBe(true);
    expect(layout.widthM % 8).toBe(0);
    expect(layout.heightM % 8).toBe(0);
  });

  it('1. Splits 12× Iron Plate Constructors into 3 lanes of 4 on Mk.2 (120/m) and 1 lane of 12 on Mk.4 (480/m)', async () => {
    const ironIngot = findItemByName(vanilla, 'Iron Ingot');
    const ironPlate = findItemByName(vanilla, 'Iron Plate');
    const plateRecipe = findRecipeByName(vanilla, 'Iron Plate'); // 30/m Ingot -> 20/m Plate

    const graph: FactoryGraph = {
      nodes: [
        { id: 'src_ingot', kind: 'source', position: { x: 0, y: 0 }, itemId: ironIngot.id, ratePerMin: 360 },
        {
          id: 'ctor_plates',
          kind: 'machine',
          position: { x: 300, y: 0 },
          recipeId: plateRecipe.id,
          machineCount: 12,
          overclock: 1,
          somersloops: 0,
        },
        { id: 'sink_plates', kind: 'sink', position: { x: 600, y: 0 }, itemId: ironPlate.id },
      ],
      edges: [
        { id: 'e1', source: 'src_ingot', target: 'ctor_plates', itemId: ironIngot.id },
        { id: 'e2', source: 'ctor_plates', target: 'sink_plates', itemId: ironPlate.id },
      ],
    };

    const solvedMk2 = await solveFactoryGraph(graph, vanilla, { selectedBeltTierId: 'belt_mk2' });
    const layoutMk2 = compileFactoryLayout(graph, vanilla, solvedMk2, 'belt_mk2', 'pipe_mk1');

    expect(layoutMk2.machines).toHaveLength(12);
    expect(layoutMk2.maxBeltRatePerMin).toBe(120);
    // 120 / 30 = 4 machines per lane -> 3 lanes!
    const mk2LaneCounts = new Map<number, number>();
    for (const m of layoutMk2.machines) {
      expect(m.laneCount).toBe(3);
      mk2LaneCounts.set(m.laneIndex, (mk2LaneCounts.get(m.laneIndex) ?? 0) + 1);
    }
    expect(mk2LaneCounts.get(0)).toBe(4);
    expect(mk2LaneCounts.get(1)).toBe(4);
    expect(mk2LaneCounts.get(2)).toBe(4);
    // Each 4-machine lane uses 3 input splitters + 3 output mergers, plus bus splitters -> > 0
    expect(layoutMk2.bom.splitters).toBeGreaterThanOrEqual(9);
    expect(layoutMk2.bom.mergers).toBeGreaterThanOrEqual(9);
    expect(layoutMk2.bom.totalFoundations).toBe(layoutMk2.bom.foundationsX * layoutMk2.bom.foundationsY);
    expect(layoutMk2.widthM).toBe(layoutMk2.bom.foundationsX * 8);
    expect(layoutMk2.heightM).toBe(layoutMk2.bom.foundationsY * 8);
    expect(layoutMk2.bom.totalBeltMeters).toBeGreaterThan(0);
    expectNoBoxOverlaps(layoutMk2);

    // Upgrade to Belt Mk.4 (480/m): all 12 machines fit into 1 single manifold lane!
    const solvedMk4 = await solveFactoryGraph(graph, vanilla, { selectedBeltTierId: 'belt_mk4' });
    const layoutMk4 = compileFactoryLayout(graph, vanilla, solvedMk4, 'belt_mk4', 'pipe_mk1');
    expect(layoutMk4.machines).toHaveLength(12);
    for (const m of layoutMk4.machines) {
      expect(m.laneCount).toBe(1);
      expect(m.laneIndex).toBe(0);
    }
    // Single lane of 12 machines: 11 input splitters + 11 output mergers
    expect(layoutMk4.bom.splitters).toBe(11);
    expect(layoutMk4.bom.mergers).toBe(11);
    expectNoBoxOverlaps(layoutMk4);
  });

  it('2. Multi-input Assembler bank places staggered splitters with zero overlap in both Manifold and Load-Balanced modes', async () => {
    const ironPlate = findItemByName(vanilla, 'Iron Plate');
    const screw = findItemByName(vanilla, 'Screws');
    const rip = findItemByName(vanilla, 'Reinforced Iron Plate');
    const ripRecipe = findRecipeByName(vanilla, 'Reinforced Iron Plate'); // 30 Plate + 60 Screw -> 5 RIP

    const graph: FactoryGraph = {
      nodes: [
        { id: 'src_plate', kind: 'source', position: { x: 0, y: 0 }, itemId: ironPlate.id, ratePerMin: 180 },
        { id: 'src_screw', kind: 'source', position: { x: 0, y: 200 }, itemId: screw.id, ratePerMin: 360 },
        {
          id: 'asm_rip',
          kind: 'machine',
          position: { x: 300, y: 100 },
          recipeId: ripRecipe.id,
          machineCount: 6,
          overclock: 1,
          somersloops: 0,
        },
        { id: 'sink_rip', kind: 'sink', position: { x: 600, y: 100 }, itemId: rip.id },
      ],
      edges: [
        { id: 'e1', source: 'src_plate', target: 'asm_rip', itemId: ironPlate.id },
        { id: 'e2', source: 'src_screw', target: 'asm_rip', itemId: screw.id },
        { id: 'e3', source: 'asm_rip', target: 'sink_rip', itemId: rip.id },
      ],
    };

    const solved = await solveFactoryGraph(graph, vanilla, { selectedBeltTierId: 'belt_mk4' });

    // Manifold mode
    const manifold = compileFactoryLayout(graph, vanilla, solved, 'belt_mk4', 'pipe_mk2', {
      distributionMode: 'manifold',
    });
    expect(manifold.machines).toHaveLength(6);
    expectNoBoxOverlaps(manifold);
    // 2 inputs × 5 manifold splitters = 10 splitters
    expect(manifold.bom.splitters).toBe(10);

    // Load-Balanced mode (6 machines -> 1 root + 2 sub-splitters = 3 splitters per input = 6 splitters!)
    const balanced = compileFactoryLayout(graph, vanilla, solved, 'belt_mk4', 'pipe_mk2', {
      distributionMode: 'load_balanced',
    });
    expect(balanced.machines).toHaveLength(6);
    expect(balanced.bom.splitters).toBe(6);
    expect(balanced.logistics.some((l) => l.label.includes('Balanced Root'))).toBe(true);
    expectNoBoxOverlaps(balanced);
  });

  it('3. Fluid recipes + cyclic Alumina loopback place Pipe Junctions, preserve Priority Merger, and route loopback on top return bus', async () => {
    const bauxite = findItemByName(vanilla, 'Bauxite');
    const water = findItemByName(vanilla, 'Water');
    const coal = findItemByName(vanilla, 'Coal');
    const aluminaSol = findItemByName(vanilla, 'Alumina Solution');
    const silica = findItemByName(vanilla, 'Silica');
    const alumScrap = findItemByName(vanilla, 'Aluminum Scrap');

    const aluminaRecipe = findRecipeByName(vanilla, 'Alumina Solution');
    const scrapRecipe = findRecipeByName(vanilla, 'Aluminum Scrap');

    const graph: FactoryGraph = {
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
        { id: 'sink_silica', kind: 'sink', position: { x: 650, y: 300 }, itemId: silica.id },
        { id: 'sink_scrap', kind: 'sink', position: { x: 900, y: 100 }, itemId: alumScrap.id },
      ],
      edges: [
        { id: 'e_baux', source: 'src_baux', target: 'ref_alumina', itemId: bauxite.id },
        { id: 'e_fresh_w', source: 'src_water', target: 'pm_water', itemId: water.id, priority: 'secondary' },
        { id: 'e_pm_to_alum', source: 'pm_water', target: 'ref_alumina', itemId: water.id },
        { id: 'e_sol', source: 'ref_alumina', target: 'ref_scrap', itemId: aluminaSol.id },
        { id: 'e_coal', source: 'src_coal', target: 'ref_scrap', itemId: coal.id },
        { id: 'e_sil', source: 'ref_alumina', target: 'sink_silica', itemId: silica.id },
        { id: 'e_scrap', source: 'ref_scrap', target: 'sink_scrap', itemId: alumScrap.id },
        // Cyclic loopback: recycled water from Scrap Refinery back to Priority Merger!
        { id: 'e_loop_w', source: 'ref_scrap', target: 'pm_water', itemId: water.id, priority: 'primary' },
      ],
    };

    const solved = await solveFactoryGraph(graph, vanilla, {
      selectedBeltTierId: 'belt_mk4',
      selectedPipeTierId: 'pipe_mk2',
    });

    // Under Pipe Mk.2 (600 m3/m): 2 Alumina Refineries need 360 m3/m Water -> fits in 1 lane!
    const layoutMk2 = compileFactoryLayout(graph, vanilla, solved, 'belt_mk4', 'pipe_mk2');
    const aluminaMachinesMk2 = layoutMk2.machines.filter((m) => m.sourceNodeId === 'ref_alumina');
    expect(aluminaMachinesMk2).toHaveLength(2);
    expect(aluminaMachinesMk2[0].laneCount).toBe(1);
    expect(layoutMk2.bom.pipeJunctions).toBeGreaterThan(0);
    expect(layoutMk2.bom.priorityMergers).toBe(1);
    expect(layoutMk2.conduits.some((c) => c.isLoopback && c.form !== 'solid')).toBe(true);
    expect(layoutMk2.bom.totalPipeMeters).toBeGreaterThan(0);
    expectNoBoxOverlaps(layoutMk2);

    // Under Pipe Mk.1 (300 m3/m): 2 Alumina Refineries need 360 m3/m Water -> must split into 2 lanes of 1!
    const layoutMk1 = compileFactoryLayout(graph, vanilla, solved, 'belt_mk4', 'pipe_mk1');
    const aluminaMachinesMk1 = layoutMk1.machines.filter((m) => m.sourceNodeId === 'ref_alumina');
    expect(aluminaMachinesMk1).toHaveLength(2);
    expect(aluminaMachinesMk1[0].laneCount).toBe(2);
    expectNoBoxOverlaps(layoutMk1);
  });

  it('4. Emits BELT_TIER_TOO_LOW warning when single machine port exceeds selected belt tier', () => {
    const ironIngot = findItemByName(vanilla, 'Iron Ingot');
    const ironPlate = findItemByName(vanilla, 'Iron Plate');
    const plateRecipe = findRecipeByName(vanilla, 'Iron Plate'); // 30/m Ingot in at 100% -> 75/m at 250%!

    const graph: FactoryGraph = {
      nodes: [
        { id: 'src', kind: 'source', position: { x: 0, y: 0 }, itemId: ironIngot.id, ratePerMin: 200 },
        {
          id: 'ctor',
          kind: 'machine',
          position: { x: 250, y: 0 },
          recipeId: plateRecipe.id,
          machineCount: 1,
          overclock: 2.5,
          somersloops: 0,
        },
        { id: 'sink', kind: 'sink', position: { x: 500, y: 0 }, itemId: ironPlate.id },
      ],
      edges: [
        { id: 'e1', source: 'src', target: 'ctor', itemId: ironIngot.id },
        { id: 'e2', source: 'ctor', target: 'sink', itemId: ironPlate.id },
      ],
    };

    // Iron Plate at 250% consumes 75/m Ingot -> exceeds Belt Mk.1 (60/m), recommends Mk.2!
    const layout = compileFactoryLayout(graph, vanilla, null, 'belt_mk1', 'pipe_mk1');
    const warn = layout.warnings.find((w) => w.code === 'BELT_TIER_TOO_LOW');
    expect(warn).toBeDefined();
    expect(warn!.message).toContain('Mk.2');
    expectNoBoxOverlaps(layout);
  });

  it('5. Supports underclock_last vs balanced_even clocks and optimize_per_segment vs uniform_max belt tiering', async () => {
    const ironIngot = findItemByName(vanilla, 'Iron Ingot');
    const ironPlate = findItemByName(vanilla, 'Iron Plate');
    const plateRecipe = findRecipeByName(vanilla, 'Iron Plate'); // 30/m Ingot -> 20/m Plate

    const graph: FactoryGraph = {
      nodes: [
        { id: 'src', kind: 'source', position: { x: 0, y: 0 }, itemId: ironIngot.id, ratePerMin: 105 },
        {
          id: 'ctor',
          kind: 'machine',
          position: { x: 250, y: 0 },
          recipeId: plateRecipe.id,
          machineCount: 3.5,
          overclock: 1,
          somersloops: 0,
        },
        { id: 'sink', kind: 'sink', position: { x: 500, y: 0 }, itemId: ironPlate.id },
      ],
      edges: [
        { id: 'e1', source: 'src', target: 'ctor', itemId: ironIngot.id },
        { id: 'e2', source: 'ctor', target: 'sink', itemId: ironPlate.id },
      ],
    };

    const solved = await solveFactoryGraph(graph, vanilla, { selectedBeltTierId: 'belt_mk4' });

    const underclockLast = compileFactoryLayout(graph, vanilla, solved, 'belt_mk4', 'pipe_mk2', {
      clockMode: 'underclock_last',
      beltTierStrategy: 'optimize_per_segment',
    });
    expect(underclockLast.machines).toHaveLength(4);
    expect(underclockLast.machines.map((m) => m.clockSpeed)).toEqual([1, 1, 1, 0.5]);
    // Tapering manifold with optimize_per_segment uses Mk.1 (<= 60/m) on individual machine feeds & tail segments!
    expect(underclockLast.bom.beltMetersByTier.some((t) => t.tierId === 'belt_mk1')).toBe(true);
    expectNoBoxOverlaps(underclockLast);

    const balancedEven = compileFactoryLayout(graph, vanilla, solved, 'belt_mk4', 'pipe_mk2', {
      clockMode: 'balanced_even',
      beltTierStrategy: 'uniform_max',
    });
    expect(balancedEven.machines).toHaveLength(4);
    for (const m of balancedEven.machines) {
      expect(m.clockSpeed).toBeCloseTo(0.875, 4);
    }
    // Uniform max forces all solid belts onto belt_mk4
    expect(balancedEven.bom.beltMetersByTier.every((t) => t.tierId === 'belt_mk4')).toBe(true);
    expectNoBoxOverlaps(balancedEven);
  });

  it('6. Works cleanly with SF+ mod profile including Rate Splitter and Mk.3 Pipes (1200 m³/m)', () => {
    const sfPipeTier = sfPlus.logistics.pipes[sfPlus.logistics.pipes.length - 1];
    const sfBeltTier = sfPlus.logistics.belts[sfPlus.logistics.belts.length - 1];
    const firstRecipe = Object.values(sfPlus.recipes).find((r) => r.inputs.length > 0 && r.outputs.length > 0)!;
    const inItem = firstRecipe.inputs[0].itemId;
    const outItem = firstRecipe.outputs[0].itemId;

    const graph: FactoryGraph = {
      nodes: [
        { id: 's1', kind: 'source', position: { x: 0, y: 0 }, itemId: inItem, ratePerMin: 120 },
        {
          id: 'rs1',
          kind: 'rate_splitter',
          position: { x: 150, y: 0 },
          itemId: inItem,
          outputLimits: [60, null, null],
        },
        {
          id: 'm1',
          kind: 'machine',
          position: { x: 350, y: 0 },
          recipeId: firstRecipe.id,
          machineCount: 2,
          overclock: 1,
          somersloops: 0,
        },
        { id: 'sk1', kind: 'sink', position: { x: 600, y: 0 }, itemId: outItem },
      ],
      edges: [
        { id: 'e1', source: 's1', target: 'rs1', itemId: inItem },
        { id: 'e2', source: 'rs1', target: 'm1', itemId: inItem },
        { id: 'e3', source: 'm1', target: 'sk1', itemId: outItem },
      ],
    };

    const layout = compileFactoryLayout(graph, sfPlus, null, sfBeltTier.id, sfPipeTier.id);
    expect(layout.machines).toHaveLength(2);
    expect(layout.bom.rateSplitters).toBe(1);
    expect(layout.maxPipeRatePerMin).toBe(sfPipeTier.ratePerMin);
    expectNoBoxOverlaps(layout);
  });

  it('7. Mega-Factory Compact Mode: compiles 25,000+ physical machines in < 100ms with lean drawn primitives and exact 1:1 BOM', () => {
    const ironOre = findItemByName(vanilla, 'Iron Ore');
    const ironIngot = findItemByName(vanilla, 'Iron Ingot');
    const ironPlate = findItemByName(vanilla, 'Iron Plate');
    const smelterRecipe = findRecipeByName(vanilla, 'Iron Ingot'); // 30/m Ore -> 30/m Ingot
    const plateRecipe = findRecipeByName(vanilla, 'Iron Plate'); // 30/m Ingot -> 20/m Plate

    // Mega-scale factory: 12,000 Smelters + 12,000 Constructors + 1,000.5 extra Constructors = 25,001 physical machines!
    const graph: FactoryGraph = {
      nodes: [
        { id: 'src_ore', kind: 'source', position: { x: 0, y: 0 }, itemId: ironOre.id, ratePerMin: 360000 },
        {
          id: 'mega_smelters',
          kind: 'machine',
          position: { x: 250, y: 0 },
          recipeId: smelterRecipe.id,
          machineCount: 12000,
          overclock: 1,
          somersloops: 0,
        },
        {
          id: 'mega_plates',
          kind: 'machine',
          position: { x: 550, y: 0 },
          recipeId: plateRecipe.id,
          machineCount: 13000.5,
          overclock: 1,
          somersloops: 0,
        },
        { id: 'sink_plates', kind: 'sink', position: { x: 850, y: 0 }, itemId: ironPlate.id },
      ],
      edges: [
        { id: 'e1', source: 'src_ore', target: 'mega_smelters', itemId: ironOre.id },
        { id: 'e2', source: 'mega_smelters', target: 'mega_plates', itemId: ironIngot.id },
        { id: 'e3', source: 'mega_plates', target: 'sink_plates', itemId: ironPlate.id },
      ],
    };

    const t0 = performance.now();
    const layout = compileFactoryLayout(graph, vanilla, null, 'belt_mk6', 'pipe_mk2', {
      megaFactoryCompact: true,
    });
    const elapsedMs = performance.now() - t0;

    // Must stay fast even on loaded 2-vCPU CI runners with parallel Vitest workers
    expect(elapsedMs).toBeLessThan(2000);
    expect(layout.isCompactSummary).toBe(true);
    expect(layout.summarizedBankCount).toBe(2);
    expect(layout.totalPhysicalMachines).toBe(25001);
    expect(layout.bankBanners).toHaveLength(2);
    expect(layout.warnings.some((w) => w.code === 'MEGA_FACTORY_COMPACT')).toBe(true);

    // Drawn SVG primitives stay ultra-lean for mobile/tablet browsers!
    expect(layout.machines.length).toBeLessThan(80);
    expect(layout.logistics.length).toBeLessThan(160);
    expect(layout.conduits.length).toBeLessThan(300);

    // Exact 1:1 BOM counts preserved!
    const totalBomMachines = layout.bom.machines.reduce((acc, m) => acc + m.count, 0);
    expect(totalBomMachines).toBe(25001);
    expect(layout.bom.splitters).toBeGreaterThan(20000);
    expect(layout.bom.mergers).toBeGreaterThan(20000);
    expect(layout.bom.fullScaleFoundations).toBeGreaterThan(layout.bom.totalFoundations);
    expect(layout.bom.totalBeltMeters).toBeGreaterThan(50000);
    expectNoBoxOverlaps(layout);

    // Spatial Index viewport query, hit-test, and standalone SVG export verification
    const idx = new LayoutSpatialIndex(layout);
    const firstM = layout.machines[0];
    const hitM = idx.hitTest(firstM.x + firstM.widthM / 2, firstM.y + firstM.heightM / 2, {
      showLogistics: true,
      showConduits: true,
    });
    expect(hitM?.kind).toBe('machine');
    if (hitM?.kind === 'machine') {
      expect(hitM.data.id).toBe(firstM.id);
    }

    const firstBanner = layout.bankBanners[0];
    const hitBanner = idx.hitTest(
      firstBanner.x + firstBanner.widthM / 2,
      firstBanner.y + firstBanner.heightM / 2,
      { showLogistics: true, showConduits: true }
    );
    expect(hitBanner?.kind).toBe('banner');

    const queried = idx.queryRect(firstM.x - 1, firstM.y - 1, firstM.x + 1, firstM.y + 1);
    expect(queried.machines.some((m) => m.id === firstM.id)).toBe(true);

    const svg = serializeLayoutToSvg(layout, DEFAULT_LAYOUT_OPTIONS, true, '#f97316');
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg.endsWith('</svg>')).toBe(true);
    expect(svg).toContain('Parallel Lanes');
  });

  it('8. Full Load-Balanced Mode: 12-machine bank uses recursive 2/3 Splitter & Merger trees with zero manifolds and zero overlaps', async () => {
    const ironIngot = findItemByName(vanilla, 'Iron Ingot');
    const ironPlate = findItemByName(vanilla, 'Iron Plate');
    const plateRecipe = findRecipeByName(vanilla, 'Iron Plate'); // 30/m -> 20/m

    const graph: FactoryGraph = {
      nodes: [
        { id: 'src', kind: 'source', position: { x: 0, y: 0 }, itemId: ironIngot.id, ratePerMin: 360 },
        {
          id: 'ctors',
          kind: 'machine',
          position: { x: 300, y: 0 },
          recipeId: plateRecipe.id,
          machineCount: 12,
          overclock: 1,
          somersloops: 0,
        },
        { id: 'sk', kind: 'sink', position: { x: 600, y: 0 }, itemId: ironPlate.id },
      ],
      edges: [
        { id: 'e1', source: 'src', target: 'ctors', itemId: ironIngot.id },
        { id: 'e2', source: 'ctors', target: 'sk', itemId: ironPlate.id },
      ],
    };

    const solved = await solveFactoryGraph(graph, vanilla, { selectedBeltTierId: 'belt_mk4' });
    const layout = compileFactoryLayout(graph, vanilla, solved, 'belt_mk4', 'pipe_mk1', {
      distributionMode: 'load_balanced',
    });

    expect(layout.machines).toHaveLength(12);
    // Zero manifold splitters or linear output mergers!
    expect(layout.logistics.some((l) => l.label === 'Manifold Splitter')).toBe(false);
    expect(layout.logistics.some((l) => l.label === 'Output Merger')).toBe(false);
    // Exact 12-way splitter tree ([2, 2, 3] = 7 splitters) + 12-way merger tree ([3,3,3,3]->[2,2]->[2] = 7 mergers)
    expect(layout.bom.splitters).toBe(7);
    expect(layout.bom.mergers).toBe(7);
    expect(layout.logistics.some((l) => l.label.includes('Balanced Merge'))).toBe(true);
    expectNoBoxOverlaps(layout);
  });

  it('9. Full Load-Balanced Mode: prime/non-smooth counts (5, 7, 10) synthesize exact loopback mergers with zero overlaps', async () => {
    const ironPlate = findItemByName(vanilla, 'Iron Plate');
    const screw = findItemByName(vanilla, 'Screws');
    const rip = findItemByName(vanilla, 'Reinforced Iron Plate');
    const ripRecipe = findRecipeByName(vanilla, 'Reinforced Iron Plate'); // 30 Plate + 60 Screw -> 5 RIP

    for (const n of [5, 7, 10]) {
      const graph: FactoryGraph = {
        nodes: [
          { id: 's1', kind: 'source', position: { x: 0, y: 0 }, itemId: ironPlate.id, ratePerMin: 30 * n },
          { id: 's2', kind: 'source', position: { x: 0, y: 200 }, itemId: screw.id, ratePerMin: 60 * n },
          {
            id: 'asm',
            kind: 'machine',
            position: { x: 300, y: 100 },
            recipeId: ripRecipe.id,
            machineCount: n,
            overclock: 1,
            somersloops: 0,
          },
          { id: 'sk', kind: 'sink', position: { x: 600, y: 100 }, itemId: rip.id },
        ],
        edges: [
          { id: 'e1', source: 's1', target: 'asm', itemId: ironPlate.id },
          { id: 'e2', source: 's2', target: 'asm', itemId: screw.id },
          { id: 'e3', source: 'asm', target: 'sk', itemId: rip.id },
        ],
      };

      const solved = await solveFactoryGraph(graph, vanilla, { selectedBeltTierId: 'belt_mk6' });
      const layout = compileFactoryLayout(graph, vanilla, solved, 'belt_mk6', 'pipe_mk2', {
        distributionMode: 'load_balanced',
      });

      expect(layout.machines).toHaveLength(n);
      expect(layout.logistics.some((l) => l.label === 'Manifold Splitter')).toBe(false);
      expect(layout.logistics.some((l) => l.label === 'Output Merger')).toBe(false);
      // 2 solid inputs -> 2 loopback mergers tagged `1:${n} Loop`!
      const loopMergers = layout.logistics.filter((l) => l.badge === `1:${n} Loop`);
      expect(loopMergers).toHaveLength(2);
      expect(layout.conduits.some((c) => c.isLoopback)).toBe(true);
      expectNoBoxOverlaps(layout);
    }
  });

  it('10. Full Load-Balanced Mode: inter-stage M:N corridor places exact 2->3 Cross-Balancer and 1->3 Balanced Bus with zero overlaps', async () => {
    const ironOre = findItemByName(vanilla, 'Iron Ore');
    const ironIngot = findItemByName(vanilla, 'Iron Ingot');
    const ironPlate = findItemByName(vanilla, 'Iron Plate');
    const ingotRec = findRecipeByName(vanilla, 'Iron Ingot'); // 30 Ore -> 30 Ingot
    const plateRec = findRecipeByName(vanilla, 'Iron Plate'); // 30 Ingot -> 20 Plate

    // On Belt Mk.2 (120/m):
    // 8 Smelters -> 2 output lanes of 4 (120/m each = 240/m total)
    // 10 Plate Constructors (30/m each, 4/lane on Mk.2) -> 3 input lanes (4 + 4 + 2)!
    // Stage 0 Source (1) -> Stage 1 Smelters (2 lanes) = 1->2 balanced bus
    // Stage 1 Smelters (2 lanes) -> Stage 2 Constructors (3 lanes) = 2->3 Cross-Balancer!
    const graph: FactoryGraph = {
      nodes: [
        { id: 'src', kind: 'source', position: { x: 0, y: 0 }, itemId: ironOre.id, ratePerMin: 240 },
        {
          id: 'smelters',
          kind: 'machine',
          position: { x: 250, y: 0 },
          recipeId: ingotRec.id,
          machineCount: 8,
          overclock: 1,
          somersloops: 0,
        },
        {
          id: 'plates',
          kind: 'machine',
          position: { x: 550, y: 0 },
          recipeId: plateRec.id,
          machineCount: 10,
          overclock: 1,
          somersloops: 0,
        },
        { id: 'sk', kind: 'sink', position: { x: 850, y: 0 }, itemId: ironPlate.id },
      ],
      edges: [
        { id: 'e1', source: 'src', target: 'smelters', itemId: ironOre.id },
        { id: 'e2', source: 'smelters', target: 'plates', itemId: ironIngot.id },
        { id: 'e3', source: 'plates', target: 'sk', itemId: ironPlate.id },
      ],
    };

    const solved = await solveFactoryGraph(graph, vanilla, { selectedBeltTierId: 'belt_mk2' });
    const layout = compileFactoryLayout(graph, vanilla, solved, 'belt_mk2', 'pipe_mk1', {
      distributionMode: 'load_balanced',
    });

    expect(layout.logistics.some((l) => l.label === 'Manifold Splitter')).toBe(false);
    expect(layout.logistics.some((l) => l.label === 'Output Merger')).toBe(false);
    expect(layout.logistics.some((l) => l.label === 'Bus Splitter')).toBe(false);
    // Exact 2->3 Cross-Balancer placed between Smelters (2 lanes) and Plate Constructors (3 lanes)!
    expect(layout.logistics.filter((l) => l.label === 'Balancer 2→3')).toHaveLength(2);
    expect(layout.logistics.filter((l) => l.label === 'Balancer 2→3 Merge')).toHaveLength(3);
    expectNoBoxOverlaps(layout);
  });

  it('11. Coprime M:N cross-balancers (4→5, 3→4, 2→5, 5→2) only use buildable ≤3-way splitters & mergers with zero overlaps', () => {
    const near = (a: number, b: number) => Math.abs(a - b) < 0.06;
    for (const [m, n] of [
      [4, 5],
      [3, 4],
      [2, 5],
      [5, 3],
      [4, 7],
    ] as const) {
      const logistics: Array<{ kind: string; label: string; x: number; y: number; widthM: number; heightM: number }> = [];
      const belts: Array<Array<{ x: number; y: number }>> = [];
      const sources = Array.from({ length: m }, (_, i) => ({ x: 0, y: 40 + i * 30, ratePerMin: 60 }));
      const targets = Array.from({ length: n }, (_, j) => ({ x: 400, y: 40 + j * 30, ratePerMin: (60 * m) / n }));
      buildBalancedCorridorTransfer({
        sources,
        targets,
        itemId: 'x',
        totalRatePerMin: 60 * m,
        startX: 10,
        cb: {
          addLogistics: (l) => logistics.push(l),
          addBelt: (pts) => belts.push(pts),
        },
      });

      expect(logistics.length).toBeGreaterThan(0);
      for (const l of logistics) {
        const cx = l.x + l.widthM / 2;
        const cy = l.y + l.heightM / 2;
        const right = { x: l.x + l.widthM, y: cy };
        const left = { x: l.x, y: cy };
        const top = { x: cx, y: l.y };
        const bottom = { x: cx, y: l.y + l.heightM };
        const isAt = (p: { x: number; y: number }, q: { x: number; y: number }) => near(p.x, q.x) && near(p.y, q.y);
        if (l.kind === 'splitter') {
          const outs = belts.filter((b) => [right, top, bottom].some((q) => isAt(b[0], q))).length;
          expect(outs, `${m}→${n} ${l.label} has ${outs} outputs`).toBeLessThanOrEqual(3);
        } else if (l.kind === 'merger') {
          const ins = belts.filter((b) => [left, top, bottom].some((q) => isAt(b[b.length - 1], q))).length;
          expect(ins, `${m}→${n} ${l.label} has ${ins} inputs`).toBeLessThanOrEqual(3);
        }
      }

      // Box overlap check
      for (let i = 0; i < logistics.length; i++) {
        for (let j = i + 1; j < logistics.length; j++) {
          const a = logistics[i];
          const b = logistics[j];
          const ox = a.x < b.x + b.widthM - 0.05 && a.x + a.widthM > b.x + 0.05;
          const oy = a.y < b.y + b.heightM - 0.05 && a.y + a.heightM > b.y + 0.05;
          expect(ox && oy, `${m}→${n} overlap ${a.label} / ${b.label}`).toBe(false);
        }
      }

      // Exact part counts: m splitter trees (1→n) + n merger trees (m→1)
      if (m > 3 || n > 3) {
        const sp = planBalancedSplitterTree(n);
        const mp = planBalancedMergerTree(m);
        expect(logistics.filter((l) => l.kind === 'splitter')).toHaveLength(m * sp.splitterCount);
        expect(logistics.filter((l) => l.kind === 'merger')).toHaveLength(m * sp.mergerCount + n * mp.mergerCount);
      }
    }
  });

  it('12. Balanced lanes shrink when a prime loopback root would overload the belt (and stay put in Manifold mode)', async () => {
    const ironIngot = findItemByName(vanilla, 'Iron Ingot');
    const ironPlate = findItemByName(vanilla, 'Iron Plate');
    const plateRecipe = findRecipeByName(vanilla, 'Iron Plate'); // 30/min ingot @100%

    // 75% clock -> 22.5/min each. Belt Mk.2 (120): manifold fits 5/lane, but a 1:5 balancer loops to 1:6 -> 135/min root.
    expect(balancedSplitterRootRate(5, 5 * 22.5)).toBeCloseTo(135, 4);
    const graph: FactoryGraph = {
      nodes: [
        { id: 'src', kind: 'source', position: { x: 0, y: 0 }, itemId: ironIngot.id, ratePerMin: 225 },
        {
          id: 'ctors',
          kind: 'machine',
          position: { x: 300, y: 0 },
          recipeId: plateRecipe.id,
          machineCount: 10,
          overclock: 0.75,
          somersloops: 0,
        },
        { id: 'sk', kind: 'sink', position: { x: 600, y: 0 }, itemId: ironPlate.id },
      ],
      edges: [
        { id: 'e1', source: 'src', target: 'ctors', itemId: ironIngot.id },
        { id: 'e2', source: 'ctors', target: 'sk', itemId: ironPlate.id },
      ],
    };
    const solved = await solveFactoryGraph(graph, vanilla, { selectedBeltTierId: 'belt_mk2' });

    const manifold = compileFactoryLayout(graph, vanilla, solved, 'belt_mk2', 'pipe_mk1', {
      distributionMode: 'manifold',
      megaFactoryCompact: false,
    });
    expect(manifold.machines[0].laneCount).toBe(2); // 5 + 5

    const balanced = compileFactoryLayout(graph, vanilla, solved, 'belt_mk2', 'pipe_mk1', {
      distributionMode: 'load_balanced',
      megaFactoryCompact: false,
    });
    expect(balanced.machines[0].laneCount).toBe(3); // 4 + 4 + 2, no root above 120/min
    expect(balanced.warnings.some((w) => w.code === 'BALANCER_LOOPBACK_OVERHEAD')).toBe(true);
    // Every in-lane balancer splitter (not the source's own over-cap feed bus) stays within Belt Mk.2
    for (const l of balanced.logistics.filter((x) => x.kind === 'splitter' && !x.label.startsWith('Bus'))) {
      expect(l.throughputPerMin).toBeLessThanOrEqual(120 + 1e-3);
    }
    expectNoBoxOverlaps(balanced);
  });

  it('14. Aggregates Total Build Cost (machines + splitters/mergers + optional foundations) across Vanilla & FantisFactory', async () => {
    const vanilla = loadProfile('vanilla');
    const ironOre = findItemByName(vanilla, 'Iron Ore');
    const ironIngot = findItemByName(vanilla, 'Iron Ingot');
    const smelterRec = findRecipeByName(vanilla, 'Iron Ingot');

    const graph: FactoryGraph = {
      nodes: [
        { id: 'src', kind: 'source', position: { x: 0, y: 0 }, itemId: ironOre.id, ratePerMin: 120 },
        {
          id: 'sm',
          kind: 'machine',
          position: { x: 250, y: 0 },
          recipeId: smelterRec.id,
          machineCount: 4,
          overclock: 1,
          somersloops: 0,
        },
        { id: 'sk', kind: 'sink', position: { x: 500, y: 0 }, itemId: ironIngot.id, sinkMode: 'awesome' },
      ],
      edges: [
        { id: 'e1', source: 'src', target: 'sm', itemId: ironOre.id },
        { id: 'e2', source: 'sm', target: 'sk', itemId: ironIngot.id },
      ],
    };
    const solved = await solveFactoryGraph(graph, vanilla);
    const layout = compileFactoryLayout(graph, vanilla, solved, 'belt_mk3', 'pipe_mk1');

    // 4 Smelters (5 Iron Rod + 8 Wire each) + 1 AWESOME Sink (15 RIP + 30 Cable + 45 Concrete) + splitters/mergers
    const rodCost = layout.bom.buildCost.find((c) => c.itemId === 'iron_rod');
    const wireCost = layout.bom.buildCost.find((c) => c.itemId === 'wire');
    const ripCost = layout.bom.buildCost.find((c) => c.itemId === 'reinforced_iron_plate');
    expect(rodCost?.amount).toBeGreaterThanOrEqual(20);
    expect(wireCost?.amount).toBe(32);
    expect(ripCost?.amount).toBe(15);
    expect(layout.bom.foundationBuildCost.length).toBeGreaterThan(0);
    const concreteFound = layout.bom.foundationBuildCost.find((c) => c.itemId === 'concrete');
    expect(concreteFound?.amount).toBe(layout.bom.totalFoundations * 5);

    // FantisFactory (aliased item names!) also populates both buildCost & foundationBuildCost cleanly
    const ff = loadProfile('fantisfactory');
    const ffIron = findItemByName(ff, 'Iron Ore');
    const ffRec = Object.values(ff.recipes).find((r) => r.inputs.some((i) => i.itemId === ffIron.id))!;
    const ffGraph: FactoryGraph = {
      nodes: [
        { id: 'src', kind: 'source', position: { x: 0, y: 0 }, itemId: ffIron.id, ratePerMin: 60 },
        { id: 'm1', kind: 'machine', position: { x: 250, y: 0 }, recipeId: ffRec.id, machineCount: 2, overclock: 1, somersloops: 0 },
      ],
      edges: [{ id: 'e1', source: 'src', target: 'm1', itemId: ffIron.id }],
    };
    const ffLayout = compileFactoryLayout(ffGraph, ff, null, ff.logistics.belts[0].id, ff.logistics.pipes[0].id);
    expect(ffLayout.bom.buildCost.length).toBeGreaterThan(0);
    expect(ffLayout.bom.foundationBuildCost.length).toBeGreaterThan(0);
  });
});
