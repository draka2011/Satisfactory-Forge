import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SAVE_SCHEMA_VERSION, type FactoryGraph, type SubGraphNode } from '../../types/graph';
import {
  profileSupportsRateSplitter,
  type ModProfile,
  type ModProfileId,
} from '../../types/profile';
import { solveFactoryGraph } from '../engine';
import { planProductionChain } from '../../wizard/planner';
import { useFactoryStore } from '../../store/factoryStore';

const PUBLIC_DIR = path.resolve(import.meta.dirname, '../../../public');

function loadProfile(id: ModProfileId): ModProfile {
  return JSON.parse(
    fs.readFileSync(path.join(PUBLIC_DIR, 'profiles', id, 'profile.json'), 'utf-8')
  ) as ModProfile;
}

describe('Audit v2 Regression Suite (H1–H4, M1, M4, M5, L1)', () => {
  const vanilla = loadProfile('vanilla');
  const sfPlus = loadProfile('sf_plus');
  const pep = loadProfile('pep');
  const fantis = loadProfile('fantisfactory');

  it('H1: Solid fuel rods & solid biofuel retain form="solid" and award AWESOME Sink points', async () => {
    for (const p of [vanilla, pep]) {
      expect(p.items['solid_biofuel']?.form).toBe('solid');
      expect(p.items['uranium_fuel_rod']?.form).toBe('solid');
      expect(p.items['plutonium_fuel_rod']?.form).toBe('solid');
      expect(p.items['ficsonium_fuel_rod']?.form).toBe('solid');
    }
    expect(sfPlus.items['uranium_fuel_rod']?.form).toBe('solid');

    const pfr = vanilla.items['plutonium_fuel_rod'];
    const graph: FactoryGraph = {
      nodes: [
        { id: 'src', kind: 'source', position: { x: 0, y: 0 }, itemId: pfr.id, ratePerMin: 2 },
        { id: 'sink', kind: 'sink', position: { x: 200, y: 0 }, itemId: pfr.id, sinkMode: 'awesome' },
      ],
      edges: [{ id: 'e1', source: 'src', target: 'sink', itemId: pfr.id }],
    };
    const res = await solveFactoryGraph(graph, vanilla, { selectedBeltTierId: 'belt_mk1' });
    expect(res.sinkPointsPerMin).toBeCloseTo(2 * pfr.sinkPoints, 2);
    expect(res.edges['e1'].capacityPerMin).toBe(60); // Belt Mk.1 (60/m), not Pipe (300/600 m³/m)
  });

  it('H2: Converting Splitter/Merger kinds remaps handles and changing Machine recipe prunes incompatible edges', () => {
    const ironOre = vanilla.items['iron_ore'];
    const ironIngot = vanilla.items['iron_ingot'];
    const ironPlate = vanilla.items['iron_plate'];
    const plateRec = Object.values(vanilla.recipes).find((r) => r.name === 'Iron Plate')!;
    const rodRec = Object.values(vanilla.recipes).find((r) => r.name === 'Iron Rod')!;

    useFactoryStore.setState({
      profile: vanilla,
      profileId: 'vanilla',
      activeSubGraphPath: [],
      graph: {
        nodes: [
          { id: 's1', kind: 'source', position: { x: 0, y: 0 }, itemId: ironOre.id, ratePerMin: 60 },
          { id: 's2', kind: 'source', position: { x: 0, y: 80 }, itemId: ironOre.id, ratePerMin: 60 },
          { id: 'mrg', kind: 'merger', position: { x: 160, y: 40 }, itemId: ironOre.id },
          { id: 'spl', kind: 'splitter', position: { x: 320, y: 40 }, itemId: ironOre.id },
          { id: 'sk1', kind: 'sink', position: { x: 500, y: 0 }, itemId: ironOre.id },
          { id: 'sk2', kind: 'sink', position: { x: 500, y: 80 }, itemId: ironOre.id },
          { id: 'src_ingot', kind: 'source', position: { x: 0, y: 200 }, itemId: ironIngot.id, ratePerMin: 30 },
          {
            id: 'ctor',
            kind: 'machine',
            position: { x: 200, y: 200 },
            recipeId: plateRec.id,
            machineCount: 1,
            overclock: 1,
            somersloops: 0,
          },
          { id: 'sk_plate', kind: 'sink', position: { x: 420, y: 200 }, itemId: ironPlate.id },
        ],
        edges: [
          { id: 'em1', source: 's1', target: 'mrg', targetHandle: 'in-0', itemId: ironOre.id },
          { id: 'em2', source: 's2', target: 'mrg', targetHandle: 'in-1', itemId: ironOre.id },
          { id: 'ems', source: 'mrg', sourceHandle: 'out-0', target: 'spl', targetHandle: 'in-0', itemId: ironOre.id },
          { id: 'es1', source: 'spl', sourceHandle: 'out-0', target: 'sk1', itemId: ironOre.id },
          { id: 'es2', source: 'spl', sourceHandle: 'out-1', target: 'sk2', itemId: ironOre.id },
          { id: 'ec_in', source: 'src_ingot', target: 'ctor', targetHandle: `in-${ironIngot.id}`, itemId: ironIngot.id },
          { id: 'ec_out', source: 'ctor', sourceHandle: `out-${ironPlate.id}`, target: 'sk_plate', itemId: ironPlate.id },
        ],
      },
    });

    // Merger -> Priority Merger -> Merger handle remapping
    useFactoryStore.getState().updateNode('mrg', { kind: 'priority_merger' });
    let g = useFactoryStore.getState().graph;
    expect(g.edges.find((e) => e.id === 'em1')?.targetHandle).toBe('in-priority');
    expect(g.edges.find((e) => e.id === 'em2')?.targetHandle).toBe('in-secondary');

    useFactoryStore.getState().updateNode('mrg', { kind: 'merger' });
    g = useFactoryStore.getState().graph;
    expect(g.edges.find((e) => e.id === 'em1')?.targetHandle).toBe('in-0');
    expect(g.edges.find((e) => e.id === 'em2')?.targetHandle).toBe('in-1');

    // Splitter -> Priority Splitter -> Splitter handle remapping
    useFactoryStore.getState().updateNode('spl', { kind: 'priority_splitter' });
    g = useFactoryStore.getState().graph;
    expect(g.edges.find((e) => e.id === 'es1')?.sourceHandle).toBe('out-priority');
    expect(g.edges.find((e) => e.id === 'es2')?.sourceHandle).toBe('out-overflow');

    useFactoryStore.getState().updateNode('spl', { kind: 'splitter' });
    g = useFactoryStore.getState().graph;
    expect(g.edges.find((e) => e.id === 'es1')?.sourceHandle).toBe('out-0');
    expect(g.edges.find((e) => e.id === 'es2')?.sourceHandle).toBe('out-1');

    // Recipe switch: Iron Plate -> Iron Rod keeps compatible Iron Ingot input and prunes obsolete Iron Plate output
    useFactoryStore.getState().updateNode('ctor', { recipeId: rodRec.id });
    g = useFactoryStore.getState().graph;
    expect(g.edges.some((e) => e.id === 'ec_in')).toBe(true);
    expect(g.edges.some((e) => e.id === 'ec_out')).toBe(false);
  });

  it('H3: Duplicating an Outpost (SubGraphNode) remaps internalNodeIds and portIds cleanly', async () => {
    const ironOre = vanilla.items['iron_ore'];
    const ironIngot = vanilla.items['iron_ingot'];
    const smelterRec = Object.values(vanilla.recipes).find((r) => r.name === 'Iron Ingot')!;

    const sg: SubGraphNode = {
      id: 'sg_orig',
      kind: 'subgraph',
      label: 'Smelt Outpost',
      position: { x: 200, y: 0 },
      nodes: [
        {
          id: 'inner_m1',
          kind: 'machine',
          position: { x: 0, y: 0 },
          recipeId: smelterRec.id,
          machineCount: 1,
          overclock: 1,
          somersloops: 0,
        },
      ],
      edges: [],
      inputPorts: [{ id: 'p_in', label: 'Ore', itemId: ironOre.id, internalNodeId: 'inner_m1' }],
      outputPorts: [{ id: 'p_out', label: 'Ingot', itemId: ironIngot.id, internalNodeId: 'inner_m1' }],
    };

    useFactoryStore.setState({
      profile: vanilla,
      profileId: 'vanilla',
      activeSubGraphPath: [],
      graph: {
        nodes: [
          { id: 'src', kind: 'source', position: { x: 0, y: 0 }, itemId: ironOre.id, ratePerMin: 30 },
          sg,
          { id: 'sk', kind: 'sink', position: { x: 440, y: 0 }, itemId: ironIngot.id },
        ],
        edges: [
          { id: 'e_in', source: 'src', target: 'sg_orig', targetHandle: 'p_in', itemId: ironOre.id },
          { id: 'e_out', source: 'sg_orig', sourceHandle: 'p_out', target: 'sk', itemId: ironIngot.id },
        ],
      },
      selectedNodeIds: ['src', 'sg_orig', 'sk'],
      selectedNodeId: null,
    });

    useFactoryStore.getState().duplicateSelection();
    // Delete original nodes so ONLY the cloned Outpost + cloned Source + cloned Sink remain!
    useFactoryStore.getState().deleteNodes(['src', 'sg_orig', 'sk']);

    const after = useFactoryStore.getState().graph;
    const clonedSg = after.nodes.find((n): n is SubGraphNode => n.kind === 'subgraph')!;
    expect(clonedSg).toBeDefined();
    expect(clonedSg.id).not.toBe('sg_orig');
    expect(clonedSg.inputPorts[0].id).not.toBe('p_in');
    expect(clonedSg.inputPorts[0].internalNodeId).toBe(clonedSg.nodes[0].id);
    expect(clonedSg.outputPorts[0].internalNodeId).toBe(clonedSg.nodes[0].id);

    const res = await solveFactoryGraph(after, vanilla);
    expect(Object.values(res.edges).every((e) => Math.abs(e.flowPerMin - 30) < 1e-4)).toBe(true);
  });

  it('H4: Priority Merger [SEC] flows passively into a Sink and never outbids [PRI] with 0-input Extractors', async () => {
    const water = vanilla.items['water'];
    const bauxite = vanilla.items['bauxite'];
    const coal = vanilla.items['coal'];
    const aluminaSol = vanilla.items['alumina_solution'];
    const scrap = vanilla.items['aluminum_scrap'];
    const waterExtRec = Object.values(vanilla.recipes).find(
      (r) => vanilla.machines[r.machineId]?.category === 'extraction' && r.outputs.some((o) => o.itemId === water.id)
    )!;
    const sloppyRec = Object.values(vanilla.recipes).find((r) => r.name === 'Alternate: Sloppy Alumina')!;
    const scrapRec = Object.values(vanilla.recipes).find((r) => r.name === 'Aluminum Scrap')!;

    // Part A: Passive Source A (PRI, 60) + Source B (SEC, 60) -> Priority Merger -> Capped Sink (90) => 60 PRI + 30 SEC
    const passiveGraph: FactoryGraph = {
      nodes: [
        { id: 'sa', kind: 'source', position: { x: 0, y: 0 }, itemId: water.id, ratePerMin: 60 },
        { id: 'sb', kind: 'source', position: { x: 0, y: 80 }, itemId: water.id, ratePerMin: 60 },
        { id: 'pm', kind: 'priority_merger', position: { x: 180, y: 40 }, itemId: water.id },
        { id: 'sk', kind: 'sink', position: { x: 360, y: 40 }, itemId: water.id, rateCapPerMin: 90 },
      ],
      edges: [
        { id: 'ep', source: 'sa', target: 'pm', targetHandle: 'in-priority', priority: 'primary', itemId: water.id },
        { id: 'es', source: 'sb', target: 'pm', targetHandle: 'in-secondary', priority: 'secondary', itemId: water.id },
        { id: 'eo', source: 'pm', target: 'sk', itemId: water.id },
      ],
    };
    const passiveRes = await solveFactoryGraph(passiveGraph, vanilla);
    expect(passiveRes.edges['ep'].flowPerMin).toBeCloseTo(60, 5);
    expect(passiveRes.edges['es'].flowPerMin).toBeCloseTo(30, 5);

    // Part B: 2x Scrap Refinery (240/min recycled water on PRI) vs 1x Water Extractor (120/min fresh water on SEC)
    // feeding a 200/min consumer -> PRI must supply full 200/min (or 240 w/ overflow) before SEC extractor supplies 0!
    const extVsRecycled: FactoryGraph = {
      nodes: [
        { id: 's_alum', kind: 'source', position: { x: 0, y: 0 }, itemId: aluminaSol.id, ratePerMin: 480 },
        { id: 's_coal', kind: 'source', position: { x: 0, y: 80 }, itemId: coal.id, ratePerMin: 240 },
        {
          id: 'scrap_2x',
          kind: 'machine',
          position: { x: 180, y: 40 },
          recipeId: scrapRec.id,
          machineCount: 2, // 240/min water capacity
          overclock: 1,
          somersloops: 0,
        },
        { id: 'sk_scrap', kind: 'sink', position: { x: 380, y: 0 }, itemId: scrap.id },
        {
          id: 'w_ext',
          kind: 'machine',
          position: { x: 180, y: 180 },
          recipeId: waterExtRec.id,
          machineCount: 1, // 120/min fresh water capacity
          overclock: 1,
          somersloops: 0,
        },
        { id: 'pm_w', kind: 'priority_merger', position: { x: 400, y: 120 }, itemId: water.id },
        { id: 's_baux', kind: 'source', position: { x: 400, y: 220 }, itemId: bauxite.id, ratePerMin: 200 },
        {
          id: 'sloppy_1x',
          kind: 'machine',
          position: { x: 600, y: 140 },
          recipeId: sloppyRec.id,
          machineCount: 1, // demands 200/min water
          overclock: 1,
          somersloops: 0,
        },
      ],
      edges: [
        { id: 'e1', source: 's_alum', target: 'scrap_2x', itemId: aluminaSol.id },
        { id: 'e2', source: 's_coal', target: 'scrap_2x', itemId: coal.id },
        { id: 'e3', source: 'scrap_2x', target: 'sk_scrap', itemId: scrap.id },
        { id: 'e_pri', source: 'scrap_2x', target: 'pm_w', targetHandle: 'in-priority', priority: 'primary', itemId: water.id },
        { id: 'e_sec', source: 'w_ext', target: 'pm_w', targetHandle: 'in-secondary', priority: 'secondary', itemId: water.id },
        { id: 'e_mw', source: 'pm_w', target: 'sloppy_1x', itemId: water.id },
        { id: 'e_bx', source: 's_baux', target: 'sloppy_1x', itemId: bauxite.id },
      ],
    };
    const extRes = await solveFactoryGraph(extVsRecycled, vanilla);
    expect(extRes.edges['e_pri'].flowPerMin).toBeCloseTo(200, 4);
    expect(extRes.edges['e_sec'].flowPerMin).toBeCloseTo(0, 4);
  });

  it('M1 & M4: Drag undo restores pre-drag start position; Outpost node deletion & undo sanitize ports and path; importDocument validates profileId', async () => {
    const ironOre = vanilla.items['iron_ore'];
    const initial: FactoryGraph = {
      nodes: [{ id: 'n1', kind: 'source', position: { x: 100, y: 100 }, itemId: ironOre.id, ratePerMin: 60 }],
      edges: [],
    };

    useFactoryStore.setState({
      profile: vanilla,
      profileId: 'vanilla',
      activeSubGraphPath: [],
      graph: initial,
      past: [],
      future: [],
    });

    // Simulate 3 drag frames from (100,100) -> (180,150) -> (250,200) -> dragEnd at (300,240)
    const preDragSnapshot = useFactoryStore.getState().graph;
    useFactoryStore.getState().moveNodesInActiveScope(new Map([['n1', { x: 180, y: 150 }]]), null);
    useFactoryStore.getState().moveNodesInActiveScope(new Map([['n1', { x: 250, y: 200 }]]), null);
    useFactoryStore.getState().moveNodesInActiveScope(new Map([['n1', { x: 300, y: 240 }]]), preDragSnapshot);

    expect(useFactoryStore.getState().graph.nodes[0].position).toEqual({ x: 300, y: 240 });
    useFactoryStore.getState().undo();
    expect(useFactoryStore.getState().graph.nodes[0].position).toEqual({ x: 100, y: 100 });

    // M4: Create Outpost, enter it, expose port, delete internal node -> parent port is cleaned up
    useFactoryStore.getState().wrapNodesInSubGraph(['n1'], 'Test Outpost');
    const sg = useFactoryStore.getState().graph.nodes[0] as SubGraphNode;
    useFactoryStore.getState().enterSubGraph(sg.id);
    useFactoryStore.getState().exposePortOnCurrentSubGraph('output', 'n1', ironOre.id, 'Ore Out', 'out-source');
    expect((useFactoryStore.getState().graph.nodes[0] as SubGraphNode).outputPorts.length).toBe(1);

    useFactoryStore.getState().deleteNode('n1');
    expect((useFactoryStore.getState().graph.nodes[0] as SubGraphNode).outputPorts.length).toBe(0);

    // Undo back past Outpost creation -> activeSubGraphPath is pruned automatically
    useFactoryStore.getState().undo();
    useFactoryStore.getState().undo();
    useFactoryStore.getState().undo();
    expect(useFactoryStore.getState().activeSubGraphPath).toEqual([]);

    // importDocument rejects bogus profileId cleanly
    await expect(
      useFactoryStore.getState().importDocument({
        schemaVersion: SAVE_SCHEMA_VERSION,
        // @ts-expect-error testing invalid profileId
        profileId: 'non_existent_mod',
        name: 'Bad Save',
        savedAt: new Date().toISOString(),
        graph: { nodes: [], edges: [] },
      })
    ).rejects.toThrow(/Unsupported profileId/);
  });

  it('M5: Wizard planner cascades 3-way splitters so no splitter exceeds 3 outgoing belts', async () => {
    // Turbo Motor or Supercomputer chain has shared items feeding multiple stages; verify <= 3 outgoing edges per splitter
    const target = Object.values(vanilla.items).find((i) => i.name === 'Turbo Motor')!;
    const plan = await planProductionChain(vanilla, {
      targetItemId: target.id,
      targetRatePerMin: 10,
      maxTier: 10,
      allowAlternates: false,
    });
    const splitters = plan.graph.nodes.filter((n) => n.kind === 'splitter');
    for (const sp of splitters) {
      const outs = plan.graph.edges.filter((e) => e.source === sp.id);
      expect(outs.length).toBeLessThanOrEqual(3);
    }
  });

  it('L1: Rate Splitters are strictly restricted to profiles that define a rate_splitter machine (SF+ only)', async () => {
    expect(profileSupportsRateSplitter(vanilla)).toBe(false);
    expect(profileSupportsRateSplitter(pep)).toBe(false);
    expect(profileSupportsRateSplitter(fantis)).toBe(false);
    expect(profileSupportsRateSplitter(sfPlus)).toBe(true);

    // Store rejects adding or converting to rate_splitter when active profile is Vanilla
    useFactoryStore.setState({
      profile: vanilla,
      profileId: 'vanilla',
      activeSubGraphPath: [],
      graph: {
        nodes: [{ id: 'sp1', kind: 'splitter', position: { x: 0, y: 0 } }],
        edges: [],
      },
    });
    useFactoryStore.getState().addNode({
      id: 'rs_illegal',
      kind: 'rate_splitter',
      position: { x: 50, y: 50 },
      outputLimits: [10, 20, null],
    });
    expect(useFactoryStore.getState().graph.nodes.some((n) => n.id === 'rs_illegal')).toBe(false);

    useFactoryStore.getState().updateNode('sp1', { kind: 'rate_splitter' });
    expect(useFactoryStore.getState().graph.nodes.find((n) => n.id === 'sp1')?.kind).toBe('splitter');

    // Even if a hand-crafted graph on Vanilla contains a rate_splitter node, solver treats it as a regular equal-share splitter
    const ironOre = vanilla.items['iron_ore'];
    const legacyGraph: FactoryGraph = {
      nodes: [
        { id: 'src', kind: 'source', position: { x: 0, y: 0 }, itemId: ironOre.id, ratePerMin: 60 },
        { id: 'rs', kind: 'rate_splitter', position: { x: 150, y: 0 }, itemId: ironOre.id, outputLimits: [10, null, null] },
        { id: 'sk1', kind: 'sink', position: { x: 300, y: -40 }, itemId: ironOre.id },
        { id: 'sk2', kind: 'sink', position: { x: 300, y: 40 }, itemId: ironOre.id },
      ],
      edges: [
        { id: 'ein', source: 'src', target: 'rs', itemId: ironOre.id },
        { id: 'eo1', source: 'rs', sourceHandle: 'out-0', target: 'sk1', itemId: ironOre.id },
        { id: 'eo2', source: 'rs', sourceHandle: 'out-1', target: 'sk2', itemId: ironOre.id },
      ],
    };
    const vanillaRes = await solveFactoryGraph(legacyGraph, vanilla);
    expect(vanillaRes.edges['eo1'].flowPerMin).toBeCloseTo(30, 4);
    expect(vanillaRes.edges['eo2'].flowPerMin).toBeCloseTo(30, 4);
  });

  it('Auto-Size All Upstream scales upstream machines & unlocked sources dynamically while respecting locked resource caps', async () => {
    const ironOre = vanilla.items['iron_ore'];
    const ironIngot = vanilla.items['iron_ingot'];
    const ironPlate = vanilla.items['iron_plate'];
    const smelterRec = Object.values(vanilla.recipes).find((r) => r.name === 'Iron Ingot')!; // 30 Ore -> 30 Ingot
    const plateRec = Object.values(vanilla.recipes).find((r) => r.name === 'Iron Plate')!; // 30 Ingot -> 20 Plate

    // Chain: Source (30/min unlocked) -> Smelter (1x) -> Constructor (1x @ 250% = wants 75/min Ingot -> 50/min Plate)
    useFactoryStore.setState({
      profile: vanilla,
      profileId: 'vanilla',
      activeSubGraphPath: [],
      graph: {
        nodes: [
          { id: 'src_ore', kind: 'source', position: { x: 0, y: 0 }, itemId: ironOre.id, ratePerMin: 30 },
          { id: 'sm1', kind: 'machine', position: { x: 200, y: 0 }, recipeId: smelterRec.id, machineCount: 1, overclock: 1, somersloops: 0 },
          { id: 'ct1', kind: 'machine', position: { x: 400, y: 0 }, recipeId: plateRec.id, machineCount: 1, overclock: 2.5, somersloops: 0 },
          { id: 'sk1', kind: 'sink', position: { x: 600, y: 0 }, itemId: ironPlate.id },
        ],
        edges: [
          { id: 'e1', source: 'src_ore', target: 'sm1', itemId: ironOre.id },
          { id: 'e2', source: 'sm1', target: 'ct1', itemId: ironIngot.id },
          { id: 'e3', source: 'ct1', target: 'sk1', itemId: ironPlate.id },
        ],
      },
    });

    // Click "Auto-Size All Upstream" on Constructor (ct1) with unlocked source -> Smelter scales to 2.5x AUTO, Source supplies 75/min!
    useFactoryStore.getState().autoScaleUpstreamOfNode('ct1');
    let res = await solveFactoryGraph(useFactoryStore.getState().graph, vanilla);
    expect(res.nodes['sm1'].computedMachineCount).toBeCloseTo(2.5, 4);
    expect(res.edges['e1'].flowPerMin).toBeCloseTo(75, 4);
    expect(res.edges['e3'].flowPerMin).toBeCloseTo(50, 4);
    expect(res.nodes['ct1'].utilization).toBeCloseTo(1.0, 4);

    // Now LOCK the Iron Ore source to 45/min -> Smelter ONLY scales up to 1.5x AUTO (45/min cap), and Auto-Size All Upstream does NOT overwrite the locked source!
    useFactoryStore.getState().updateNode('src_ore', { ratePerMin: 45, locked: true, autoSupply: false });
    useFactoryStore.getState().autoScaleUpstreamOfNode('ct1');
    const srcNode = useFactoryStore.getState().graph.nodes.find((n) => n.id === 'src_ore');
    expect(srcNode?.kind === 'source' && srcNode.locked).toBe(true);
    expect(srcNode?.kind === 'source' && srcNode.autoSupply).toBe(false);

    res = await solveFactoryGraph(useFactoryStore.getState().graph, vanilla);
    expect(res.edges['e1'].flowPerMin).toBeCloseTo(45, 4);
    expect(res.nodes['sm1'].computedMachineCount).toBeCloseTo(1.5, 4);
    expect(res.nodes['ct1'].utilization).toBeCloseTo(0.6, 4); // 45 / 75 = 60%
  });
});
