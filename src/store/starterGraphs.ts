import type { FactoryEdge, FactoryGraph, FactoryNode } from '../types/graph';
import type { ModProfile } from '../types/profile';

/**
 * Builds a clean profile-agnostic starter factory (1 basic smelting/crafting chain)
 * purely by inspecting the active ModProfile's Tier 0/1 recipes.
 */
export function buildStarterGraph(profile: ModProfile): FactoryGraph {
  const recipes = Object.values(profile.recipes).filter(
    (r) => !r.isAlternate && r.inputs.length === 1 && r.outputs.length === 1 && r.tier <= 1
  );
  // Find a 2-step chain: raw -> intermediate -> product
  const producedItems = new Set(recipes.map((r) => r.outputs[0].itemId));
  const step1 =
    recipes.find((r) => !producedItems.has(r.inputs[0].itemId)) ?? recipes[0];
  if (!step1) return { nodes: [], edges: [] };

  const step2 = recipes.find(
    (r) => r.id !== step1.id && r.inputs[0].itemId === step1.outputs[0].itemId
  );

  const rawItem = step1.inputs[0].itemId;
  const midItem = step1.outputs[0].itemId;
  const rawRate = (step1.inputs[0].amount / step1.durationSec) * 60;

  const nodes: FactoryNode[] = [
    {
      id: 'starter_src',
      kind: 'source',
      position: { x: 0, y: 100 },
      itemId: rawItem,
      ratePerMin: Math.round(rawRate * 100) / 100,
    },
    {
      id: 'starter_m1',
      kind: 'machine',
      position: { x: 300, y: 100 },
      recipeId: step1.id,
      machineCount: 1,
      overclock: 1.0,
      somersloops: 0,
    },
  ];
  const edges: FactoryEdge[] = [
    {
      id: 'starter_e1',
      source: 'starter_src',
      target: 'starter_m1',
      sourceHandle: 'out-source',
      targetHandle: `in-${rawItem}`,
      itemId: rawItem,
    },
  ];

  if (step2) {
    const outItem = step2.outputs[0].itemId;
    nodes.push(
      {
        id: 'starter_m2',
        kind: 'machine',
        position: { x: 700, y: 100 },
        recipeId: step2.id,
        machineCount: 1,
        overclock: 1.0,
        somersloops: 0,
      },
      {
        id: 'starter_sink',
        kind: 'sink',
        position: { x: 1100, y: 100 },
        itemId: outItem,
      }
    );
    edges.push(
      {
        id: 'starter_e2',
        source: 'starter_m1',
        target: 'starter_m2',
        sourceHandle: `out-${midItem}`,
        targetHandle: `in-${midItem}`,
        itemId: midItem,
      },
      {
        id: 'starter_e3',
        source: 'starter_m2',
        target: 'starter_sink',
        sourceHandle: `out-${outItem}`,
        targetHandle: 'in-sink',
        itemId: outItem,
      }
    );
  } else {
    nodes.push({
      id: 'starter_sink',
      kind: 'sink',
      position: { x: 700, y: 100 },
      itemId: midItem,
    });
    edges.push({
      id: 'starter_e2',
      source: 'starter_m1',
      target: 'starter_sink',
      sourceHandle: `out-${midItem}`,
      targetHandle: 'in-sink',
      itemId: midItem,
    });
  }

  return { nodes, edges };
}

/**
 * Builds a profile-agnostic cyclic deadlock demo from the active ModProfile
 * (finds any multi-output recipe whose byproduct can loop back into an upstream recipe,
 * or creates a multi-output byproduct backup example) so users can test the Deadlock Inspector on any profile.
 */
