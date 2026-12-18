import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ModProfile, ModProfileId } from '../../types/profile';
import { planProductionChain } from '../planner';
import { solveFactoryGraph } from '../../solver/engine';
import { applyInsertOverflowSink, applyInsertPriorityMerger } from '../../solver/fixes';
import { buildDeadlockDemoGraph } from '../../store/factoryStore';

const PUBLIC_DIR = path.resolve(import.meta.dirname, '../../../public');

function loadProfile(id: ModProfileId): ModProfile {
  return JSON.parse(
    fs.readFileSync(path.join(PUBLIC_DIR, 'profiles', id, 'profile.json'), 'utf-8')
  ) as ModProfile;
}

function findItem(profile: ModProfile, name: string) {
  const it = Object.values(profile.items).find(
    (x) =>
      x.name.toLowerCase() === name.toLowerCase() ||
      x.aliases?.some((a) => a.toLowerCase() === name.toLowerCase())
  );
  if (!it) throw new Error(`Item "${name}" not found in ${profile.id}`);
  return it;
}

describe('Phase 4 Hard Gate: E2E Wizard Generation & Deadlock 1-Click Fixes across all 4 Mod Profiles', () => {
  it('Vanilla: Auto-Expands Reinforced Iron Plate (30/min) and solves cleanly in Flow Simulator', async () => {
    const vanilla = loadProfile('vanilla');
    const rip = findItem(vanilla, 'Reinforced Iron Plate');

    const plan = await planProductionChain(vanilla, {
      targetItemId: rip.id,
      targetRatePerMin: 30,
      maxTier: 4,
      allowAlternates: false,
    });

    expect(plan.summary.selectedRecipes.length).toBeGreaterThanOrEqual(3);
    expect(plan.summary.rawInputs.length).toBeGreaterThanOrEqual(1);
    expect(plan.graph.nodes.every((n) => Number.isFinite(n.position.x) && Number.isFinite(n.position.y))).toBe(true);

    // Drop Wizard graph directly into Flow Simulator and verify exact 30/min target output!
    const solved = await solveFactoryGraph(plan.graph, vanilla);
    expect(solved.status).toBe('optimal');
    const targetSink = plan.graph.nodes.find((n) => n.kind === 'sink' && !n.isOverflowSink);
    expect(targetSink).toBeDefined();
    expect(solved.nodes[targetSink!.id].inputRates[rip.id]).toBeCloseTo(30, 3);
    expect(solved.bom.length).toBeGreaterThan(0);
    expect(solved.power.consumedAvgMW).toBeGreaterThan(0);
  });

  it('SF+: Auto-Expands Reinforced Iron Plate (15/min) through SF+ metallurgy chain and solves cleanly', async () => {
    const sf = loadProfile('sf_plus');
    const rip = findItem(sf, 'Reinforced Iron Plate');

    const plan = await planProductionChain(sf, {
      targetItemId: rip.id,
      targetRatePerMin: 15,
      maxTier: 6,
      allowAlternates: false,
    });

    expect(plan.summary.selectedRecipes.length).toBeGreaterThanOrEqual(2);
    const solved = await solveFactoryGraph(plan.graph, sf);
    expect(solved.status).toBe('optimal');
    const targetSink = plan.graph.nodes.find((n) => n.kind === 'sink' && !n.isOverflowSink);
    expect(targetSink).toBeDefined();
    expect(solved.nodes[targetSink!.id].inputRates[rip.id]).toBeCloseTo(15, 2);
  });

  it('PEP: Auto-Expands Cooked Science (10/min) and solves cleanly in Flow Simulator', async () => {
    const pep = loadProfile('pep');
    const science = findItem(pep, 'Cooked Science');

    const plan = await planProductionChain(pep, {
      targetItemId: science.id,
      targetRatePerMin: 10,
      maxTier: 3,
      allowAlternates: false,
    });

    expect(plan.summary.selectedRecipes.length).toBeGreaterThanOrEqual(3);
    const solved = await solveFactoryGraph(plan.graph, pep);
    expect(solved.status).toBe('optimal');
    const targetSink = plan.graph.nodes.find((n) => n.kind === 'sink' && !n.isOverflowSink);
    expect(targetSink).toBeDefined();
    expect(solved.nodes[targetSink!.id].inputRates[science.id]).toBeCloseTo(10, 2);
  });

  it('FantisFactory: Auto-Expands via bilingual alias ("Reinforced Iron Plate" -> Riveted Iron Plate) & solves cleanly', async () => {
    const ff = loadProfile('fantisfactory');
    const rip = findItem(ff, 'Reinforced Iron Plate'); // Bilingual lookup!
    expect(rip.name).toBe('Riveted Iron Plate');

    const plan = await planProductionChain(ff, {
      targetItemId: rip.id,
      targetRatePerMin: 20,
      maxTier: 4,
      allowAlternates: false,
    });

    expect(plan.summary.selectedRecipes.length).toBeGreaterThanOrEqual(3);
    const solved = await solveFactoryGraph(plan.graph, ff);
    expect(solved.status).toBe('optimal');
    const targetSink = plan.graph.nodes.find((n) => n.kind === 'sink' && !n.isOverflowSink);
    expect(targetSink).toBeDefined();
    expect(solved.nodes[targetSink!.id].inputRates[rip.id]).toBeCloseTo(20, 2);
  });

  it('Deadlock Inspector 1-Click Fix resolves cyclic deadlock across all 4 standalone profiles', async () => {
    for (const id of ['vanilla', 'sf_plus', 'pep', 'fantisfactory'] as ModProfileId[]) {
      const profile = loadProfile(id);
      const demo = buildDeadlockDemoGraph(profile);

      const before = await solveFactoryGraph(demo, profile);
      const deadlockDiag = Object.values(before.diagnosticsByEdge)
        .flat()
        .find((d) => d.code === 'CYCLIC_DEADLOCK' && d.suggestedFix);

      expect(deadlockDiag, `Missing CYCLIC_DEADLOCK diagnostic for ${id}`).toBeDefined();
      const fix = deadlockDiag!.suggestedFix!;

      // Apply exact 1-click fix suggested by Deadlock Inspector
      const fixedGraph =
        fix.action === 'INSERT_PRIORITY_MERGER'
          ? applyInsertPriorityMerger(demo, fix.targetEdgeId, fix.targetNodeId)
          : applyInsertOverflowSink(demo, fix.targetEdgeId, fix.itemId, fix.targetNodeId);

      const after = await solveFactoryGraph(fixedGraph, profile);
      const remainingDeadlocks = Object.values(after.diagnosticsByEdge)
        .flat()
        .filter((d) => d.code === 'CYCLIC_DEADLOCK');

      expect(remainingDeadlocks.length, `Deadlock should be resolved for ${id}`).toBe(0);
      expect(Object.values(after.edges).some((e) => e.flowPerMin > 0)).toBe(true);
    }
  });

  it('Wizard tier integrity: Alternates never unlock before Standard recipes, locked targets error clearly, and Standard Guild Trussing expands cleanly', async () => {
    for (const id of ['vanilla', 'sf_plus', 'pep', 'fantisfactory'] as ModProfileId[]) {
      const profile = loadProfile(id);
      for (const item of Object.values(profile.items)) {
        if (item.isRawResource) continue;
        const recs = Object.values(profile.recipes).filter((r) => {
          const m = profile.machines[r.machineId];
          return m && m.category !== 'power' && r.outputs[0]?.itemId === item.id;
        });
        const stds = recs.filter((r) => !r.isAlternate);
        const alts = recs.filter((r) => r.isAlternate);
        if (stds.length > 0 && alts.length > 0) {
          const minStd = Math.min(...stds.map((r) => r.tier));
          const minAlt = Math.min(...alts.map((r) => r.tier));
          expect(minAlt, `${id}: ${item.name} alt tier ${minAlt} < std tier ${minStd}`).toBeGreaterThanOrEqual(minStd);
        }
      }
    }

    const ff = loadProfile('fantisfactory');
    const guildTrussing = findItem(ff, 'Heavy Modular Frame');
    expect(guildTrussing.name).toBe('Guild Trussing');

    // Tier 3 cannot craft Tier 6 Guild Trussing -> throws clear actionable error instead of 0-stage raw fallback!
    await expect(
      planProductionChain(ff, {
        targetItemId: guildTrussing.id,
        targetRatePerMin: 30,
        maxTier: 3,
        allowAlternates: false,
      })
    ).rejects.toThrow(/Tier 6/i);

    // Tier 6 with Allow Alternates OFF -> cleanly expands full Standard Guild Trussing chain!
    const plan = await planProductionChain(ff, {
      targetItemId: guildTrussing.id,
      targetRatePerMin: 30,
      maxTier: 6,
      allowAlternates: false,
    });
    expect(plan.summary.selectedRecipes.length).toBeGreaterThanOrEqual(5);
    expect(plan.summary.selectedRecipes.every((sr) => !ff.recipes[sr.recipeId].isAlternate)).toBe(true);

    const solved = await solveFactoryGraph(plan.graph, ff);
    const targetSink = plan.graph.nodes.find((n) => n.kind === 'sink' && !n.isOverflowSink);
    expect(solved.nodes[targetSink!.id].inputRates[guildTrussing.id]).toBeCloseTo(30, 2);
  });
});
