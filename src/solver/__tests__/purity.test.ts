import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { compileFactoryLayout } from '../../layout/compiler';
import type { FactoryGraph, MachineNode } from '../../types/graph';
import { machineSupportsPurity, type ModProfile } from '../../types/profile';
import { computeOverclockForTargetOutput } from '../../utils/overclock';
import { filterRecipes } from '../../utils/search';
import { solveFactoryGraph } from '../engine';

const PUBLIC_DIR = path.resolve(import.meta.dirname, '../../../public');

function loadVanilla(): ModProfile {
  return JSON.parse(
    fs.readFileSync(path.join(PUBLIC_DIR, 'profiles', 'vanilla', 'profile.json'), 'utf-8')
  ) as ModProfile;
}

describe('Resource Extractor Node Purity (Impure 0.5x / Normal 1x / Pure 2x)', () => {
  const vanilla = loadVanilla();

  it('1. Vanilla exposes supportsPurity on Miners, Oil Extractor, and Resource Well (not Water Extractor) with all 10 ores covered', () => {
    expect(vanilla.machines['miner_mk_1']?.supportsPurity).toBe(true);
    expect(vanilla.machines['miner_mk_2']?.supportsPurity).toBe(true);
    expect(vanilla.machines['miner_mk_3']?.supportsPurity).toBe(true);
    expect(vanilla.machines['oil_extractor']?.supportsPurity).toBe(true);
    expect(vanilla.machines['resource_well_pressurizer']?.supportsPurity).toBe(true);
    expect(vanilla.machines['water_extractor']?.supportsPurity).toBeUndefined();

    const requiredOres = [
      'Iron Ore',
      'Copper Ore',
      'Limestone',
      'Coal',
      'Caterium Ore',
      'Raw Quartz',
      'Sulfur',
      'Bauxite',
      'Uranium',
      'SAM',
    ];
    for (const oreName of requiredOres) {
      const ore = Object.values(vanilla.items).find((i) => i.name === oreName);
      expect(ore, `Missing item ${oreName}`).toBeDefined();
      for (const mId of ['miner_mk_1', 'miner_mk_2', 'miner_mk_3']) {
        const rec = Object.values(vanilla.recipes).find(
          (r) => r.machineId === mId && r.outputs.some((o) => o.itemId === ore!.id)
        );
        expect(rec, `Missing ${mId} extraction recipe for ${oreName}`).toBeDefined();
      }
    }
  });

  it('2. Impure, Normal, and Pure Miner Mk.1 solve to exact 30, 60, and 120/min at constant 5 MW', async () => {
    const minerRec = vanilla.recipes['ext_miner_mk1_iron'];
    const smelterRec = Object.values(vanilla.recipes).find((r) => r.name === 'Iron Ingot')!;
    const ironOre = minerRec.outputs[0].itemId;
    const ironIngot = smelterRec.outputs[0].itemId;

    const runWithPurity = async (purity: 'impure' | 'normal' | 'pure') => {
      const graph: FactoryGraph = {
        nodes: [
          {
            id: 'miner',
            kind: 'machine',
            position: { x: 0, y: 0 },
            recipeId: minerRec.id,
            machineCount: 1,
            overclock: 1,
            somersloops: 0,
            purity,
          },
          {
            id: 'smelters',
            kind: 'machine',
            position: { x: 300, y: 0 },
            recipeId: smelterRec.id,
            machineCount: 4, // 120/min max demand
            overclock: 1,
            somersloops: 0,
          },
          { id: 'sink', kind: 'sink', position: { x: 600, y: 0 }, itemId: ironIngot },
        ],
        edges: [
          { id: 'e1', source: 'miner', target: 'smelters', itemId: ironOre },
          { id: 'e2', source: 'smelters', target: 'sink', itemId: ironIngot },
        ],
      };
      return solveFactoryGraph(graph, vanilla);
    };

    const resImpure = await runWithPurity('impure');
    expect(resImpure.edges['e1'].flowPerMin).toBeCloseTo(30, 4);
    expect(resImpure.edges['e2'].flowPerMin).toBeCloseTo(30, 4);
    expect(resImpure.nodes['smelters'].utilization).toBeCloseTo(0.25, 4);
    expect(resImpure.nodes['miner'].powerConsumedMW.avg).toBeCloseTo(5, 4);

    const resNormal = await runWithPurity('normal');
    expect(resNormal.edges['e1'].flowPerMin).toBeCloseTo(60, 4);
    expect(resNormal.nodes['smelters'].utilization).toBeCloseTo(0.5, 4);
    expect(resNormal.nodes['miner'].powerConsumedMW.avg).toBeCloseTo(5, 4);

    const resPure = await runWithPurity('pure');
    expect(resPure.edges['e1'].flowPerMin).toBeCloseTo(120, 4);
    expect(resPure.nodes['smelters'].utilization).toBeCloseTo(1.0, 4);
    expect(resPure.nodes['miner'].powerConsumedMW.avg).toBeCloseTo(5, 4);
  });

  it('3. Overclock target calculator & Physical Layout Compiler respect Impure/Pure extraction rates', async () => {
    const oilRec = vanilla.recipes['ext_oil_extractor'];
    const oilMach = vanilla.machines[oilRec.machineId];
    const crudeOil = oilRec.outputs[0].itemId;

    // Impure Oil Extractor @ 100% = 60 m³/min -> requesting 90 m³/min computes exact 150% overclock
    const impureOilNode: MachineNode = {
      id: 'oil1',
      kind: 'machine',
      position: { x: 0, y: 0 },
      recipeId: oilRec.id,
      machineCount: 1,
      overclock: 1,
      somersloops: 0,
      purity: 'impure',
    };
    const ocRes = computeOverclockForTargetOutput(impureOilNode, oilRec, oilMach, crudeOil, 90);
    expect(ocRes.machineCount).toBe(1);
    expect(ocRes.overclock).toBeCloseTo(1.5, 4);

    // Impure Miner Mk.1 (30/min) fits Belt Mk.1 (60/min) with 0 tier warnings, while Pure Miner Mk.1 (120/min) triggers BELT_TIER_TOO_LOW
    const minerRec = vanilla.recipes['ext_miner_mk1_iron'];
    const ironOre = minerRec.outputs[0].itemId;
    const makeGraph = (purity: 'impure' | 'pure'): FactoryGraph => ({
      nodes: [
        {
          id: 'm',
          kind: 'machine',
          position: { x: 0, y: 0 },
          recipeId: minerRec.id,
          machineCount: 1,
          overclock: 1,
          somersloops: 0,
          purity,
        },
        { id: 'sk', kind: 'sink', position: { x: 300, y: 0 }, itemId: ironOre },
      ],
      edges: [{ id: 'e1', source: 'm', target: 'sk', itemId: ironOre }],
    });

    const gImpure = makeGraph('impure');
    const layImpure = compileFactoryLayout(
      gImpure,
      vanilla,
      await solveFactoryGraph(gImpure, vanilla),
      'belt_mk1',
      'pipe_mk1'
    );
    expect(layImpure.warnings.some((w) => w.code === 'BELT_TIER_TOO_LOW')).toBe(false);

    const gPure = makeGraph('pure');
    const layPure = compileFactoryLayout(
      gPure,
      vanilla,
      await solveFactoryGraph(gPure, vanilla),
      'belt_mk1',
      'pipe_mk1'
    );
    expect(layPure.warnings.some((w) => w.code === 'BELT_TIER_TOO_LOW')).toBe(true);
  });

  it('4. Searching "impure"/"pure" surfaces purity-capable extractors and machineSupportsPurity relies only on explicit supportsPurity metadata', () => {
    const impureMatches = filterRecipes(vanilla, 'impure', 9, true);
    expect(impureMatches.length).toBeGreaterThanOrEqual(32);
    expect(impureMatches.some((r) => r.id === 'ext_miner_mk1_iron')).toBe(true);
    expect(impureMatches.some((r) => r.id === 'ext_oil_extractor')).toBe(true);
    expect(impureMatches.some((r) => r.machineId === 'water_extractor')).toBe(false);

    // Fallback check when supportsPurity is omitted (e.g. older cached profile.json)
    // D6: purity support is explicit ETL metadata only (no name-based regex fallback)
    expect(machineSupportsPurity(vanilla.machines['miner_mk_1'])).toBe(true);
    const legacyMiner = { ...vanilla.machines['miner_mk_1'] };
    delete legacyMiner.supportsPurity;
    expect(machineSupportsPurity(legacyMiner)).toBe(false);

    const legacyWater = { ...vanilla.machines['water_extractor'] };
    delete legacyWater.supportsPurity;
    expect(machineSupportsPurity(legacyWater)).toBe(false);
  });

  it('5. FantisFactory includes all 6 lore extractors with purity support, 33 extraction recipes, bilingual search, and clean Layout compile', async () => {
    const ff = JSON.parse(
      fs.readFileSync(path.join(PUBLIC_DIR, 'profiles', 'fantisfactory', 'profile.json'), 'utf-8')
    ) as ModProfile;

    expect(ff.machines['timber_frame_auger']?.supportsPurity).toBe(true);
    expect(ff.machines['deep_core_drill_mk_2']?.supportsPurity).toBe(true);
    expect(ff.machines['runed_deep_bore_mk_3']?.supportsPurity).toBe(true);
    expect(ff.machines['ley_line_extractor']?.supportsPurity).toBe(true);
    expect(ff.machines['ley_well_resonator']?.supportsPurity).toBe(true);
    expect(ff.machines['waterwheel_pump']?.supportsPurity).toBeUndefined();

    const impureMatches = filterRecipes(ff, 'impure', 9, true);
    expect(impureMatches.length).toBeGreaterThanOrEqual(32);
    expect(impureMatches.some((r) => r.name.includes('Timber-Frame Auger'))).toBe(true);
    expect(impureMatches.some((r) => r.name.includes('Ley-Line Extractor'))).toBe(true);
    expect(impureMatches.some((r) => r.machineId === 'waterwheel_pump')).toBe(false);

    // Bilingual search ("miner" finds Timber-Frame Auger in FantisFactory)
    const minerMatches = filterRecipes(ff, 'miner', 9, true);
    expect(minerMatches.some((r) => r.machineId === 'timber_frame_auger')).toBe(true);

    // Impure Timber-Frame Auger -> Stone Bloomery -> Sink solves to 30/min and compiles cleanly in Layout Mode
    const augerRec = ff.recipes['ext_miner_mk1_iron_ore'];
    expect(augerRec).toBeDefined();
    const bogIronId = augerRec.outputs[0].itemId;
    const bloomeryRec = Object.values(ff.recipes).find(
      (r) => r.machineId === 'stone_bloomery' && r.inputs.some((i) => i.itemId === bogIronId)
    )!;
    const graph: FactoryGraph = {
      nodes: [
        {
          id: 'auger',
          kind: 'machine',
          position: { x: 0, y: 0 },
          recipeId: augerRec.id,
          machineCount: 1,
          overclock: 1,
          somersloops: 0,
          purity: 'impure',
        },
        {
          id: 'bloom',
          kind: 'machine',
          position: { x: 300, y: 0 },
          recipeId: bloomeryRec.id,
          machineCount: 2,
          overclock: 1,
          somersloops: 0,
        },
        { id: 'sink', kind: 'sink', position: { x: 600, y: 0 }, itemId: bloomeryRec.outputs[0].itemId },
      ],
      edges: [
        { id: 'e1', source: 'auger', target: 'bloom', itemId: bogIronId },
        { id: 'e2', source: 'bloom', target: 'sink', itemId: bloomeryRec.outputs[0].itemId },
      ],
    };
    const solved = await solveFactoryGraph(graph, ff);
    expect(solved.edges['e1'].flowPerMin).toBeCloseTo(30, 4);
    const layout = compileFactoryLayout(graph, ff, solved, 'belt_mk1', 'pipe_mk1');
    expect(layout.machines.length).toBe(3); // 1 auger + 2 bloomeries
    expect(layout.conduits.length).toBeGreaterThan(0);
    expect(layout.warnings.some((w) => w.code === 'BELT_TIER_TOO_LOW')).toBe(false);
  });

  it('6. Mixed-purity extractor cluster (1 Pure + 2 Normal Miner Mk.2) solves to exact output (480/m), exact 3-miner power (45 MW) & shards, and checks peak Pure belt cap in Schematic Layout', async () => {
    const rec = Object.values(vanilla.recipes).find(
      (r) => r.machineId === 'miner_mk_2' && r.outputs.some((o) => o.itemId === 'iron_ore')
    )!;
    expect(rec).toBeDefined();
    const mach = vanilla.machines[rec.machineId];
    const ironOreId = rec.outputs[0].itemId;
    const mixedNode: MachineNode = {
      id: 'm_cluster',
      kind: 'machine',
      position: { x: 0, y: 0 },
      recipeId: rec.id,
      machineCount: 3,
      overclock: 1,
      somersloops: 0,
      purity: 'normal',
      purityCounts: { impure: 0, normal: 2, pure: 1 },
    };
    const graph: FactoryGraph = {
      nodes: [
        mixedNode,
        { id: 'sink', kind: 'sink', position: { x: 300, y: 0 }, itemId: ironOreId },
      ],
      edges: [{ id: 'e1', source: 'm_cluster', target: 'sink', itemId: ironOreId }],
    };

    // 100% clock: 1*240 + 2*120 = 480/min across 3 physical Miner Mk.2 (3 * 15 MW = 45 MW)
    const solved = await solveFactoryGraph(graph, vanilla);
    expect(solved.edges['e1'].flowPerMin).toBeCloseTo(480, 4);
    expect(solved.nodes['m_cluster'].powerConsumedMW.avg).toBeCloseTo(mach.powerMW * 3, 2);
    expect(solved.power.totalPowerShards).toBe(0);
    const bomMiner = solved.machineSummary.find((m) => m.machineId === 'miner_mk_2');
    expect(bomMiner?.buildCount).toBe(3);
    expect(bomMiner?.exactCount).toBeCloseTo(3, 5);

    // 200% clock: 960/min and 3 * 2 = 6 Power Shards
    const ocGraph: FactoryGraph = {
      ...graph,
      nodes: [{ ...mixedNode, overclock: 2 }, graph.nodes[1]],
    };
    const solvedOc = await solveFactoryGraph(ocGraph, vanilla);
    expect(solvedOc.edges['e1'].flowPerMin).toBeCloseTo(960, 4);
    expect(solvedOc.power.totalPowerShards).toBe(6);

    // Target Output on fixed mixed cluster adjusts overclock without changing 3-miner cluster count
    const targetRes = computeOverclockForTargetOutput(mixedNode, rec, mach, ironOreId, 720, true);
    expect(targetRes.machineCount).toBe(3);
    expect(targetRes.overclock).toBeCloseTo(1.5, 4);

    // Schematic Layout places 3 physical Miner Mk.2 units and checks peak Pure output (240/m) against Mk.2 belt (120/m)
    const layoutMk2 = compileFactoryLayout(graph, vanilla, solved, 'belt_mk2', 'pipe_mk1');
    expect(layoutMk2.machines.length).toBe(3);
    const capWarn = layoutMk2.warnings.find((w) => w.code === 'BELT_TIER_TOO_LOW');
    expect(capWarn).toBeDefined();
    expect(capWarn!.message).toContain('240');

    // Upgrading to Mk.3 belt (270/m) clears per-miner peak cap warning!
    const layoutMk3 = compileFactoryLayout(graph, vanilla, solved, 'belt_mk3', 'pipe_mk1');
    expect(layoutMk3.machines.length).toBe(3);
    expect(layoutMk3.warnings.some((w) => w.code === 'BELT_TIER_TOO_LOW')).toBe(false);
  });
});
