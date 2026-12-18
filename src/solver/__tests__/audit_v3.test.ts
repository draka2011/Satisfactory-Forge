import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { compileFactoryLayout } from '../../layout/compiler';
import { LayoutSpatialIndex } from '../../layout/spatialIndex';
import { serializeLayoutToSvg } from '../../layout/svgExporter';
import { DEFAULT_LAYOUT_OPTIONS, type PhysicalFactoryLayout } from '../../layout/types';
import { layoutWorkerClient } from '../../layout/workerClient';
import { findNodeScopePath, useFactoryStore } from '../../store/factoryStore';
import { DEFAULT_GAME_RULES } from '../../types/gameRules';
import type { FactoryGraph, MachineNode, SubGraphNode } from '../../types/graph';
import type { ModProfile, ModProfileId } from '../../types/profile';
import { applyGameRulesToProfile, getProfileSpaceElevatorPhases } from '../../utils/gameRules';
import { parseSfmdToFactoryGraph, type SfmdDocument } from '../../utils/sfmdImporter';
import { solveFactoryGraph } from '../engine';
import { solverClient } from '../workerClient';

const PUBLIC_DIR = path.resolve(import.meta.dirname, '../../../public');

function loadProfile(id: ModProfileId): ModProfile {
  return JSON.parse(
    fs.readFileSync(path.join(PUBLIC_DIR, 'profiles', id, 'profile.json'), 'utf-8')
  ) as ModProfile;
}

function findRecipe(profile: ModProfile, name: string) {
  const rec = Object.values(profile.recipes).find(
    (r) => r.name.toLowerCase() === name.toLowerCase()
  );
  if (!rec) throw new Error(`Recipe "${name}" not found in ${profile.id}`);
  return rec;
}

function findItem(profile: ModProfile, name: string) {
  const it = Object.values(profile.items).find(
    (i) => i.name.toLowerCase() === name.toLowerCase()
  );
  if (!it) throw new Error(`Item "${name}" not found in ${profile.id}`);
  return it;
}

