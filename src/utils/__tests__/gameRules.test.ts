import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FactoryGraph } from '../../types/graph';
import type { ModProfile } from '../../types/profile';
import { DEFAULT_GAME_RULES } from '../../types/gameRules';
import { solveFactoryGraph } from '../../solver/engine';
import { compileFactoryLayout } from '../../layout/compiler';
import {
  applyGameRulesToProfile,
  formatActiveGameRulesBadge,
  scaleRecipeInputAmount,
} from '../gameRules';

const PUBLIC_DIR = path.resolve(import.meta.dirname, '../../../public');

function loadVanilla(): ModProfile {
  return JSON.parse(
    fs.readFileSync(path.join(PUBLIC_DIR, 'profiles', 'vanilla', 'profile.json'), 'utf-8')
  ) as ModProfile;
}

function findRecipe(profile: ModProfile, name: string) {
  const rec = Object.values(profile.recipes).find(
    (r) => r.name.toLowerCase() === name.toLowerCase()
  );
  if (!rec) throw new Error(`Recipe "${name}" not found`);
  return rec;
}

function findItem(profile: ModProfile, name: string) {
  const it = Object.values(profile.items).find(
    (i) => i.name.toLowerCase() === name.toLowerCase()
  );
  if (!it) throw new Error(`Item "${name}" not found`);
  return it;
}

