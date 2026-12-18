import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ModProfile, ModProfileId } from '../../types/profile';
import { SAVE_SCHEMA_VERSION, type SavedFactoryDocument } from '../../types/graph';
import { buildDeadlockDemoGraph, buildStarterGraph, useFactoryStore } from '../factoryStore';
import { filterRecipes, searchItems } from '../../utils/search';
import { solveFactoryGraph } from '../../solver/engine';
import { planProductionChain } from '../../wizard/planner';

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

  it('Audit H1: changing a SourceNode itemId auto-syncs outgoing edges and preserves stable out-source handle', async () => {
    const vanilla = loadProfile('vanilla');
    const ironOre = searchItems(vanilla, 'Iron Ore').find((i) => i.name === 'Iron Ore')!;
    const copperOre = searchItems(vanilla, 'Copper Ore').find((i) => i.name === 'Copper Ore')!;
    const copperIngotRec = Object.values(vanilla.recipes).find((r) => r.name === 'Copper Ingot')!;

    useFactoryStore.setState({
      profile: vanilla,
      profileId: 'vanilla',
      activeSubGraphPath: [],
      graph: {
        nodes: [
          { id: 'src1', kind: 'source', position: { x: 0, y: 0 }, itemId: ironOre.id, ratePerMin: 60 },
          { id: 'sm1', kind: 'machine', position: { x: 200, y: 0 }, recipeId: copperIngotRec.id, machineCount: 1, overclock: 1, somersloops: 0 },
        ],
        edges: [
          { id: 'e1', source: 'src1', sourceHandle: 'out-source', target: 'sm1', itemId: ironOre.id },
        ],
      },
    });

    // Change SourceNode item from Iron Ore -> Copper Ore
    useFactoryStore.getState().updateNode('src1', { itemId: copperOre.id });
    const updatedGraph = useFactoryStore.getState().graph;
    expect(updatedGraph.edges[0].itemId).toBe(copperOre.id);
    expect(updatedGraph.edges[0].sourceHandle).toBe('out-source');

    const res = await solveFactoryGraph(updatedGraph, vanilla);
    expect(res.nodes['sm1'].utilization).toBeCloseTo(1.0, 5);
    expect(res.edges['e1'].flowPerMin).toBeCloseTo(30, 5);
  });

  it('Audit H2 & H3: storage/target sinks draw 0 MW (AWESOME Sink draws 30 MW), and Wizard Outpost wrapping strips internal target sinks', async () => {
    const vanilla = loadProfile('vanilla');
    const ironPlate = searchItems(vanilla, 'Iron Plate').find((i) => i.name === 'Iron Plate')!;

    const plan = await planProductionChain(vanilla, {
      targetItemId: ironPlate.id,
      targetRatePerMin: 20,
      maxTier: 2,
      allowAlternates: false,
    });

    // H2: Wizard target sink is storage mode (0 MW) -> only Smelter (4 MW) + Constructor (4 MW) = 8 MW!
    const flatSolved = await solveFactoryGraph(plan.graph, vanilla);
    expect(flatSolved.power.consumedAvgMW).toBeCloseTo(8.0, 4);

    // Switching sinkMode to 'awesome' adds 30 MW + sink points
    const awesomeGraph = {
      ...plan.graph,
      nodes: plan.graph.nodes.map((n) =>
        n.kind === 'sink' ? { ...n, sinkMode: 'awesome' as const } : n
      ),
    };
    const awesomeSolved = await solveFactoryGraph(awesomeGraph, vanilla);
    expect(awesomeSolved.power.consumedAvgMW).toBeCloseTo(38.0, 4);
    expect(awesomeSolved.sinkPointsPerMin).toBeGreaterThan(0);

    // H3: Wrapping Wizard plan in a Sub-Graph strips internal target sinks and wires external consumer cleanly
    useFactoryStore.setState({
      profile: vanilla,
      profileId: 'vanilla',
      activeSubGraphPath: [],
      graph: { nodes: [], edges: [] },
    });
    useFactoryStore.getState().insertGraphFragment(plan.graph, 'Plate Outpost');
    const sgGraph = useFactoryStore.getState().graph;
    const sg = sgGraph.nodes[0];
    expect(sg.kind).toBe('subgraph');
    if (sg.kind === 'subgraph') {
      expect(sg.nodes.some((n) => n.kind === 'sink' && !n.isOverflowSink)).toBe(false);
      expect(sg.outputPorts.length).toBe(1);

      // Connect external consumer sink to the Outpost's exposed outputPort -> receives full 20/min!
      const withExternal: typeof sgGraph = {
        nodes: [
          sg,
          { id: 'ext_sink', kind: 'sink', position: { x: 600, y: 0 }, itemId: ironPlate.id, sinkMode: 'storage' },
        ],
        edges: [
          {
            id: 'e_outpost_to_sink',
            source: sg.id,
            sourceHandle: sg.outputPorts[0].id,
            target: 'ext_sink',
            targetHandle: 'in-sink',
            itemId: ironPlate.id,
          },
        ],
      };
      const extSolved = await solveFactoryGraph(withExternal, vanilla);
      expect(extSolved.edges['e_outpost_to_sink'].flowPerMin).toBeCloseTo(20, 4);
      expect(extSolved.nodes[sg.id].outputRates[ironPlate.id]).toBeCloseTo(20, 4);
    }
  });

  it('Selection state: single-click switches cleanly, Shift+Click / Box-Select toggles multi-selection atomically', () => {
    const store = useFactoryStore.getState();
    store.setSelectedNodeIds([]);

    // Plain click A -> only A selected
    store.selectNode('node_a');
    expect(useFactoryStore.getState().selectedNodeIds).toEqual(['node_a']);
    expect(useFactoryStore.getState().selectedNodeId).toBe('node_a');

    // Plain click B -> replaces A with B (never sticks A!)
    store.selectNode('node_b');
    expect(useFactoryStore.getState().selectedNodeIds).toEqual(['node_b']);
    expect(useFactoryStore.getState().selectedNodeId).toBe('node_b');

    // Shift+Click adds C -> ['node_b', 'node_c'], single-node inspector clears
    store.applyNodeSelectionChanges([{ id: 'node_c', selected: true }]);
    expect(useFactoryStore.getState().selectedNodeIds).toEqual(['node_b', 'node_c']);
    expect(useFactoryStore.getState().selectedNodeId).toBeNull();

    // Shift+Click removes B -> ['node_c'], single-node inspector returns to C
    store.applyNodeSelectionChanges([{ id: 'node_b', selected: false }]);
    expect(useFactoryStore.getState().selectedNodeIds).toEqual(['node_c']);
    expect(useFactoryStore.getState().selectedNodeId).toBe('node_c');
  });
});