export function buildDeadlockDemoGraph(profile: ModProfile): FactoryGraph {
  const recipes = Object.values(profile.recipes);

  // Look for a 2-recipe cycle (e.g. Alumina Solution -> Aluminum Scrap water loop, or Acid-Base -> Deacon water loop)
  for (const r1 of recipes) {
    if (r1.inputs.length < 2 || r1.outputs.length < 1) continue;
    for (const r2 of recipes) {
      if (r2.id === r1.id || r2.outputs.length < 2) continue;
      const forwardItem = r1.outputs.find((o) =>
        r2.inputs.some((i) => i.itemId === o.itemId)
      );
      if (!forwardItem) continue;
      const loopItem = r2.outputs.find(
        (o) =>
          o.itemId !== forwardItem.itemId &&
          r1.inputs.some((i) => i.itemId === o.itemId)
      );
      if (!loopItem) continue;

      const r1LoopIn = r1.inputs.find((i) => i.itemId === loopItem.itemId)!;
      const r1LoopRate = (r1LoopIn.amount / r1.durationSec) * 60;
      const r2LoopRate = (loopItem.amount / r2.durationSec) * 60;
      // Scale counts so r1 feeds r2 smoothly
      const fwdOutRate = (forwardItem.amount / r1.durationSec) * 60;
      const fwdInRate =
        (r2.inputs.find((i) => i.itemId === forwardItem.itemId)!.amount / r2.durationSec) * 60;
      const r1Count = Math.max(1, Math.round((fwdInRate / fwdOutRate) * 10) / 10);

      const nodes: FactoryNode[] = [];
      const edges: FactoryEdge[] = [];

      // Regular non-priority merger for the loopback item -> causes CYCLIC_DEADLOCK!
      const mergerId = 'demo_merger';
      nodes.push({
        id: mergerId,
        kind: 'merger',
        position: { x: 240, y: 240 },
        label: 'Loopback Merger',
        itemId: loopItem.itemId,
      });

      // Fresh source for loopback item (unthrottled so it chokes the non-priority merger!)
      const freshRate = Math.max(r1LoopRate * r1Count, r2LoopRate * 1.5);
      nodes.push({
        id: 'demo_src_loop',
        kind: 'source',
        position: { x: 20, y: 240 },
        itemId: loopItem.itemId,
        ratePerMin: Math.round(freshRate),
      });
      edges.push({
        id: 'demo_e_fresh',
        source: 'demo_src_loop',
        target: mergerId,
        itemId: loopItem.itemId,
      });
      edges.push({
        id: 'demo_e_merged',
        source: mergerId,
        target: 'demo_m1',
        targetHandle: `in-${loopItem.itemId}`,
        itemId: loopItem.itemId,
      });

      // Other inputs to r1
      let yOff = 40;
      for (const inp of r1.inputs) {
        if (inp.itemId === loopItem.itemId) continue;
        const sid = `demo_src_r1_${inp.itemId}`;
        nodes.push({
          id: sid,
          kind: 'source',
          position: { x: 20, y: yOff },
          itemId: inp.itemId,
          ratePerMin: Math.ceil((inp.amount / r1.durationSec) * 60 * r1Count),
        });
        edges.push({
          id: `demo_e_${sid}`,
          source: sid,
          target: 'demo_m1',
          targetHandle: `in-${inp.itemId}`,
          itemId: inp.itemId,
        });
        yOff += 100;
      }

      // Machines r1 and r2
      nodes.push(
        {
          id: 'demo_m1',
          kind: 'machine',
          position: { x: 460, y: 120 },
          recipeId: r1.id,
          machineCount: r1Count,
          overclock: 1,
          somersloops: 0,
        },
        {
          id: 'demo_m2',
          kind: 'machine',
          position: { x: 780, y: 120 },
          recipeId: r2.id,
          machineCount: 1,
          overclock: 1,
          somersloops: 0,
        }
      );

      // Forward edge r1 -> r2
      edges.push({
        id: 'demo_e_fwd',
        source: 'demo_m1',
        sourceHandle: `out-${forwardItem.itemId}`,
        target: 'demo_m2',
        targetHandle: `in-${forwardItem.itemId}`,
        itemId: forwardItem.itemId,
      });

      // Sink any secondary byproduct of r1 so only the cyclic loopback deadlocks
      for (const out of r1.outputs) {
        if (out.itemId === forwardItem.itemId) continue;
        const sk = `demo_sink_r1_${out.itemId}`;
        nodes.push({
          id: sk,
          kind: 'sink',
          position: { x: 760, y: 340 },
          itemId: out.itemId,
        });
        edges.push({
          id: `demo_e_${sk}`,
          source: 'demo_m1',
          sourceHandle: `out-${out.itemId}`,
          target: sk,
          itemId: out.itemId,
        });
      }

      // Other inputs to r2
      let y2 = 340;
      for (const inp of r2.inputs) {
        if (inp.itemId === forwardItem.itemId) continue;
        const sid = `demo_src_r2_${inp.itemId}`;
        nodes.push({
          id: sid,
          kind: 'source',
          position: { x: 500, y: y2 },
          itemId: inp.itemId,
          ratePerMin: Math.ceil((inp.amount / r2.durationSec) * 60),
        });
        edges.push({
          id: `demo_e_${sid}`,
          source: sid,
          target: 'demo_m2',
          targetHandle: `in-${inp.itemId}`,
          itemId: inp.itemId,
        });
        y2 += 90;
      }

      // Recycled loopback edge r2 -> merger
      edges.push({
        id: 'demo_e_recycled',
        source: 'demo_m2',
        sourceHandle: `out-${loopItem.itemId}`,
        target: mergerId,
        itemId: loopItem.itemId,
      });

      // Sink primary output of r2
      for (const out of r2.outputs) {
        if (out.itemId === loopItem.itemId) continue;
        const sk = `demo_sink_r2_${out.itemId}`;
        nodes.push({
          id: sk,
          kind: 'sink',
          position: { x: 1080, y: 120 },
          itemId: out.itemId,
        });
        edges.push({
          id: `demo_e_${sk}`,
          source: 'demo_m2',
          sourceHandle: `out-${out.itemId}`,
          target: sk,
          itemId: out.itemId,
        });
      }

      return { nodes, edges };
    }
  }

  return buildStarterGraph(profile);
}