describe('Project Audit v3 Remediation Suite (H1-H3, M1-M5, L3)', () => {
  const vanilla = loadProfile('vanilla');
  const sfPlus = loadProfile('sf_plus');
  const pep = loadProfile('pep');
  const fantisfactory = loadProfile('fantisfactory');

  const originalWorker = globalThis.Worker;

  afterEach(() => {
    solverClient.dispose();
    layoutWorkerClient.dispose();
    globalThis.Worker = originalWorker;
  });

  it('H1. Solver and Layout Worker clients re-send baseProfile when resetting 1.2 Game Rules from 2x back to 1x', async () => {
    const postedProfiles: Array<{ workerKind: string; hasProfile: boolean; partsMult: number }> = [];

    class MockWorker {
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: ErrorEvent) => void) | null = null;
      private cachedProfile: ModProfile | null = null;
      private readonly urlStr: string;

      constructor(url: string | URL) {
        this.urlStr = String(url);
      }

      postMessage(msg: Record<string, unknown>) {
        const isSolver = 'kind' in msg;
        if (msg.profile) {
          this.cachedProfile = msg.profile as ModProfile;
        }
        const mult = this.cachedProfile?.appliedGameRules?.partsCostMultiplier ?? 1;
        postedProfiles.push({
          workerKind: isSolver ? 'solver' : 'layout',
          hasProfile: Boolean(msg.profile),
          partsMult: mult,
        });

        queueMicrotask(() => {
          if (isSolver) {
            this.onmessage?.({
              data: {
                requestId: msg.requestId,
                solveResult: {
                  nodes: {},
                  subGraphs: {},
                  edges: {},
                  diagnosticsByEdge: {},
                  sccCount: 0,
                  solveTimeMs: 0.1,
                  power: {
                    consumedMinMW: 0,
                    consumedAvgMW: 0,
                    consumedMaxMW: 0,
                    generatedMW: 0,
                    augmenterFlatMW: 0,
                    augmenterBoostPercent: 0,
                    augmenterBonusMW: 0,
                    totalGeneratedMW: 0,
                    netAvgMW: 0,
                    boilers: [],
                  },
                  factoryIO: {
                    externalInputs: [],
                    missingInputs: [],
                    netOutputs: [],
                    totalSinkPointsPerMin: 0,
                  },
                  bom: [],
                },
              },
            } as MessageEvent);
          } else {
            this.onmessage?.({
              data: {
                requestId: msg.requestId,
                compileTimeMs: 0.1,
                layout: compileFactoryLayout(
                  msg.graph as FactoryGraph,
                  this.cachedProfile!,
                  null,
                  'belt_mk1',
                  'pipe_mk1',
                  DEFAULT_LAYOUT_OPTIONS
                ),
              },
            } as MessageEvent);
          }
        });
      }

      terminate() {
        return this.urlStr;
      }
    }

    globalThis.Worker = MockWorker as unknown as typeof Worker;
    const emptyGraph: FactoryGraph = { nodes: [], edges: [] };

    const profile1x = applyGameRulesToProfile(vanilla, DEFAULT_GAME_RULES);
    const profile2x = applyGameRulesToProfile(vanilla, {
      ...DEFAULT_GAME_RULES,
      partsCostMultiplier: 2,
    });
    const profileReset1x = applyGameRulesToProfile(vanilla, DEFAULT_GAME_RULES);
    expect(profileReset1x).toBe(profile1x); // Identical reference!

    // Solver Worker: 1x -> 1x (cached) -> 2x (re-sent) -> 1x reset (MUST re-send!)
    await solverClient.solve(emptyGraph, profile1x);
    await solverClient.solve(emptyGraph, profile1x);
    await solverClient.solve(emptyGraph, profile2x);
    await solverClient.solve(emptyGraph, profileReset1x);

    // Layout Worker: 1x -> 1x (cached) -> 2x (re-sent) -> 1x reset (MUST re-send!)
    await layoutWorkerClient.compile(emptyGraph, profile1x, null, 'belt_mk1', 'pipe_mk1', DEFAULT_LAYOUT_OPTIONS);
    await layoutWorkerClient.compile(emptyGraph, profile1x, null, 'belt_mk1', 'pipe_mk1', DEFAULT_LAYOUT_OPTIONS);
    await layoutWorkerClient.compile(emptyGraph, profile2x, null, 'belt_mk1', 'pipe_mk1', DEFAULT_LAYOUT_OPTIONS);
    await layoutWorkerClient.compile(emptyGraph, profileReset1x, null, 'belt_mk1', 'pipe_mk1', DEFAULT_LAYOUT_OPTIONS);

    const solverEvents = postedProfiles.filter((e) => e.workerKind === 'solver');
    expect(solverEvents).toEqual([
      { workerKind: 'solver', hasProfile: true, partsMult: 1 },
      { workerKind: 'solver', hasProfile: false, partsMult: 1 },
      { workerKind: 'solver', hasProfile: true, partsMult: 2 },
      { workerKind: 'solver', hasProfile: true, partsMult: 1 },
    ]);

    const layoutEvents = postedProfiles.filter((e) => e.workerKind === 'layout');
    expect(layoutEvents).toEqual([
      { workerKind: 'layout', hasProfile: true, partsMult: 1 },
      { workerKind: 'layout', hasProfile: false, partsMult: 1 },
      { workerKind: 'layout', hasProfile: true, partsMult: 2 },
      { workerKind: 'layout', hasProfile: true, partsMult: 1 },
    ]);
  });

  it('H2. Recursive Outpost lookup allows editing and deleting nested Outpost machines while activeSubGraphPath is Root []', () => {
    const ingotRec = findRecipe(vanilla, 'Iron Ingot');
    const plateRec = findRecipe(vanilla, 'Iron Plate');
    const ironOre = findItem(vanilla, 'Iron Ore');
    const ironIngot = findItem(vanilla, 'Iron Ingot');

    const outpost: SubGraphNode = {
      id: 'sg_smelting',
      kind: 'subgraph',
      label: 'Smelting Outpost',
      position: { x: 200, y: 100 },
      nodes: [
        {
          id: 'inner_ore',
          kind: 'source',
          position: { x: 0, y: 0 },
          itemId: ironOre.id,
          ratePerMin: 120,
        },
        {
          id: 'inner_smelter',
          kind: 'machine',
          position: { x: 200, y: 0 },
          recipeId: ingotRec.id,
          machineCount: 4,
          overclock: 1,
          somersloops: 0,
        },
      ],
      edges: [
        { id: 'inner_e1', source: 'inner_ore', target: 'inner_smelter', itemId: ironOre.id },
      ],
      inputPorts: [],
      outputPorts: [
        {
          id: 'port_ingot_out',
          label: 'Iron Ingot',
          itemId: ironIngot.id,
          internalNodeId: 'inner_smelter',
          internalHandleId: `out-${ironIngot.id}`,
        },
      ],
    };

    const rootGraph: FactoryGraph = {
      nodes: [
        outpost,
        {
          id: 'outer_ctor',
          kind: 'machine',
          position: { x: 520, y: 100 },
          recipeId: plateRec.id,
          machineCount: 4,
          overclock: 1,
          somersloops: 0,
        },
      ],
      edges: [
        {
          id: 'outer_e1',
          source: 'sg_smelting',
          sourceHandle: 'port_ingot_out',
          target: 'outer_ctor',
          targetHandle: `in-${ironIngot.id}`,
          itemId: ironIngot.id,
        },
      ],
    };

    useFactoryStore.setState({
      profile: vanilla,
      baseProfile: vanilla,
      graph: rootGraph,
      activeSubGraphPath: [],
    });

    const found = findNodeScopePath(useFactoryStore.getState().graph, 'inner_smelter');
    expect(found?.path).toEqual(['sg_smelting']);
    expect(found?.outpostLabels).toEqual(['Smelting Outpost']);

    // Update nested machine while activeSubGraphPath remains []
    useFactoryStore.getState().updateNode('inner_smelter', { machineCount: 10, overclock: 2.0 });
    const afterEdit = findNodeScopePath(useFactoryStore.getState().graph, 'inner_smelter');
    expect((afterEdit?.node as MachineNode).machineCount).toBe(10);
    expect((afterEdit?.node as MachineNode).overclock).toBe(2.0);

    // Delete nested machine from Root [] and verify dangling parent boundary port & outer belt are pruned
    useFactoryStore.getState().deleteNodes(['inner_smelter']);
    const updatedGraph = useFactoryStore.getState().graph;
    const updatedOutpost = updatedGraph.nodes.find((n) => n.id === 'sg_smelting') as SubGraphNode;
    expect(updatedOutpost.nodes.some((n) => n.id === 'inner_smelter')).toBe(false);
    expect(updatedOutpost.outputPorts).toHaveLength(0);
    expect(updatedGraph.edges).toHaveLength(0);
  });

  it('H3. Anchored autoScale scales megabases well beyond 500x and 1,000,000/min while unanchored preview chains stay 1x', async () => {
    const ingotRec = findRecipe(vanilla, 'Iron Ingot'); // 30 Ore -> 30 Ingot
    const plateRec = findRecipe(vanilla, 'Iron Plate'); // 30 Ingot -> 20 Iron Plate
    const ironOre = findItem(vanilla, 'Iron Ore');
    const ironIngot = findItem(vanilla, 'Iron Ingot');
    const ironPlate = findItem(vanilla, 'Iron Plate');

    // 75,000 Iron Plate Constructors @ 100% produce 1,500,000 Iron Plates/min (> 1e6/min edge flow)
    // and demand 2,250,000 Iron Ingots/min => requires 75,000 auto-sized Smelters (> 500x)!
    const megabaseGraph: FactoryGraph = {
      nodes: [
        {
          id: 'ore_src',
          kind: 'source',
          position: { x: 0, y: 0 },
          itemId: ironOre.id,
          ratePerMin: 120,
          autoSupply: true,
        },
        {
          id: 'auto_smelter',
          kind: 'machine',
          position: { x: 200, y: 0 },
          recipeId: ingotRec.id,
          machineCount: 1,
          overclock: 1,
          somersloops: 0,
          autoScale: true,
        },
        {
          id: 'plate_bank',
          kind: 'machine',
          position: { x: 450, y: 0 },
          recipeId: plateRec.id,
          machineCount: 75000,
          overclock: 1,
          somersloops: 0,
        },
        {
          id: 'plate_sink',
          kind: 'sink',
          position: { x: 700, y: 0 },
          itemId: ironPlate.id,
        },
        // Separate completely unanchored free-floating chain -> must remain at 1x preview!
        {
          id: 'free_src',
          kind: 'source',
          position: { x: 0, y: 300 },
          itemId: ironOre.id,
          ratePerMin: 120,
          autoSupply: true,
        },
        {
          id: 'free_smelter',
          kind: 'machine',
          position: { x: 200, y: 300 },
          recipeId: ingotRec.id,
          machineCount: 1,
          overclock: 1,
          somersloops: 0,
          autoScale: true,
        },
      ],
      edges: [
        { id: 'e_ore', source: 'ore_src', target: 'auto_smelter', itemId: ironOre.id },
        { id: 'e_ingot', source: 'auto_smelter', target: 'plate_bank', itemId: ironIngot.id },
        { id: 'e_plates', source: 'plate_bank', target: 'plate_sink', itemId: ironPlate.id },
        { id: 'e_free', source: 'free_src', target: 'free_smelter', itemId: ironOre.id },
      ],
    };

    const solved = await solveFactoryGraph(megabaseGraph, vanilla);
    expect(solved.nodes['auto_smelter'].computedMachineCount).toBeCloseTo(75000, 1);
    expect(solved.edges['e_plates'].flowPerMin).toBeCloseTo(1500000, 1);
    expect(solved.edges['e_ingot'].flowPerMin).toBeCloseTo(2250000, 1);
    expect(solved.nodes['free_smelter'].computedMachineCount).toBeCloseTo(1, 4);
  });

  it('M1. Factory Layout Active View scope expands collapsed SubGraphNode Outposts instead of dropping them', async () => {
    const ingotRec = findRecipe(vanilla, 'Iron Ingot');
    const plateRec = findRecipe(vanilla, 'Iron Plate');
    const ironOre = findItem(vanilla, 'Iron Ore');
    const ironIngot = findItem(vanilla, 'Iron Ingot');
    const ironPlate = findItem(vanilla, 'Iron Plate');

    const graphWithOutpost: FactoryGraph = {
      nodes: [
        {
          id: 'src_ore',
          kind: 'source',
          position: { x: 0, y: 0 },
          itemId: ironOre.id,
          ratePerMin: 60,
        },
        {
          id: 'outpost_smelt',
          kind: 'subgraph',
          label: 'Smelter Block',
          position: { x: 240, y: 0 },
          nodes: [
            {
              id: 'sg_smelter',
              kind: 'machine',
              position: { x: 0, y: 0 },
              recipeId: ingotRec.id,
              machineCount: 2,
              overclock: 1,
              somersloops: 0,
            },
          ],
          edges: [],
          inputPorts: [
            {
              id: 'in_ore',
              label: 'Iron Ore',
              itemId: ironOre.id,
              internalNodeId: 'sg_smelter',
              internalHandleId: `in-${ironOre.id}`,
            },
          ],
          outputPorts: [
            {
              id: 'out_ingot',
              label: 'Iron Ingot',
              itemId: ironIngot.id,
              internalNodeId: 'sg_smelter',
              internalHandleId: `out-${ironIngot.id}`,
            },
          ],
        },
        {
          id: 'ctor_plate',
          kind: 'machine',
          position: { x: 520, y: 0 },
          recipeId: plateRec.id,
          machineCount: 2,
          overclock: 1,
          somersloops: 0,
        },
        {
          id: 'sink_plate',
          kind: 'sink',
          position: { x: 760, y: 0 },
          itemId: ironPlate.id,
        },
      ],
      edges: [
        {
          id: 'e1',
          source: 'src_ore',
          target: 'outpost_smelt',
          targetHandle: 'in_ore',
          itemId: ironOre.id,
        },
        {
          id: 'e2',
          source: 'outpost_smelt',
          sourceHandle: 'out_ingot',
          target: 'ctor_plate',
          itemId: ironIngot.id,
        },
        {
          id: 'e3',
          source: 'ctor_plate',
          target: 'sink_plate',
          itemId: ironPlate.id,
        },
      ],
    };

    const solved = await solveFactoryGraph(graphWithOutpost, vanilla);
    const activeLayout = compileFactoryLayout(
      graphWithOutpost,
      vanilla,
      solved,
      'belt_mk3',
      'pipe_mk1',
      { ...DEFAULT_LAYOUT_OPTIONS, scopeMode: 'active' }
    );

    expect(activeLayout.machines).toHaveLength(4); // 2 Outpost Smelters + 2 Outer Constructors!
    expect(activeLayout.conduits.length).toBeGreaterThanOrEqual(3);
  });

  it('M2. .sfmd importer indexes multi-output Splitters/Priority Splitters sequentially, imports Outpost Data[], and extracts 1.2 multipliers', async () => {
    const sfmd: SfmdDocument = {
      Version: '1.2.0',
      Path: 'Angled',
      InputMultiplier: 2,
      PowerMultiplier: 3,
      SpaceElevatorMultiplier: 4,
      Data: [
        { Name: 'Iron Ore', X: 0, Y: 0, Max: 90 },
        {
          Name: 'Smelting Outpost',
          X: 200,
          Y: 0,
          Inputs: { 'Iron Ore': [0] },
          Data: [
            { Name: 'Iron Ingot', X: 0, Y: 0, Count: 3 },
          ],
        },
        { Name: 'Priority Splitter', X: 400, Y: 0, Inputs: [[1, 'Iron Ingot']] },
        { Name: 'Splitter', X: 600, Y: -80, Inputs: [[2, 'Iron Ingot']] },
        { Name: 'AWESOME Sink', X: 600, Y: 100, Inputs: [[2, 'Iron Ingot']] },
        { Name: 'Storage Container', X: 820, Y: -140, Inputs: [[3, 'Iron Ingot']] },
        { Name: 'Storage Container', X: 820, Y: -60, Inputs: [[3, 'Iron Ingot']] },
        { Name: 'Storage Container', X: 820, Y: 20, Inputs: [[3, 'Iron Ingot']] },
      ],
    };

    const imported = parseSfmdToFactoryGraph(sfmd, vanilla);
    expect(imported.warnings).toHaveLength(0);
    expect(imported.suggestedConnectionStyle).toBe('angled');
    expect(imported.suggestedGameRules).toEqual({
      partsCostMultiplier: 2,
      powerCostMultiplier: 3,
      spacePartsCostMultiplier: 4,
    });

    const sg = imported.graph.nodes.find((n) => n.kind === 'subgraph') as SubGraphNode;
    expect(sg).toBeDefined();
    expect(sg.label).toBe('Smelting Outpost');
    expect(sg.inputPorts.length).toBeGreaterThanOrEqual(1);
    expect(sg.outputPorts.length).toBeGreaterThanOrEqual(1);

    // Priority Splitter outputs must be out-priority (primary) then out-overflow (secondary)
    const priSpl = imported.graph.nodes.find((n) => n.kind === 'priority_splitter')!;
    const priOuts = imported.graph.edges.filter((e) => e.source === priSpl.id);
    expect(priOuts.map((e) => ({ handle: e.sourceHandle, pri: e.priority }))).toEqual([
      { handle: 'out-priority', pri: 'primary' },
      { handle: 'out-overflow', pri: 'secondary' },
    ]);

    // Regular Splitter outputs must increment out-0, out-1, out-2
    const regSpl = imported.graph.nodes.find((n) => n.kind === 'splitter')!;
    const regOuts = imported.graph.edges.filter((e) => e.source === regSpl.id);
    expect(regOuts.map((e) => e.sourceHandle)).toEqual(['out-0', 'out-1', 'out-2']);

    // Verify the imported Outpost solves end-to-end with 90/min flow!
    const solved = await solveFactoryGraph(imported.graph, vanilla);
    const totalOut = regOuts.reduce((acc, e) => acc + (solved.edges[e.id]?.flowPerMin ?? 0), 0);
    expect(totalOut).toBeCloseTo(90, 3);
  });

  it('M3. serializeLayoutToSvg renders icons, flow chevrons, trunk rate pills, Somersloop badges, and logistics badges', async () => {
    const plateRec = findRecipe(vanilla, 'Iron Plate');
    const ironIngot = findItem(vanilla, 'Iron Ingot');
    const ironPlate = findItem(vanilla, 'Iron Plate');

    const graph: FactoryGraph = {
      nodes: [
        {
          id: 'src',
          kind: 'source',
          position: { x: 0, y: 0 },
          itemId: ironIngot.id,
          ratePerMin: 30,
          locked: true,
        },
        {
          id: 'ctor',
          kind: 'machine',
          position: { x: 250, y: 0 },
          recipeId: plateRec.id,
          machineCount: 1,
          overclock: 1.25,
          somersloops: 1,
        },
        {
          id: 'sink',
          kind: 'sink',
          position: { x: 500, y: 0 },
          itemId: ironPlate.id,
          sinkMode: 'awesome',
        },
      ],
      edges: [
        { id: 'e1', source: 'src', target: 'ctor', itemId: ironIngot.id },
        { id: 'e2', source: 'ctor', target: 'sink', itemId: ironPlate.id },
      ],
    };

    const solved = await solveFactoryGraph(graph, vanilla);
    const layout = compileFactoryLayout(graph, vanilla, solved, 'belt_mk2', 'pipe_mk1');
    const svg = serializeLayoutToSvg(layout, DEFAULT_LAYOUT_OPTIONS, true, '#f97316');

    expect(svg).toContain('<image href=');
    expect(svg).toContain('<polygon points="-5,-4 5,0 -5,4 -2.5,0"');
    expect(svg).toContain('/m</text>');
    expect(svg).toContain('🟣×1');
    expect(svg).toContain('LOCKED');
    expect(svg).toContain('30 MW');
  });

  it('M4. getProfileSpaceElevatorPhases resolves FantisFactory lore item names and icons via bilingual aliases', () => {
    const phases = getProfileSpaceElevatorPhases(fantisfactory);
    const allParts = phases.flatMap((p) => p.parts);
    expect(allParts).toHaveLength(15); // 1 + 3 + 3 + 4 + 4 across Phases 1-5 (12 unique elevator parts)
    expect(new Set(allParts.map((p) => p.itemId)).size).toBe(12);
    // Every single phase part must resolve to an actual itemId & lore name in FantisFactory
    for (const pt of allParts) {
      expect(pt.itemId).toBeDefined();
      expect(pt.icon).toBeTruthy();
      expect(pt.name).not.toBe(pt.canonicalName);
    }
    expect(allParts.some((p) => p.name === 'Starfire Propulsion Engine')).toBe(true);
    expect(allParts.some((p) => p.name === 'Astral Warp Vessel')).toBe(true);
  });

  it('M5 & L3. SpatialIndex hitTest detects conduits across 64m cell boundaries when zoomed out, and all 4 profiles have 100% explicit footprints', () => {
    // Conduit segment lies in cell cx=0 (x = 62.5m), cursor taps in cell cx=1 (x = 67.0m) with zoomed-out tolerance 6m
    const emptyBase = compileFactoryLayout({ nodes: [], edges: [] }, vanilla, null, 'belt_mk1', 'pipe_mk1');
    const syntheticLayout: PhysicalFactoryLayout = {
      ...emptyBase,
      widthM: 160,
      heightM: 160,
      conduits: [
        {
          id: 'cross_cell_belt',
          form: 'solid',
          itemId: 'iron_ingot',
          itemName: 'Iron Ingot',
          ratePerMin: 60,
          tierId: 'belt_mk1',
          tierName: 'Belt Mk.1',
          tierIndex: 0,
          tierCapacityPerMin: 60,
          exceedsMaxTier: false,
          isLoopback: false,
          lengthM: 40,
          points: [
            { x: 62.5, y: 10 },
            { x: 62.5, y: 50 },
          ],
        },
      ],
    };

    const index = new LayoutSpatialIndex(syntheticLayout);
    const hit = index.hitTest(67.0, 30.0, {
      showLogistics: true,
      showConduits: true,
      conduitToleranceM: 6.0,
    });
    expect(hit).not.toBeNull();
    expect(hit?.kind).toBe('conduit');
    if (hit?.kind === 'conduit') {
      expect(hit.data.id).toBe('cross_cell_belt');
    }

    // L3: Zero machines across all 4 profiles use the generic 10x14 category fallback footprint
    for (const prof of [vanilla, sfPlus, pep, fantisfactory]) {
      for (const m of Object.values(prof.machines)) {
        expect(m.footprint).toBeDefined();
        const isGenericFallback =
          m.footprint!.widthM === 10 && m.footprint!.lengthM === 14;
        expect(isGenericFallback).toBe(false);
      }
    }
  });
});