describe('Satisfactory 1.2 Game Modes & Creative Rules', () => {
  const vanilla = loadVanilla();

  it('1. Returns exact base profile reference when all rules are default (1x)', () => {
    const out = applyGameRulesToProfile(vanilla, DEFAULT_GAME_RULES);
    expect(out).toBe(vanilla);
    expect(formatActiveGameRulesBadge(DEFAULT_GAME_RULES)).toBeNull();
  });

  it('2. Recipe Parts Cost Multiplier rounds solids to >=1 integer and fluids to 1 mL precision without scaling outputs', async () => {
    expect(scaleRecipeInputAmount(1, 0.25, true)).toBe(1); // minimum 1
    expect(scaleRecipeInputAmount(3, 1.5, true)).toBe(5); // 4.5 -> 5
    expect(scaleRecipeInputAmount(5, 1.25, true)).toBe(6); // 6.25 -> 6
    expect(scaleRecipeInputAmount(30, 1.25, false)).toBe(37.5); // exact mL precision

    // 2x Parts Cost on Iron Plate (base: 3 Iron Ingot -> 2 Iron Plate in 6s => 30/m -> 20/m)
    // At 2x Parts Cost: 6 Iron Ingot -> 2 Iron Plate in 6s => 60/m in -> 20/m out!
    const doubled = applyGameRulesToProfile(vanilla, {
      ...DEFAULT_GAME_RULES,
      partsCostMultiplier: 2,
    });
    const basePlate = findRecipe(vanilla, 'Iron Plate');
    const modPlate = findRecipe(doubled, 'Iron Plate');
    expect(modPlate.inputs[0].amount).toBe(basePlate.inputs[0].amount * 2);
    expect(modPlate.outputs[0].amount).toBe(basePlate.outputs[0].amount); // output unchanged!

    const ironIngot = findItem(doubled, 'Iron Ingot');
    const ironPlate = findItem(doubled, 'Iron Plate');
    const graph: FactoryGraph = {
      nodes: [
        { id: 'src', kind: 'source', position: { x: 0, y: 0 }, itemId: ironIngot.id, ratePerMin: 60 },
        {
          id: 'ctor',
          kind: 'machine',
          position: { x: 250, y: 0 },
          recipeId: modPlate.id,
          machineCount: 2,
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

    // 2 Constructors need 120/m Ingot at 2x Parts Cost -> 60/m input runs them at 50% util (20/m Plate out)!
    const solved = await solveFactoryGraph(graph, doubled, { selectedBeltTierId: 'belt_mk2' });
    expect(solved.nodes['ctor'].utilization).toBeCloseTo(0.5, 4);
    expect(solved.edges['e2'].flowPerMin).toBeCloseTo(20, 4);

    // Layout compiler also splits lanes according to the 2x multiplied input rate!
    // 12 Constructors at 60/m each on Belt Mk.2 (120/m) -> 6 lanes of 2 machines (compact mode summarizes >4 lanes)!
    const megaGraph: FactoryGraph = {
      ...graph,
      nodes: [
        { id: 'src', kind: 'source', position: { x: 0, y: 0 }, itemId: ironIngot.id, ratePerMin: 720 },
        {
          id: 'ctor',
          kind: 'machine',
          position: { x: 250, y: 0 },
          recipeId: modPlate.id,
          machineCount: 12,
          overclock: 1,
          somersloops: 0,
        },
        { id: 'sink', kind: 'sink', position: { x: 500, y: 0 }, itemId: ironPlate.id },
      ],
    };
    const layout = compileFactoryLayout(megaGraph, doubled, null, 'belt_mk2', 'pipe_mk1', {
      megaFactoryCompact: false,
    });
    expect(layout.machines).toHaveLength(12);
    expect(layout.machines[0].laneCount).toBe(6); // 120 / 60 = 2 per lane -> 6 lanes!
  });

  it('3. Power Consumption Multiplier scales machines & AWESOME Sinks without altering generator output', async () => {
    const power5x = applyGameRulesToProfile(vanilla, {
      ...DEFAULT_GAME_RULES,
      powerCostMultiplier: 5,
    });
    expect(formatActiveGameRulesBadge(power5x.appliedGameRules!)).toBe('Power 5×');

    const ironIngot = findItem(power5x, 'Iron Ingot');
    const ironPlate = findItem(power5x, 'Iron Plate');
    const plateRec = findRecipe(power5x, 'Iron Plate'); // Constructor base 4 MW -> 20 MW at 5x!

    const graph: FactoryGraph = {
      nodes: [
        { id: 'src', kind: 'source', position: { x: 0, y: 0 }, itemId: ironIngot.id, ratePerMin: 30 },
        {
          id: 'ctor',
          kind: 'machine',
          position: { x: 200, y: 0 },
          recipeId: plateRec.id,
          machineCount: 1,
          overclock: 1,
          somersloops: 0,
        },
        {
          id: 'sink',
          kind: 'sink',
          position: { x: 450, y: 0 },
          itemId: ironPlate.id,
          sinkMode: 'awesome', // base 30 MW -> 150 MW at 5x!
        },
      ],
      edges: [
        { id: 'e1', source: 'src', target: 'ctor', itemId: ironIngot.id },
        { id: 'e2', source: 'ctor', target: 'sink', itemId: ironPlate.id },
      ],
    };

    const solved = await solveFactoryGraph(graph, power5x);
    expect(solved.nodes['ctor'].powerConsumedMW.avg).toBeCloseTo(20, 3);
    expect(solved.nodes['sink'].powerConsumedMW.avg).toBeCloseTo(150, 3);
    expect(solved.power.consumedAvgMW).toBeCloseTo(170, 3);

    // Verify power generators keep their unmodified powerGeneratedMW
    const baseGen = Object.values(vanilla.machines).find((m) => (m.powerGeneratedMW ?? 0) > 0);
    if (baseGen) {
      expect(power5x.machines[baseGen.id].powerGeneratedMW).toBe(baseGen.powerGeneratedMW);
    }
  });

  it('4. Creative Rules (No Power, No Fuel Cost, No Build Cost) zero out consumption, generator fuel, and BOM', async () => {
    const creative = applyGameRulesToProfile(vanilla, {
      ...DEFAULT_GAME_RULES,
      noPower: true,
      noFuelCost: true,
      noBuildCost: true,
      spacePartsCostMultiplier: 10,
    });
    expect(formatActiveGameRulesBadge(creative.appliedGameRules!)).toBe(
      'No Power · Elevator 10× · No Fuel · Free Build'
    );

    const ironIngot = findItem(creative, 'Iron Ingot');
    const ironPlate = findItem(creative, 'Iron Plate');
    const plateRec = findRecipe(creative, 'Iron Plate');
    const coalGenRec = Object.values(creative.recipes).find(
      (r) =>
        (r.powerGeneratedMW ?? creative.machines[r.machineId]?.powerGeneratedMW ?? 0) > 0 &&
        vanilla.recipes[r.id].inputs.length > 0
    );
    expect(coalGenRec).toBeDefined();
    expect(coalGenRec!.inputs).toHaveLength(0); // No Fuel Cost strips fuel inputs!

    const graph: FactoryGraph = {
      nodes: [
        { id: 'src', kind: 'source', position: { x: 0, y: 0 }, itemId: ironIngot.id, ratePerMin: 30 },
        {
          id: 'ctor',
          kind: 'machine',
          position: { x: 200, y: 0 },
          recipeId: plateRec.id,
          machineCount: 1,
          overclock: 1,
          somersloops: 0,
        },
        {
          id: 'sink',
          kind: 'sink',
          position: { x: 450, y: 0 },
          itemId: ironPlate.id,
          sinkMode: 'awesome',
        },
        {
          id: 'gen',
          kind: 'machine',
          position: { x: 200, y: 200 },
          recipeId: coalGenRec!.id,
          machineCount: 1,
          overclock: 1,
          somersloops: 0,
        },
      ],
      edges: [
        { id: 'e1', source: 'src', target: 'ctor', itemId: ironIngot.id },
        { id: 'e2', source: 'ctor', target: 'sink', itemId: ironPlate.id },
      ],
    };

    const solved = await solveFactoryGraph(graph, creative);
    expect(solved.power.consumedAvgMW).toBe(0);
    expect(solved.nodes['sink'].powerConsumedMW.avg).toBe(0);
    expect(solved.nodes['gen'].utilization).toBeCloseTo(1, 5);
    expect(solved.power.generatedMW).toBeGreaterThan(0);
    expect(solved.bom).toHaveLength(0);
  });
});
