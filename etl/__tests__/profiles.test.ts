import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ModProfile, ModProfileId } from '../../src/types/profile';

const PUBLIC_DIR = path.resolve(import.meta.dirname, '../../public');
const PROFILE_IDS: ModProfileId[] = ['vanilla', 'sf_plus', 'pep', 'fantisfactory'];

function loadProfile(id: ModProfileId): ModProfile {
  const filePath = path.join(PUBLIC_DIR, 'profiles', id, 'profile.json');
  expect(fs.existsSync(filePath), `Missing compiled profile: ${filePath}`).toBe(true);
  return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as ModProfile;
}

describe('Phase 1 Hard Gate: ModProfile ETL Schema & Integrity Validation', () => {
  for (const id of PROFILE_IDS) {
    describe(`Profile: ${id}`, () => {
      const profile = loadProfile(id);

      it('has valid top-level metadata, theme, and logistics tiers', () => {
        expect(profile.id).toBe(id);
        expect(profile.name.length).toBeGreaterThan(0);
        expect(profile.version.length).toBeGreaterThan(0);
        expect(profile.theme.primary).toMatch(/^#/);
        expect(profile.theme.surface).toMatch(/^#/);
        expect(profile.theme.accent).toMatch(/^#/);
        expect(profile.logistics.belts.length).toBeGreaterThanOrEqual(5);
        expect(profile.logistics.pipes.length).toBeGreaterThanOrEqual(2);
        for (const belt of profile.logistics.belts) {
          expect(belt.ratePerMin).toBeGreaterThan(0);
        }
        for (const pipe of profile.logistics.pipes) {
          expect(pipe.ratePerMin).toBeGreaterThan(0);
        }
      });

      it('has zero dangling machine or item references across all recipes and build costs', () => {
        const recipeList = Object.values(profile.recipes);
        const machineList = Object.values(profile.machines);
        const itemList = Object.values(profile.items);

        expect(itemList.length).toBeGreaterThan(100);
        expect(machineList.length).toBeGreaterThan(10);
        expect(recipeList.length).toBeGreaterThan(200);

        for (const recipe of recipeList) {
          expect(profile.machines[recipe.machineId], `Missing machine ${recipe.machineId} in ${recipe.id}`).toBeDefined();
          expect(recipe.durationSec).toBeGreaterThan(0);
          expect(recipe.tier).toBeGreaterThanOrEqual(0);
          for (const inp of recipe.inputs) {
            expect(profile.items[inp.itemId], `Missing input item ${inp.itemId} in ${recipe.id}`).toBeDefined();
            expect(inp.amount).toBeGreaterThan(0);
          }
          for (const out of recipe.outputs) {
            expect(profile.items[out.itemId], `Missing output item ${out.itemId} in ${recipe.id}`).toBeDefined();
            expect(out.amount).toBeGreaterThan(0);
          }
        }

        for (const machine of machineList) {
          expect(['production', 'extraction', 'power', 'boiler', 'logistics']).toContain(machine.category);
          expect(machine.somersloopSlots).toBeGreaterThanOrEqual(0);
          expect(machine.footprint?.widthM, `Machine ${machine.name} missing footprint`).toBeGreaterThan(0);
          expect(machine.footprint?.lengthM, `Machine ${machine.name} missing footprint`).toBeGreaterThan(0);
          expect(machine.buildCost.length, `Machine ${machine.name} should have non-empty buildCost`).toBeGreaterThan(0);
          for (const cost of machine.buildCost) {
            expect(profile.items[cost.itemId], `Missing buildCost item ${cost.itemId} in ${machine.id}`).toBeDefined();
            expect(cost.amount).toBeGreaterThan(0);
          }
          if (machine.category !== 'logistics') {
            const hasRecipe = recipeList.some((r) => r.machineId === machine.id);
            expect(hasRecipe, `Machine ${machine.name} in ${id} should have at least 1 recipe`).toBe(true);
          }
        }
      });

      it('has valid icon assets on disk for every item and machine', () => {
        for (const item of Object.values(profile.items)) {
          expect(['solid', 'fluid', 'gas']).toContain(item.form);
          expect(item.stackSize).toBeGreaterThan(0);
          if (item.form === 'solid') {
            expect(item.stackSize, `Solid item ${item.id} in ${id} has fluid stackSize`).toBeLessThan(50000);
          } else {
            expect(item.stackSize, `Fluid/gas item ${item.id} in ${id} has solid stackSize`).toBeGreaterThanOrEqual(50000);
          }
          expect(item.icon.startsWith(`/profiles/${id}/icons/`)).toBe(true);
          const diskPath = path.join(PUBLIC_DIR, item.icon.replace(/^\//, ''));
          expect(fs.existsSync(diskPath), `Missing item icon on disk: ${diskPath}`).toBe(true);
        }
        for (const machine of Object.values(profile.machines)) {
          expect(machine.icon.startsWith(`/profiles/${id}/icons/`)).toBe(true);
          const diskPath = path.join(PUBLIC_DIR, machine.icon.replace(/^\//, ''));
          expect(fs.existsSync(diskPath), `Missing machine icon on disk: ${diskPath}`).toBe(true);
        }
      });
    });
  }

  it('verifies Vanilla has Alumina Solution & Aluminum Scrap recipes and variable power machines', () => {
    const vanilla = loadProfile('vanilla');
    const recipes = Object.values(vanilla.recipes);
    expect(recipes.some((r) => r.name === 'Alumina Solution')).toBe(true);
    expect(recipes.some((r) => r.name === 'Aluminum Scrap')).toBe(true);
    const pa = Object.values(vanilla.machines).find((m) => m.name === 'Particle Accelerator');
    expect(pa?.powerMinMW).toBe(250);
    expect(pa?.powerMaxMW).toBe(1500);
    expect(pa?.somersloopSlots).toBe(4);
  });

  it('verifies SF+ includes pure SF+ metallurgy/chemical machines and zero PEP/PEPPlus recipes', () => {
    const sf = loadProfile('sf_plus');
    const machineNames = new Set(Object.values(sf.machines).map((m) => m.name));
    expect(machineNames.has('Wet Washer')).toBe(true);
    expect(machineNames.has('Chemical Reactor')).toBe(true);
    expect(machineNames.has('Crusher')).toBe(true);
    expect(machineNames.has('Atmosphere Collector')).toBe(false);
    const recipeNames = new Set(Object.values(sf.recipes).map((r) => r.name));
    expect(recipeNames.has('Acid-Base Mix')).toBe(true);
    expect(recipeNames.has('Dirt Node Fragment')).toBe(false);
    expect(recipeNames.has('Deacon Process - Chlorine Gas')).toBe(false);
  });

  it('verifies standalone PEP includes official PEP machines/fragments and zero unreleased PEPPlus recipes', () => {
    const pep = loadProfile('pep');
    const machineNames = new Set(Object.values(pep.machines).map((m) => m.name));
    expect(machineNames.has('Atmosphere Collector')).toBe(true);
    expect(machineNames.has('Science Processor')).toBe(true);
    expect(machineNames.has('Wet Washer')).toBe(false);
    const recipeNames = new Set(Object.values(pep.recipes).map((r) => r.name));
    expect(recipeNames.has('Iron Node Fragment')).toBe(true);
    expect(recipeNames.has('Cooked Science (Tier 1)')).toBe(true);
    expect(recipeNames.has('Coal Liquefaction (PEP)')).toBe(true);
    // Unreleased PEPPlus items must NOT be present
    expect(recipeNames.has('Dirt Node Fragment')).toBe(false);
    expect(recipeNames.has('Deacon Process - Chlorine Gas')).toBe(false);
  });

  it('verifies FantisFactory bilingual aliases and Steam/Mithril/Arcane Boilers', () => {
    const ff = loadProfile('fantisfactory');
    const itemsWithAliases = Object.values(ff.items).filter((i) => (i.aliases?.length ?? 0) > 0);
    expect(itemsWithAliases.length).toBeGreaterThan(80);

    // Check bilingual searchability: Fantasy Name <-> [Vanilla] Name
    const ironPlate = Object.values(ff.items).find((i) =>
      i.aliases?.some((a) => a.toLowerCase() === 'iron plate')
    );
    expect(ironPlate).toBeDefined();
    expect(ironPlate!.name).toBe('Wrought Iron Plate');

    const boilers = Object.values(ff.machines).filter((m) => m.category === 'boiler');
    expect(boilers.length).toBeGreaterThanOrEqual(3);
    expect(boilers.some((b) => b.name.includes('Firetube Steam Boiler'))).toBe(true);
    expect(boilers.some((b) => b.name.includes('Mithril Watertube Boiler'))).toBe(true);
    expect(boilers.some((b) => b.name.includes('Runic Aether-Core Boiler'))).toBe(true);
  });
});
