import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type {
  FactoryEdge,
  FactoryGraph,
  FactoryNode,
  MachineNode,
  RateSplitterNode,
  ResourceNodePurity,
  SinkNode,
  SourceNode,
} from '../../types/graph';
import type { PlannerConstraints } from '../../types/plannerConstraints';
import {
  machineSupportsPurity,
  profileSupportsRateSplitter,
  type ModProfile,
  type ModProfileId,
  type ProfileRecipe,
} from '../../types/profile';
import type { SolverOptions, SolverResult } from '../../types/solver';
import { resolveEffectiveMachine } from '../../utils/effectiveMachine';
import { solveFactoryGraph } from '../engine';

const PUBLIC_DIR = path.resolve(import.meta.dirname, '../../../public');

function loadProfile(id: ModProfileId): ModProfile {
  return JSON.parse(
    fs.readFileSync(path.join(PUBLIC_DIR, 'profiles', id, 'profile.json'), 'utf-8')
  ) as ModProfile;
}

/**
 * Deterministic Mulberry32 PRNG for 100% reproducible fuzz generation.
 */
class SeededRng {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  /** Uniform float in [0, 1). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  int(min: number, maxInclusive: number): number {
    return min + Math.floor(this.next() * (maxInclusive - min + 1));
  }

  float(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  /** Round to 2 decimal places so generated configs resemble realistic user inputs. */
  float2(min: number, max: number): number {
    return Math.round(this.float(min, max) * 100) / 100;
  }

  bool(prob = 0.5): boolean {
    return this.next() < prob;
  }

  pick<T>(arr: readonly T[]): T {
    if (arr.length === 0) throw new Error('SeededRng.pick called on empty array');
    return arr[Math.floor(this.next() * arr.length)];
  }
}

interface ProfileCatalog {
  profile: ModProfile;
  validRecipes: ProfileRecipe[];
  productionRecipes: ProfileRecipe[];
  singleInSingleOut: ProfileRecipe[];
  multiInOutRecipes: ProfileRecipe[];
  multiOutRecipes: ProfileRecipe[];
  extractorRecipes: ProfileRecipe[];
  recipesByInput: Map<string, ProfileRecipe[]>;
  recipesByOutput: Map<string, ProfileRecipe[]>;
  solidItemIds: string[];
  allItemIds: string[];
}

function buildCatalog(profile: ModProfile): ProfileCatalog {
  const validRecipes = Object.values(profile.recipes).filter((r) => {
    const m = profile.machines[r.machineId];
    return Boolean(m && r.durationSec > 0);
  });

  const productionRecipes = validRecipes.filter(
    (r) => r.inputs.length > 0 && r.outputs.length > 0
  );
  const singleInSingleOut = productionRecipes.filter(
    (r) => r.inputs.length === 1 && r.outputs.length === 1
  );
  const multiOutRecipes = productionRecipes.filter((r) => r.outputs.length >= 2);
  const multiInOutRecipes = productionRecipes.filter(
    (r) => r.inputs.length >= 2 && r.outputs.length >= 2
  );
  const extractorRecipes = validRecipes.filter(
    (r) =>
      r.inputs.length === 0 &&
      r.outputs.length > 0 &&
      profile.machines[r.machineId]?.category === 'extraction'
  );

  const recipesByInput = new Map<string, ProfileRecipe[]>();
  const recipesByOutput = new Map<string, ProfileRecipe[]>();
  for (const r of productionRecipes) {
    for (const inp of r.inputs) {
      const list = recipesByInput.get(inp.itemId) ?? [];
      list.push(r);
      recipesByInput.set(inp.itemId, list);
    }
    for (const out of r.outputs) {
      const list = recipesByOutput.get(out.itemId) ?? [];
      list.push(r);
      recipesByOutput.set(out.itemId, list);
    }
  }

  const allItemIds = Object.keys(profile.items);
  const solidItemIds = Object.values(profile.items)
    .filter((i) => i.form === 'solid')
    .map((i) => i.id);

  return {
    profile,
    validRecipes,
    productionRecipes,
    singleInSingleOut,
    multiInOutRecipes,
    multiOutRecipes,
    extractorRecipes,
    recipesByInput,
    recipesByOutput,
    solidItemIds,
    allItemIds,
  };
}

const PURITIES: readonly ResourceNodePurity[] = ['impure', 'normal', 'pure'];

const ALL_CONSTRAINT_COMBOS: readonly PlannerConstraints[] = [
  { noUnderclocking: false, noOverclocking: false, noSomersloops: false },
  { noUnderclocking: true, noOverclocking: false, noSomersloops: false },
  { noUnderclocking: false, noOverclocking: true, noSomersloops: false },
  { noUnderclocking: false, noOverclocking: false, noSomersloops: true },
  { noUnderclocking: true, noOverclocking: true, noSomersloops: false },
  { noUnderclocking: true, noOverclocking: false, noSomersloops: true },
  { noUnderclocking: false, noOverclocking: true, noSomersloops: true },
  { noUnderclocking: true, noOverclocking: true, noSomersloops: true },
];

function randomConstraints(rng: SeededRng): PlannerConstraints | undefined {
  if (rng.bool(0.5)) return undefined;
  return rng.pick(ALL_CONSTRAINT_COMBOS);
}

function makeMachineNode(
  id: string,
  recipe: ProfileRecipe,
  profile: ModProfile,
  rng: SeededRng,
  opts: {
    allowAutoScale?: boolean;
    minCount?: number;
    maxCount?: number;
    x?: number;
    y?: number;
  } = {}
): MachineNode {
  const machine = profile.machines[recipe.machineId];
  const maxSloops = machine?.somersloopSlots ?? 0;
  const somersloops = maxSloops > 0 && rng.bool(0.45) ? rng.int(0, maxSloops) : 0;
  const purity = machineSupportsPurity(machine) ? rng.pick(PURITIES) : undefined;
  return {
    id,
    kind: 'machine',
    position: { x: opts.x ?? 0, y: opts.y ?? 0 },
    recipeId: recipe.id,
    machineCount: rng.float2(opts.minCount ?? 0.5, opts.maxCount ?? 5),
    overclock: rng.float2(0.25, 2.5),
    somersloops,
    ...(purity ? { purity } : {}),
    ...(opts.allowAutoScale && rng.bool(0.2) ? { autoScale: true } : {}),
  };
}

/**
 * Computes exact analytical water-filling fair share for a splitter with total
 * supply `inFlow` feeding `caps.length` branches with upper demand caps `caps`.
 */
function computeWaterFill(inFlow: number, caps: number[]): number[] {
  const k = caps.length;
  const alloc = new Array<number>(k).fill(0);
  const fixed = new Array<boolean>(k).fill(false);
  let remaining = inFlow;
  let unfixedCount = k;

  while (unfixedCount > 0) {
    const share = remaining / unfixedCount;
    let newlyFixed = false;
    for (let i = 0; i < k; i++) {
      if (!fixed[i] && caps[i] <= share + 1e-9) {
        alloc[i] = caps[i];
        remaining -= caps[i];
        fixed[i] = true;
        unfixedCount--;
        newlyFixed = true;
      }
    }
    if (!newlyFixed) {
      for (let i = 0; i < k; i++) {
        if (!fixed[i]) alloc[i] = Math.max(0, share);
      }
      break;
    }
  }
  return alloc;
}

function isMachineAutoScaledLocal(
  node: MachineNode,
  recipe: ProfileRecipe | undefined,
  outEdges: FactoryEdge[]
): boolean {
  if (!node.autoScale || !recipe) return false;
  if (recipe.inputs.length > 0) return true;
  const outputItemIds = new Set(recipe.outputs.map((o) => o.itemId));
  return outEdges.some((e) => outputItemIds.has(e.itemId));
}

function assertFiniteNonNeg(val: number, label: string, tol = 1e-4): void {
  expect(Number.isFinite(val), `${label}: expected finite, got ${val}`).toBe(true);
  expect(val, `${label}: expected >= -${tol}, got ${val}`).toBeGreaterThanOrEqual(-tol);
}

/**
 * Universal invariant checker executed on EVERY fuzz-generated factory graph.
 */
function assertSolverInvariants(
  graph: FactoryGraph,
  profile: ModProfile,
  res: SolverResult,
  options: SolverOptions,
  ctxLabel: string
): void {
  expect(res.status, `${ctxLabel}: solver status should not be error`).not.toBe('error');
  assertFiniteNonNeg(res.solveTimeMs, `${ctxLabel}.solveTimeMs`);
  assertFiniteNonNeg(res.sinkPointsPerMin, `${ctxLabel}.sinkPointsPerMin`);

  // 1. Power invariants (finite, non-negative where applicable, min <= avg <= max)
  assertFiniteNonNeg(res.power.consumedMinMW, `${ctxLabel}.power.consumedMinMW`);
  assertFiniteNonNeg(res.power.consumedAvgMW, `${ctxLabel}.power.consumedAvgMW`);
  assertFiniteNonNeg(res.power.consumedMaxMW, `${ctxLabel}.power.consumedMaxMW`);
  assertFiniteNonNeg(res.power.generatedMW, `${ctxLabel}.power.generatedMW`);
  assertFiniteNonNeg(res.power.powerBoostPercent, `${ctxLabel}.power.powerBoostPercent`);
  assertFiniteNonNeg(res.power.boostedGeneratedMW, `${ctxLabel}.power.boostedGeneratedMW`);
  assertFiniteNonNeg(res.power.boilerGeneratedMW, `${ctxLabel}.power.boilerGeneratedMW`);
  assertFiniteNonNeg(res.power.totalSomersloops, `${ctxLabel}.power.totalSomersloops`);
  assertFiniteNonNeg(res.power.totalPowerShards, `${ctxLabel}.power.totalPowerShards`);
  expect(Number.isFinite(res.power.netAvgMW), `${ctxLabel}.power.netAvgMW finite`).toBe(true);
  expect(
    Math.abs(res.power.netAvgMW - (res.power.boostedGeneratedMW - res.power.consumedAvgMW)),
    `${ctxLabel}.power.netAvgMW consistency`
  ).toBeLessThanOrEqual(1e-2);
  expect(
    res.power.consumedMinMW,
    `${ctxLabel}.power.consumedMin <= avg`
  ).toBeLessThanOrEqual(res.power.consumedAvgMW + 1e-2);
  expect(
    res.power.consumedAvgMW,
    `${ctxLabel}.power.consumedAvg <= max`
  ).toBeLessThanOrEqual(res.power.consumedMaxMW + 1e-2);

  if (options.constraints?.noSomersloops) {
    expect(
      res.power.totalSomersloops,
      `${ctxLabel}: noSomersloops constraint violated`
    ).toBe(0);
  }
  if (options.constraints?.noOverclocking) {
    expect(
      res.power.totalPowerShards,
      `${ctxLabel}: noOverclocking constraint should yield 0 shards`
    ).toBe(0);
  }

  // Index edges by source/target
  const inEdgesByNode = new Map<string, FactoryEdge[]>();
  const outEdgesByNode = new Map<string, FactoryEdge[]>();
  for (const n of graph.nodes) {
    inEdgesByNode.set(n.id, []);
    outEdgesByNode.set(n.id, []);
  }
  for (const e of graph.edges) {
    inEdgesByNode.get(e.target)?.push(e);
    outEdgesByNode.get(e.source)?.push(e);
  }

  // 1b. Edge checks (finite, non-negative, valve cap)
  for (const edge of graph.edges) {
    const se = res.edges[edge.id];
    expect(se, `${ctxLabel}: missing solved edge ${edge.id}`).toBeDefined();
    assertFiniteNonNeg(se.flowPerMin, `${ctxLabel}.edge[${edge.id}].flowPerMin`);
    assertFiniteNonNeg(se.nominalPerMin, `${ctxLabel}.edge[${edge.id}].nominalPerMin`);
    assertFiniteNonNeg(se.utilization, `${ctxLabel}.edge[${edge.id}].utilization`);
    assertFiniteNonNeg(se.capacityPerMin, `${ctxLabel}.edge[${edge.id}].capacityPerMin`);
    assertFiniteNonNeg(se.requiredLines, `${ctxLabel}.edge[${edge.id}].requiredLines`);
    assertFiniteNonNeg(se.flowRational.value, `${ctxLabel}.edge[${edge.id}].flowRational.value`);

    if (edge.rateLimitPerMin !== undefined && Number.isFinite(edge.rateLimitPerMin)) {
      expect(
        se.flowPerMin,
        `${ctxLabel}.edge[${edge.id}] exceeded valve rateLimitPerMin`
      ).toBeLessThanOrEqual(Math.max(0, edge.rateLimitPerMin) + 1e-2);
    }
  }

  const allowRateSplitter = profileSupportsRateSplitter(profile);

  // Per-node invariant checks
  for (const node of graph.nodes) {
    if (node.kind === 'note' || node.kind === 'subgraph') continue;
    const sn = res.nodes[node.id];
    expect(sn, `${ctxLabel}: missing solved node ${node.id}`).toBeDefined();

    // 1c. Node numerical hygiene
    assertFiniteNonNeg(sn.utilization, `${ctxLabel}.node[${node.id}].utilization`);
    assertFiniteNonNeg(sn.effectiveSpeed, `${ctxLabel}.node[${node.id}].effectiveSpeed`);
    assertFiniteNonNeg(sn.somersloopOutputMultiplier, `${ctxLabel}.node[${node.id}].sloopOut`);
    assertFiniteNonNeg(sn.somersloopPowerMultiplier, `${ctxLabel}.node[${node.id}].sloopPow`);
    assertFiniteNonNeg(sn.powerConsumedMW.min, `${ctxLabel}.node[${node.id}].pwrMin`);
    assertFiniteNonNeg(sn.powerConsumedMW.avg, `${ctxLabel}.node[${node.id}].pwrAvg`);
    assertFiniteNonNeg(sn.powerConsumedMW.max, `${ctxLabel}.node[${node.id}].pwrMax`);
    assertFiniteNonNeg(sn.powerGeneratedMW, `${ctxLabel}.node[${node.id}].pwrGen`);
    expect(sn.powerConsumedMW.min).toBeLessThanOrEqual(sn.powerConsumedMW.avg + 1e-2);
    expect(sn.powerConsumedMW.avg).toBeLessThanOrEqual(sn.powerConsumedMW.max + 1e-2);
    if (sn.computedMachineCount !== undefined) {
      assertFiniteNonNeg(sn.computedMachineCount, `${ctxLabel}.node[${node.id}].computedMachineCount`);
    }
    for (const [itemId, rate] of Object.entries(sn.inputRates)) {
      assertFiniteNonNeg(rate, `${ctxLabel}.node[${node.id}].inputRates[${itemId}]`);
    }
    for (const [itemId, rate] of Object.entries(sn.outputRates)) {
      assertFiniteNonNeg(rate, `${ctxLabel}.node[${node.id}].outputRates[${itemId}]`);
    }

    const inEdges = inEdgesByNode.get(node.id) ?? [];
    const outEdges = outEdgesByNode.get(node.id) ?? [];
    const inEdgeSum = inEdges.reduce((acc, e) => acc + (res.edges[e.id]?.flowPerMin ?? 0), 0);
    const outEdgeSum = outEdges.reduce((acc, e) => acc + (res.edges[e.id]?.flowPerMin ?? 0), 0);

    // 2. Flow conservation on logistics nodes
    if (
      node.kind === 'splitter' ||
      node.kind === 'priority_splitter' ||
      node.kind === 'rate_splitter' ||
      node.kind === 'merger' ||
      node.kind === 'priority_merger'
    ) {
      const nodeInRateSum = Object.values(sn.inputRates).reduce((a, b) => a + b, 0);
      const nodeOutRateSum = Object.values(sn.outputRates).reduce((a, b) => a + b, 0);
      const tol = Math.max(1e-2, 1e-5 * Math.max(inEdgeSum, outEdgeSum));

      expect(
        Math.abs(inEdgeSum - outEdgeSum),
        `${ctxLabel}.logistics[${node.id}](${node.kind}): sum(in)=${inEdgeSum} != sum(out)=${outEdgeSum}`
      ).toBeLessThanOrEqual(tol);
      expect(
        Math.abs(inEdgeSum - nodeInRateSum),
        `${ctxLabel}.logistics[${node.id}]: inEdgeSum != node.inputRates`
      ).toBeLessThanOrEqual(tol);
      expect(
        Math.abs(outEdgeSum - nodeOutRateSum),
        `${ctxLabel}.logistics[${node.id}]: outEdgeSum != node.outputRates`
      ).toBeLessThanOrEqual(tol);

      // Per-item conservation
      const itemIds = new Set<string>([
        ...inEdges.map((e) => e.itemId),
        ...outEdges.map((e) => e.itemId),
      ]);
      for (const itemId of itemIds) {
        const iSum = inEdges
          .filter((e) => e.itemId === itemId)
          .reduce((acc, e) => acc + (res.edges[e.id]?.flowPerMin ?? 0), 0);
        const oSum = outEdges
          .filter((e) => e.itemId === itemId)
          .reduce((acc, e) => acc + (res.edges[e.id]?.flowPerMin ?? 0), 0);
        expect(
          Math.abs(iSum - oSum),
          `${ctxLabel}.logistics[${node.id}] item ${itemId}: in=${iSum} != out=${oSum}`
        ).toBeLessThanOrEqual(tol);
      }

      // 5. Rate splitter per-port cap (when profile supports rate splitters)
      if (node.kind === 'rate_splitter' && allowRateSplitter) {
        for (const e of outEdges) {
          const portIdx =
            e.sourceHandle === 'out-0'
              ? 0
              : e.sourceHandle === 'out-1'
                ? 1
                : e.sourceHandle === 'out-2'
                  ? 2
                  : Math.min(2, Math.max(0, outEdges.indexOf(e)));
          const lim = node.outputLimits?.[portIdx];
          if (lim !== null && lim !== undefined && Number.isFinite(lim)) {
            const flow = res.edges[e.id]?.flowPerMin ?? 0;
            expect(
              flow,
              `${ctxLabel}.rate_splitter[${node.id}] out-${portIdx} flow=${flow} > limit=${lim}`
            ).toBeLessThanOrEqual(Math.max(0, lim) + 1e-2);
          }
        }
      }

      // 6 (general). Standard splitter feeding only unconstrained, non-overflow, non-valved sinks
      const isEqualShareSplitter =
        node.kind === 'splitter' || (!allowRateSplitter && node.kind === 'rate_splitter');
      if (isEqualShareSplitter && outEdges.length >= 2 && inEdgeSum > 1e-3) {
        const allUnconstrainedSinks = outEdges.every((e) => {
          if (e.rateLimitPerMin !== undefined) return false;
          const tgt = graph.nodes.find((n) => n.id === e.target);
          return (
            tgt?.kind === 'sink' &&
            !tgt.isOverflowSink &&
            tgt.rateCapPerMin === undefined &&
            (!tgt.itemId || tgt.itemId === e.itemId)
          );
        });
        if (allUnconstrainedSinks) {
          const expected = inEdgeSum / outEdges.length;
          for (const e of outEdges) {
            const flow = res.edges[e.id]?.flowPerMin ?? 0;
            expect(
              flow,
              `${ctxLabel}.splitter[${node.id}] unconstrained sink branch ${e.id} flow=${flow} > fairShare=${expected}`
            ).toBeLessThanOrEqual(expected + 1e-2);
          }
        }
      }
    }

    // 3. Machine capacity & stoichiometry
    if (node.kind === 'machine') {
      const eff = resolveEffectiveMachine(node, profile, options.constraints);
      if (!eff) continue;

      if (options.constraints?.noSomersloops) {
        expect(sn.somersloopOutputMultiplier).toBeCloseTo(1, 6);
        expect(sn.somersloopPowerMultiplier).toBeCloseTo(1, 6);
      }

      const isAuto = isMachineAutoScaledLocal(node, eff.recipe, outEdges);
      const nominalCount = Math.max(0, node.machineCount || 1);

      // Aggregate per-machine nominal rates by itemId (handles recipes with duplicate item entries cleanly)
      const perMachIn = new Map<string, number>();
      for (const inp of eff.recipe.inputs) {
        const r = (inp.amount / eff.recipe.durationSec) * 60 * eff.clock;
        perMachIn.set(inp.itemId, (perMachIn.get(inp.itemId) ?? 0) + r);
      }
      const perMachOut = new Map<string, number>();
      for (const out of eff.recipe.outputs) {
        const r = (out.amount / eff.recipe.durationSec) * 60 * eff.clock * eff.outputMult;
        perMachOut.set(out.itemId, (perMachOut.get(out.itemId) ?? 0) + r);
      }

      if (!isAuto) {
        expect(
          sn.utilization,
          `${ctxLabel}.machine[${node.id}](${eff.recipe.id}) util=${sn.utilization} > 1`
        ).toBeLessThanOrEqual(1 + 1e-3);

        for (const [itemId, rate] of Object.entries(sn.inputRates)) {
          const cap = (perMachIn.get(itemId) ?? 0) * nominalCount;
          expect(
            rate,
            `${ctxLabel}.machine[${node.id}] input ${itemId} rate=${rate} > nominal=${cap}`
          ).toBeLessThanOrEqual(cap + 1e-2);
        }
        for (const [itemId, rate] of Object.entries(sn.outputRates)) {
          const cap = (perMachOut.get(itemId) ?? 0) * nominalCount;
          expect(
            rate,
            `${ctxLabel}.machine[${node.id}] output ${itemId} rate=${rate} > nominal=${cap}`
          ).toBeLessThanOrEqual(cap + 1e-2);
        }
      }

      if (sn.utilization > 1e-4) {
        const expectedScale = isAuto ? (sn.computedMachineCount ?? 0) : sn.utilization * nominalCount;
        const ratioTarget = isAuto ? (sn.computedMachineCount ?? 0) : sn.utilization;
        const ratioTol = isAuto ? Math.max(2e-2, 1e-3 * ratioTarget) : 2e-2;

        for (const [itemId, perRate] of perMachIn.entries()) {
          if (perRate <= 1e-9) continue;
          const actual = sn.inputRates[itemId] ?? 0;
          const denom = isAuto ? perRate : perRate * nominalCount;
          const actualRatio = actual / denom;
          expect(
            Math.abs(actualRatio - ratioTarget),
            `${ctxLabel}.machine[${node.id}](${eff.recipe.id}) input ${itemId} stoichiometry: actual=${actual}, expected=${perRate * expectedScale}, ratio=${actualRatio} vs ${ratioTarget}`
          ).toBeLessThanOrEqual(ratioTol);
        }

        for (const [itemId, perRate] of perMachOut.entries()) {
          if (perRate <= 1e-9) continue;
          const actual = sn.outputRates[itemId] ?? 0;
          const denom = isAuto ? perRate : perRate * nominalCount;
          const actualRatio = actual / denom;
          expect(
            Math.abs(actualRatio - ratioTarget),
            `${ctxLabel}.machine[${node.id}](${eff.recipe.id}) output ${itemId} stoichiometry: actual=${actual}, expected=${perRate * expectedScale}, ratio=${actualRatio} vs ${ratioTarget}`
          ).toBeLessThanOrEqual(ratioTol);
        }
      }
    }

    // 4. Source cap
    if (node.kind === 'source') {
      const isUnlimitedAuto = Boolean(node.autoSupply && !node.locked);
      if (!isUnlimitedAuto) {
        const cap = Math.max(0, node.ratePerMin || 0);
        expect(
          outEdgeSum,
          `${ctxLabel}.source[${node.id}] out=${outEdgeSum} > ratePerMin=${cap}`
        ).toBeLessThanOrEqual(cap + 1e-2);
      }
    }

    // Sink cap
    if (node.kind === 'sink' && node.rateCapPerMin !== undefined) {
      const cap = Math.max(0, node.rateCapPerMin);
      expect(
        inEdgeSum,
        `${ctxLabel}.sink[${node.id}] in=${inEdgeSum} > rateCapPerMin=${cap}`
      ).toBeLessThanOrEqual(cap + 1e-2);
    }
  }
}

/**
 * Generator 1: Random multi-stage chains & diamonds with mixed sources, extractors,
 * splitters/mergers, random machineCount/overclock/somersloops/purity/autoScale, and valves.
 */
function generateChainOrDiamondGraph(
  catalog: ProfileCatalog,
  rng: SeededRng
): { graph: FactoryGraph; options: SolverOptions } {
  const { profile } = catalog;
  const nodes: FactoryNode[] = [];
  const edges: FactoryEdge[] = [];
  let seq = 0;
  const nid = (p: string) => `${p}_${seq++}`;

  // Pick a 2-to-3 stage chain of compatible recipes
  const chainRecipes: ProfileRecipe[] = [];
  const firstPool =
    catalog.singleInSingleOut.length > 0 ? catalog.singleInSingleOut : catalog.productionRecipes;
  const r0 = rng.pick(firstPool);
  chainRecipes.push(r0);

  const stages = rng.int(2, 3);
  for (let s = 1; s < stages; s++) {
    const prev = chainRecipes[chainRecipes.length - 1];
    const candidates: Array<{ itemId: string; recipe: ProfileRecipe }> = [];
    for (const out of prev.outputs) {
      for (const nextRec of catalog.recipesByInput.get(out.itemId) ?? []) {
        if (!chainRecipes.some((cr) => cr.id === nextRec.id)) {
          candidates.push({ itemId: out.itemId, recipe: nextRec });
        }
      }
    }
    if (candidates.length === 0) break;
    chainRecipes.push(rng.pick(candidates).recipe);
  }

  // Helper to wire a supply for an input itemId into targetNodeId
  const wireSupply = (targetNodeId: string, itemId: string, stageIdx: number) => {
    // Optionally use a real extractor machine for raw items when available
    const matchingExtractors = catalog.extractorRecipes.filter((er) =>
      er.outputs.some((o) => o.itemId === itemId)
    );
    if (matchingExtractors.length > 0 && rng.bool(0.45)) {
      const extRec = rng.pick(matchingExtractors);
      const extNode = makeMachineNode(nid('ext'), extRec, profile, rng, {
        minCount: 0.5,
        maxCount: 3,
        x: stageIdx * 200 - 150,
      });
      nodes.push(extNode);
      edges.push({
        id: nid('e'),
        source: extNode.id,
        target: targetNodeId,
        itemId,
      });
      return;
    }

    const useAutoSupply = rng.bool(0.3);
    const locked = useAutoSupply ? rng.bool(0.3) : rng.bool(0.3);
    const srcNode: SourceNode = {
      id: nid('src'),
      kind: 'source',
      position: { x: stageIdx * 200 - 150, y: seq * 50 },
      itemId,
      ratePerMin: rng.float2(10, 480),
      ...(useAutoSupply ? { autoSupply: true } : {}),
      ...(locked ? { locked: true } : {}),
    };
    nodes.push(srcNode);
    edges.push({
      id: nid('e'),
      source: srcNode.id,
      target: targetNodeId,
      itemId,
      ...(rng.bool(0.15) ? { rateLimitPerMin: rng.float2(10, 300) } : {}),
    });
  };

  // Build stage 0 machine (guaranteed fixed so component always has an anchor if sources are autoSupply)
  const m0 = makeMachineNode(nid('m0'), chainRecipes[0], profile, rng, {
    allowAutoScale: false,
    x: 200,
  });
  nodes.push(m0);

  for (const inp of chainRecipes[0].inputs) {
    wireSupply(m0.id, inp.itemId, 0);
  }

  let prevProducerId = m0.id;
  let prevRecipe = chainRecipes[0];

  for (let s = 1; s < chainRecipes.length; s++) {
    const nextRec = chainRecipes[s];
    const sharedOutput = prevRecipe.outputs.find((o) =>
      nextRec.inputs.some((i) => i.itemId === o.itemId)
    )!;
    const sharedItem = sharedOutput.itemId;

    // Sink any non-shared byproducts of prevRecipe so it isn't trivially blocked (deduplicated by itemId)
    const sunkByproducts = new Set<string>([sharedItem]);
    for (const out of prevRecipe.outputs) {
      if (sunkByproducts.has(out.itemId)) continue;
      sunkByproducts.add(out.itemId);
      const bpSink: SinkNode = {
        id: nid('bp_sink'),
        kind: 'sink',
        position: { x: s * 250, y: 200 },
        itemId: out.itemId,
        sinkMode: rng.bool(0.4) ? 'awesome' : 'storage',
      };
      nodes.push(bpSink);
      edges.push({ id: nid('e'), source: prevProducerId, target: bpSink.id, itemId: out.itemId });
    }

    const buildDiamond = s === 1 && rng.bool(0.55);
    if (buildDiamond) {
      // Splitter -> 2 parallel machines running nextRec -> Merger
      const splId = nid('spl');
      const mrgId = nid('mrg');
      const branchA = makeMachineNode(nid(`m${s}a`), nextRec, profile, rng, {
        allowAutoScale: false,
        x: s * 250 + 100,
        y: -80,
      });
      const branchB = makeMachineNode(nid(`m${s}b`), nextRec, profile, rng, {
        allowAutoScale: false,
        x: s * 250 + 100,
        y: 80,
      });
      // Pick the output item needed by stage s+1 (if any), else outputs[0]
      const nextStageRec = s + 1 < chainRecipes.length ? chainRecipes[s + 1] : undefined;
      const primaryOutObj =
        (nextStageRec
          ? nextRec.outputs.find((o) => nextStageRec.inputs.some((i) => i.itemId === o.itemId))
          : undefined) ?? nextRec.outputs[0];
      const primaryOutItem = primaryOutObj.itemId;
      nodes.push(
        { id: splId, kind: 'splitter', position: { x: s * 250, y: 0 }, itemId: sharedItem },
        branchA,
        branchB,
        { id: mrgId, kind: 'merger', position: { x: s * 250 + 220, y: 0 }, itemId: primaryOutItem }
      );
      edges.push(
        { id: nid('e'), source: prevProducerId, target: splId, itemId: sharedItem },
        { id: nid('e'), source: splId, sourceHandle: 'out-0', target: branchA.id, itemId: sharedItem },
        { id: nid('e'), source: splId, sourceHandle: 'out-1', target: branchB.id, itemId: sharedItem },
        { id: nid('e'), source: branchA.id, target: mrgId, targetHandle: 'in-0', itemId: primaryOutItem },
        { id: nid('e'), source: branchB.id, target: mrgId, targetHandle: 'in-1', itemId: primaryOutItem }
      );

      // Wire extra inputs & extra byproducts of branchA and branchB
      for (const branch of [branchA, branchB]) {
        const wiredIn = new Set<string>([sharedItem]);
        for (const inp of nextRec.inputs) {
          if (wiredIn.has(inp.itemId)) continue;
          wiredIn.add(inp.itemId);
          wireSupply(branch.id, inp.itemId, s);
        }
        const wiredOut = new Set<string>([primaryOutItem]);
        for (const out of nextRec.outputs) {
          if (wiredOut.has(out.itemId)) continue;
          wiredOut.add(out.itemId);
          const sk: SinkNode = {
            id: nid('sk'),
            kind: 'sink',
            position: { x: s * 250 + 220, y: 180 },
            itemId: out.itemId,
          };
          nodes.push(sk);
          edges.push({ id: nid('e'), source: branch.id, target: sk.id, itemId: out.itemId });
        }
      }

      prevProducerId = mrgId;
      prevRecipe = {
        ...nextRec,
        outputs: [primaryOutObj],
      };
    } else {
      const mNext = makeMachineNode(nid(`m${s}`), nextRec, profile, rng, {
        allowAutoScale: s < chainRecipes.length - 1,
        x: s * 250 + 100,
      });
      nodes.push(mNext);
      edges.push({
        id: nid('e'),
        source: prevProducerId,
        target: mNext.id,
        itemId: sharedItem,
        ...(rng.bool(0.15) ? { rateLimitPerMin: rng.float2(10, 400) } : {}),
      });
      const wiredIn = new Set<string>([sharedItem]);
      for (const inp of nextRec.inputs) {
        if (wiredIn.has(inp.itemId)) continue;
        wiredIn.add(inp.itemId);
        wireSupply(mNext.id, inp.itemId, s);
      }
      prevProducerId = mNext.id;
      prevRecipe = nextRec;
    }
  }

  // Wire terminal outputs to sinks (or leave last machine as terminal producer 20% of the time if it's a machine)
  const prevNode = nodes.find((n) => n.id === prevProducerId);
  const leaveTerminal = prevNode?.kind === 'machine' && rng.bool(0.2);
  if (!leaveTerminal) {
    for (const out of prevRecipe.outputs) {
      const sk: SinkNode = {
        id: nid('sink'),
        kind: 'sink',
        position: { x: 900, y: seq * 40 },
        itemId: out.itemId,
        sinkMode: rng.bool(0.5) ? 'awesome' : 'storage',
        ...(rng.bool(0.25) ? { rateCapPerMin: rng.float2(5, 300) } : {}),
      };
      nodes.push(sk);
      edges.push({ id: nid('e'), source: prevProducerId, target: sk.id, itemId: out.itemId });
    }
  }

  const constraints = randomConstraints(rng);
  return {
    graph: { nodes, edges },
    options: constraints ? { constraints } : {},
  };
}

/**
 * Generator 2: Starved splitter fairness topologies with analytically known
 * downstream branch demand caps, so exact water-filling fair-share can be asserted!
 */
interface StarvedSplitterCase {
  graph: FactoryGraph;
  options: SolverOptions;
  splitterId: string;
  supplyCap: number;
  branchEdgeIds: string[];
  branchCaps: number[];
}

function generateStarvedSplitterCase(
  catalog: ProfileCatalog,
  rng: SeededRng,
  variant: 'sinks_only' | 'capped_sinks' | 'machines' | 'mixed'
): StarvedSplitterCase {
  const { profile } = catalog;
  const k = rng.int(2, 3);
  const constraints = randomConstraints(rng);
  const options: SolverOptions = constraints ? { constraints } : {};

  // Pick a recipe with a single input so a machine branch has a clean, exact demand cap
  const singleInRecipes = catalog.productionRecipes.filter((r) => r.inputs.length === 1);
  const chosenRec = rng.pick(singleInRecipes);
  const itemId = chosenRec.inputs[0].itemId;

  const nodes: FactoryNode[] = [];
  const edges: FactoryEdge[] = [];
  const branchEdgeIds: string[] = [];
  const branchCaps: number[] = [];

  const splitterId = 'spl_fair';
  nodes.push({ id: splitterId, kind: 'splitter', position: { x: 200, y: 0 }, itemId });

  for (let i = 0; i < k; i++) {
    const edgeId = `e_b${i}`;
    branchEdgeIds.push(edgeId);

    const kindForBranch =
      variant === 'sinks_only'
        ? 'unconstrained_sink'
        : variant === 'capped_sinks'
          ? i === k - 1 && rng.bool(0.5)
            ? 'unconstrained_sink'
            : 'capped_sink'
          : variant === 'machines'
            ? 'machine'
            : rng.pick(['unconstrained_sink', 'capped_sink', 'machine'] as const);

    if (kindForBranch === 'unconstrained_sink') {
      const skId = `sk_${i}`;
      nodes.push({
        id: skId,
        kind: 'sink',
        position: { x: 450, y: i * 100 },
        itemId,
        sinkMode: 'storage',
      });
      edges.push({ id: edgeId, source: splitterId, sourceHandle: `out-${i}`, target: skId, itemId });
      branchCaps.push(Number.POSITIVE_INFINITY);
    } else if (kindForBranch === 'capped_sink') {
      const cap = rng.float2(10, 140);
      const skId = `sk_${i}`;
      nodes.push({
        id: skId,
        kind: 'sink',
        position: { x: 450, y: i * 100 },
        itemId,
        sinkMode: 'storage',
        rateCapPerMin: cap,
      });
      edges.push({ id: edgeId, source: splitterId, sourceHandle: `out-${i}`, target: skId, itemId });
      branchCaps.push(cap);
    } else {
      const mNode = makeMachineNode(`m_${i}`, chosenRec, profile, rng, {
        allowAutoScale: false,
        minCount: 0.5,
        maxCount: 4,
        x: 450,
        y: i * 120,
      });
      nodes.push(mNode);
      edges.push({ id: edgeId, source: splitterId, sourceHandle: `out-${i}`, target: mNode.id, itemId });

      // Wire all outputs of mNode to unconstrained sinks so output never blocks it
      for (let oi = 0; oi < chosenRec.outputs.length; oi++) {
        const out = chosenRec.outputs[oi];
        const oskId = `osk_${i}_${oi}`;
        nodes.push({
          id: oskId,
          kind: 'sink',
          position: { x: 700, y: i * 120 + oi * 40 },
          itemId: out.itemId,
          sinkMode: 'storage',
        });
        edges.push({ id: `eo_${i}_${oi}`, source: mNode.id, target: oskId, itemId: out.itemId });
      }

      const eff = resolveEffectiveMachine(mNode, profile, constraints)!;
      const cap =
        (chosenRec.inputs[0].amount / chosenRec.durationSec) *
        60 *
        Math.max(0, mNode.machineCount || 1) *
        eff.clock;
      branchCaps.push(cap);
    }
  }

  // Pick a supply strictly below total finite demand so the splitter is guaranteed starved
  const finiteSum = branchCaps.reduce((acc, c) => acc + (Number.isFinite(c) ? c : 0), 0);
  const hasInf = branchCaps.some((c) => !Number.isFinite(c));
  const maxSupply = hasInf ? Math.max(40, finiteSum + rng.float2(20, 150)) : finiteSum * rng.float(0.25, 0.85);
  const supplyCap = Math.max(5, Math.round(maxSupply * 100) / 100);

  nodes.unshift({
    id: 'src_fair',
    kind: 'source',
    position: { x: 0, y: 0 },
    itemId,
    ratePerMin: supplyCap,
  });
  edges.unshift({ id: 'e_in', source: 'src_fair', target: splitterId, itemId });

  return {
    graph: { nodes, edges },
    options,
    splitterId,
    supplyCap,
    branchEdgeIds,
    branchCaps,
  };
}

/**
 * Generator 3: Priority splitters, priority mergers, and rate splitters.
 */
function generateSpecialLogisticsGraph(
  catalog: ProfileCatalog,
  rng: SeededRng,
  mode: 'priority_splitter' | 'priority_merger' | 'rate_splitter'
): { graph: FactoryGraph; options: SolverOptions; meta: Record<string, unknown> } {
  const { profile } = catalog;
  const itemId = rng.pick(catalog.solidItemIds);
  const nodes: FactoryNode[] = [];
  const edges: FactoryEdge[] = [];

  if (mode === 'priority_splitter') {
    const supply = rng.float2(20, 240);
    const priCap = rng.float2(10, 180);
    nodes.push(
      { id: 'src', kind: 'source', position: { x: 0, y: 0 }, itemId, ratePerMin: supply },
      { id: 'ps', kind: 'priority_splitter', position: { x: 180, y: 0 }, itemId },
      { id: 'sk_pri', kind: 'sink', position: { x: 380, y: -60 }, itemId, rateCapPerMin: priCap },
      { id: 'sk_ovf', kind: 'sink', position: { x: 380, y: 60 }, itemId, sinkMode: 'storage' }
    );
    edges.push(
      { id: 'e_in', source: 'src', target: 'ps', itemId },
      { id: 'e_pri', source: 'ps', sourceHandle: 'out-priority', priority: 'primary', target: 'sk_pri', itemId },
      { id: 'e_ovf', source: 'ps', sourceHandle: 'out-overflow', priority: 'secondary', target: 'sk_ovf', itemId }
    );
    return { graph: { nodes, edges }, options: {}, meta: { supply, priCap } };
  }

  if (mode === 'priority_merger') {
    const priSupply = rng.float2(20, 160);
    const secSupply = rng.float2(20, 160);
    const sinkCap = rng.float2(15, priSupply + secSupply - 5);
    nodes.push(
      { id: 's_pri', kind: 'source', position: { x: 0, y: -60 }, itemId, ratePerMin: priSupply },
      { id: 's_sec', kind: 'source', position: { x: 0, y: 60 }, itemId, ratePerMin: secSupply },
      { id: 'pm', kind: 'priority_merger', position: { x: 180, y: 0 }, itemId },
      { id: 'sk', kind: 'sink', position: { x: 380, y: 0 }, itemId, rateCapPerMin: sinkCap }
    );
    edges.push(
      { id: 'e_pri', source: 's_pri', target: 'pm', targetHandle: 'in-priority', priority: 'primary', itemId },
      { id: 'e_sec', source: 's_sec', target: 'pm', targetHandle: 'in-secondary', priority: 'secondary', itemId },
      { id: 'e_out', source: 'pm', target: 'sk', itemId }
    );
    return { graph: { nodes, edges }, options: {}, meta: { priSupply, secSupply, sinkCap } };
  }

  // rate_splitter (3 outputs with random limits and optional overflow port)
  const supply = rng.float2(30, 300);
  const rsMachine = Object.values(profile.machines).find(
    (m) => m.logisticsRole === 'rate_splitter'
  );
  const outputLimits: [number | null, number | null, number | null] = [
    rng.bool(0.8) ? rng.float2(5, 100) : null,
    rng.bool(0.7) ? rng.float2(5, 100) : null,
    rng.bool(0.4) ? rng.float2(5, 100) : null,
  ];
  const rsNode: RateSplitterNode = {
    id: 'rs',
    kind: 'rate_splitter',
    position: { x: 180, y: 0 },
    itemId,
    ...(rsMachine ? { machineId: rsMachine.id } : {}),
    outputLimits,
  };
  nodes.push(
    { id: 'src', kind: 'source', position: { x: 0, y: 0 }, itemId, ratePerMin: supply },
    rsNode
  );
  edges.push({ id: 'e_in', source: 'src', target: 'rs', itemId });
  const branchCount = rng.int(2, 3);
  for (let i = 0; i < branchCount; i++) {
    const skId = `sk_${i}`;
    nodes.push({
      id: skId,
      kind: 'sink',
      position: { x: 380, y: (i - 1) * 70 },
      itemId,
      ...(rng.bool(0.25) ? { rateCapPerMin: rng.float2(10, 150) } : {}),
    });
    edges.push({ id: `e_out_${i}`, source: 'rs', sourceHandle: `out-${i}`, target: skId, itemId });
  }
  return { graph: { nodes, edges }, options: {}, meta: { supply, outputLimits, branchCount } };
}

/**
 * Generator 4a: Multi-input / multi-output recipe networks (Refinery / Blender / Chemical Reactor).
 */
function generateMultiIoGraph(
  catalog: ProfileCatalog,
  rng: SeededRng
): { graph: FactoryGraph; options: SolverOptions } {
  const { profile } = catalog;
  const pool =
    catalog.multiInOutRecipes.length > 0 ? catalog.multiInOutRecipes : catalog.multiOutRecipes;
  const rec = rng.pick(pool);
  const nodes: FactoryNode[] = [];
  const edges: FactoryEdge[] = [];
  let seq = 0;
  const nid = (p: string) => `${p}_${seq++}`;

  const mainMachine = makeMachineNode('m_main', rec, profile, rng, {
    allowAutoScale: false,
    x: 250,
    y: 0,
  });
  nodes.push(mainMachine);

  // Deduplicate input itemIds when wiring sources
  const wiredInputs = new Set<string>();
  for (const inp of rec.inputs) {
    if (wiredInputs.has(inp.itemId)) continue;
    wiredInputs.add(inp.itemId);
    const src: SourceNode = {
      id: nid('src'),
      kind: 'source',
      position: { x: 0, y: seq * 60 },
      itemId: inp.itemId,
      ratePerMin: rng.float2(20, 600),
      ...(rng.bool(0.25) ? { autoSupply: true } : {}),
    };
    nodes.push(src);
    edges.push({ id: nid('e_in'), source: src.id, target: mainMachine.id, itemId: inp.itemId });
  }

  // Deduplicate output itemIds; optionally drop one byproduct 20% of the time to exercise backup blocking
  const uniqueOutIds = Array.from(new Set(rec.outputs.map((o) => o.itemId)));
  const dropLastByproduct = uniqueOutIds.length >= 2 && rng.bool(0.2);

  for (let i = 0; i < uniqueOutIds.length; i++) {
    if (dropLastByproduct && i === uniqueOutIds.length - 1) continue;
    const outItem = uniqueOutIds[i];

    // 40% chance to chain a downstream consumer on the first output
    const downstreamCandidates = catalog.recipesByInput.get(outItem) ?? [];
    if (i === 0 && downstreamCandidates.length > 0 && rng.bool(0.45)) {
      const nextRec = rng.pick(downstreamCandidates);
      const mDown = makeMachineNode(nid('m_down'), nextRec, profile, rng, {
        allowAutoScale: false,
        x: 520,
        y: 0,
      });
      nodes.push(mDown);
      edges.push({ id: nid('e_mid'), source: mainMachine.id, target: mDown.id, itemId: outItem });

      const downWired = new Set<string>([outItem]);
      for (const dinp of nextRec.inputs) {
        if (downWired.has(dinp.itemId)) continue;
        downWired.add(dinp.itemId);
        const s2: SourceNode = {
          id: nid('src2'),
          kind: 'source',
          position: { x: 300, y: 180 + seq * 40 },
          itemId: dinp.itemId,
          ratePerMin: rng.float2(20, 600),
        };
        nodes.push(s2);
        edges.push({ id: nid('e_in2'), source: s2.id, target: mDown.id, itemId: dinp.itemId });
      }
      for (const dout of new Set(nextRec.outputs.map((o) => o.itemId))) {
        const sk: SinkNode = {
          id: nid('sk_down'),
          kind: 'sink',
          position: { x: 760, y: seq * 50 },
          itemId: dout,
          sinkMode: rng.bool(0.5) ? 'awesome' : 'storage',
        };
        nodes.push(sk);
        edges.push({ id: nid('e_dout'), source: mDown.id, target: sk.id, itemId: dout });
      }
    } else {
      const sk: SinkNode = {
        id: nid('sk'),
        kind: 'sink',
        position: { x: 520, y: i * 90 },
        itemId: outItem,
        sinkMode: rng.bool(0.5) ? 'awesome' : 'storage',
        ...(rng.bool(0.2) ? { rateCapPerMin: rng.float2(10, 300) } : {}),
      };
      nodes.push(sk);
      edges.push({ id: nid('e_out'), source: mainMachine.id, target: sk.id, itemId: outItem });
    }
  }

  const constraints = randomConstraints(rng);
  return { graph: { nodes, edges }, options: constraints ? { constraints } : {} };
}

/**
 * Generator 4b: Small cyclic feedback loops (A -> B -> Merger/PriorityMerger -> A)
 * with optional overflow relief to exercise Tarjan SCC + deadlock detection + resolution.
 */
function generateCyclicLoopGraph(
  catalog: ProfileCatalog,
  rng: SeededRng,
  loopMode: 'regular_merger' | 'priority_merger' | 'overflow_relief'
): { graph: FactoryGraph; options: SolverOptions } {
  const { profile } = catalog;
  // Find a 2-step cycle pair (rA consumes X, outputs Y; rB consumes Y, outputs X)
  const pairs: Array<{ rA: ProfileRecipe; rB: ProfileRecipe; loopItem: string; midItem: string }> = [];
  for (const rA of catalog.productionRecipes) {
    for (const outA of rA.outputs) {
      const consumers = catalog.recipesByInput.get(outA.itemId) ?? [];
      for (const rB of consumers) {
        if (rB.id === rA.id) continue;
        for (const outB of rB.outputs) {
          if (outB.itemId !== outA.itemId && rA.inputs.some((i) => i.itemId === outB.itemId)) {
            pairs.push({ rA, rB, loopItem: outB.itemId, midItem: outA.itemId });
          }
        }
      }
    }
  }

  const chosen = rng.pick(pairs);
  const { rA, rB, loopItem, midItem } = chosen;

  const nodes: FactoryNode[] = [];
  const edges: FactoryEdge[] = [];
  let seq = 0;
  const nid = (p: string) => `${p}_${seq++}`;

  const mA = makeMachineNode('mA', rA, profile, rng, {
    allowAutoScale: false,
    minCount: 1,
    maxCount: 3,
    x: 300,
    y: 0,
  });
  const mB = makeMachineNode('mB', rB, profile, rng, {
    allowAutoScale: false,
    minCount: 1,
    maxCount: 3,
    x: 560,
    y: 0,
  });
  const mergerKind = loopMode === 'priority_merger' ? 'priority_merger' : 'merger';
  const freshSrc: SourceNode = {
    id: 'src_fresh',
    kind: 'source',
    position: { x: 0, y: 0 },
    itemId: loopItem,
    ratePerMin: rng.float2(40, 400),
  };

  nodes.push(
    freshSrc,
    { id: 'loop_mrg', kind: mergerKind, position: { x: 150, y: 0 }, itemId: loopItem },
    mA,
    mB
  );

  // Wire loop merger -> mA -> mB -> loop merger
  edges.push(
    {
      id: 'e_fresh',
      source: 'src_fresh',
      target: 'loop_mrg',
      targetHandle: mergerKind === 'priority_merger' ? 'in-secondary' : 'in-0',
      ...(mergerKind === 'priority_merger' ? { priority: 'secondary' as const } : {}),
      itemId: loopItem,
    },
    { id: 'e_merged', source: 'loop_mrg', target: 'mA', itemId: loopItem },
    { id: 'e_mid', source: 'mA', target: 'mB', itemId: midItem }
  );

  if (loopMode === 'overflow_relief') {
    nodes.push(
      { id: 'loop_spl', kind: 'priority_splitter', position: { x: 420, y: 120 }, itemId: loopItem },
      {
        id: 'ovf_sink',
        kind: 'sink',
        position: { x: 420, y: 240 },
        itemId: loopItem,
        isOverflowSink: true,
        sinkMode: 'storage',
      }
    );
    edges.push(
      { id: 'e_rec_in', source: 'mB', target: 'loop_spl', itemId: loopItem },
      {
        id: 'e_rec_pri',
        source: 'loop_spl',
        sourceHandle: 'out-priority',
        priority: 'primary',
        target: 'loop_mrg',
        targetHandle: 'in-1',
        itemId: loopItem,
      },
      {
        id: 'e_rec_ovf',
        source: 'loop_spl',
        sourceHandle: 'out-overflow',
        priority: 'secondary',
        target: 'ovf_sink',
        itemId: loopItem,
      }
    );
  } else {
    edges.push({
      id: 'e_recycled',
      source: 'mB',
      target: 'loop_mrg',
      targetHandle: mergerKind === 'priority_merger' ? 'in-priority' : 'in-1',
      ...(mergerKind === 'priority_merger' ? { priority: 'primary' as const } : {}),
      itemId: loopItem,
    });
  }

  // Wire remaining inputs of mA and mB
  for (const [mNode, rec, skipItem] of [
    [mA, rA, loopItem],
    [mB, rB, midItem],
  ] as const) {
    const seen = new Set<string>([skipItem]);
    for (const inp of rec.inputs) {
      if (seen.has(inp.itemId)) continue;
      seen.add(inp.itemId);
      const s: SourceNode = {
        id: nid('src'),
        kind: 'source',
        position: { x: 0, y: 120 + seq * 50 },
        itemId: inp.itemId,
        ratePerMin: rng.float2(60, 600),
      };
      nodes.push(s);
      edges.push({ id: nid('e'), source: s.id, target: mNode.id, itemId: inp.itemId });
    }
  }

  // Wire remaining outputs of mA and mB to sinks
  for (const [mNode, rec, skipItem] of [
    [mA, rA, midItem],
    [mB, rB, loopItem],
  ] as const) {
    const seen = new Set<string>([skipItem]);
    for (const out of rec.outputs) {
      if (seen.has(out.itemId)) continue;
      seen.add(out.itemId);
      const sk: SinkNode = {
        id: nid('sk'),
        kind: 'sink',
        position: { x: 800, y: seq * 50 },
        itemId: out.itemId,
        sinkMode: 'storage',
      };
      nodes.push(sk);
      edges.push({ id: nid('e'), source: mNode.id, target: sk.id, itemId: out.itemId });
    }
  }

  const constraints = randomConstraints(rng);
  return { graph: { nodes, edges }, options: constraints ? { constraints } : {} };
}

describe('D8: Property-Based / Fuzz Suite for HiGHS Factory Solver', () => {
  const vanilla = buildCatalog(loadProfile('vanilla'));
  const sfPlus = buildCatalog(loadProfile('sf_plus'));
  const fantis = buildCatalog(loadProfile('fantisfactory'));

  it('1. Random multi-stage chains & diamonds across Vanilla (30), SF+ (15), and FantisFactory (15)', async () => {
    const plan: Array<{ catalog: ProfileCatalog; count: number; baseSeed: number }> = [
      { catalog: vanilla, count: 30, baseSeed: 10001 },
      { catalog: sfPlus, count: 15, baseSeed: 20001 },
      { catalog: fantis, count: 15, baseSeed: 30001 },
    ];

    let totalSolved = 0;
    for (const { catalog, count, baseSeed } of plan) {
      for (let i = 0; i < count; i++) {
        const seed = baseSeed + i;
        const rng = new SeededRng(seed);
        const { graph, options } = generateChainOrDiamondGraph(catalog, rng);
        const res = await solveFactoryGraph(graph, catalog.profile, options);
        assertSolverInvariants(
          graph,
          catalog.profile,
          res,
          options,
          `chain[${catalog.profile.id}#${seed}]`
        );
        totalSolved++;
      }
    }
    expect(totalSolved).toBe(60);
  });

  it('2. Starved splitter fairness topologies (40 graphs + reconvergent diamond & cascaded tree) obey water-filling fair share', async () => {
    const variants: Array<'sinks_only' | 'capped_sinks' | 'machines' | 'mixed'> = [
      'sinks_only',
      'capped_sinks',
      'machines',
      'mixed',
    ];
    const plan: Array<{ catalog: ProfileCatalog; count: number; baseSeed: number }> = [
      { catalog: vanilla, count: 24, baseSeed: 40001 },
      { catalog: sfPlus, count: 8, baseSeed: 50001 },
      { catalog: fantis, count: 8, baseSeed: 60001 },
    ];

    let totalSolved = 0;
    for (const { catalog, count, baseSeed } of plan) {
      for (let i = 0; i < count; i++) {
        const seed = baseSeed + i;
        const rng = new SeededRng(seed);
        const variant = variants[i % variants.length];
        const testCase = generateStarvedSplitterCase(catalog, rng, variant);
        const res = await solveFactoryGraph(testCase.graph, catalog.profile, testCase.options);
        const ctxLabel = `splitter_fair[${catalog.profile.id}#${seed}:${variant}]`;

        assertSolverInvariants(testCase.graph, catalog.profile, res, testCase.options, ctxLabel);

        // Exact water-filling fair-share invariant on the starved splitter
        const inFlow = res.edges['e_in'].flowPerMin;
        const expected = computeWaterFill(inFlow, testCase.branchCaps);
        const k = testCase.branchEdgeIds.length;
        const allCapsExceedEqual = testCase.branchCaps.every((c) => c > inFlow / k + 1e-3);

        for (let b = 0; b < k; b++) {
          const actual = res.edges[testCase.branchEdgeIds[b]].flowPerMin;
          if (allCapsExceedEqual) {
            expect(
              actual,
              `${ctxLabel} branch ${b} flow=${actual} exceeded equal share=${inFlow / k}`
            ).toBeLessThanOrEqual(inFlow / k + 1e-2);
          }
          expect(
            actual,
            `${ctxLabel} branch ${b} flow=${actual} != waterFill=${expected[b]} (inFlow=${inFlow}, caps=${JSON.stringify(testCase.branchCaps)})`
          ).toBeLessThanOrEqual(expected[b] + 1e-2);
          expect(
            Math.abs(actual - expected[b]),
            `${ctxLabel} branch ${b} flow=${actual} diverged from waterFill=${expected[b]} (inFlow=${inFlow}, caps=${JSON.stringify(testCase.branchCaps)})`
          ).toBeLessThanOrEqual(1e-2);
        }
        totalSolved++;
      }
    }

    // Reconvergent diamond: 40/min Iron Ingot -> Splitter -> [Iron Plate (3/4 share) + Iron Rod -> Screw (1/4 share)] -> Reinforced Iron Plate
    // Fairness pass MUST preserve 100% of feasible 40/min diamond throughput (30 Plate-branch + 10 Screw-branch).
    const vProf = vanilla.profile;
    const ironIngot = vProf.items['iron_ingot'];
    const ironPlate = vProf.items['iron_plate'];
    const ironRod = vProf.items['iron_rod'];
    const rip = vProf.items['reinforced_iron_plate'];
    const plateRec = Object.values(vProf.recipes).find((r) => r.name === 'Iron Plate')!;
    const rodRec = Object.values(vProf.recipes).find((r) => r.name === 'Iron Rod')!;
    const screwRec = Object.values(vProf.recipes).find((r) => r.name === 'Screws' && !r.isAlternate)!;
    const screw = vProf.items[screwRec.outputs[0].itemId];
    const ripRec = Object.values(vProf.recipes).find((r) => r.name === 'Reinforced Iron Plate')!;

    const reconvergentGraph: FactoryGraph = {
      nodes: [
        { id: 'src', kind: 'source', position: { x: 0, y: 0 }, itemId: ironIngot.id, ratePerMin: 40 },
        { id: 'spl', kind: 'splitter', position: { x: 140, y: 0 }, itemId: ironIngot.id },
        { id: 'm_plate', kind: 'machine', position: { x: 300, y: -80 }, recipeId: plateRec.id, machineCount: 2, overclock: 1, somersloops: 0 },
        { id: 'm_rod', kind: 'machine', position: { x: 300, y: 80 }, recipeId: rodRec.id, machineCount: 2, overclock: 1, somersloops: 0 },
        { id: 'm_screw', kind: 'machine', position: { x: 460, y: 80 }, recipeId: screwRec.id, machineCount: 3, overclock: 1, somersloops: 0 },
        { id: 'm_rip', kind: 'machine', position: { x: 640, y: 0 }, recipeId: ripRec.id, machineCount: 1, overclock: 1, somersloops: 0 },
        { id: 'sk_rip', kind: 'sink', position: { x: 820, y: 0 }, itemId: rip.id },
      ],
      edges: [
        { id: 'e_in', source: 'src', target: 'spl', itemId: ironIngot.id },
        { id: 'e_p', source: 'spl', sourceHandle: 'out-0', target: 'm_plate', itemId: ironIngot.id },
        { id: 'e_r', source: 'spl', sourceHandle: 'out-1', target: 'm_rod', itemId: ironIngot.id },
        { id: 'e_pl', source: 'm_plate', target: 'm_rip', itemId: ironPlate.id },
        { id: 'e_rd', source: 'm_rod', target: 'm_screw', itemId: ironRod.id },
        { id: 'e_sc', source: 'm_screw', target: 'm_rip', itemId: screw.id },
        { id: 'e_out', source: 'm_rip', target: 'sk_rip', itemId: rip.id },
      ],
    };
    const reconvRes = await solveFactoryGraph(reconvergentGraph, vProf);
    assertSolverInvariants(reconvergentGraph, vProf, reconvRes, {}, 'reconvergent_diamond');
    expect(reconvRes.edges['e_in'].flowPerMin).toBeCloseTo(40, 2);
    expect(reconvRes.edges['e_p'].flowPerMin).toBeCloseTo(30, 2);
    expect(reconvRes.edges['e_r'].flowPerMin).toBeCloseTo(10, 2);
    totalSolved++;

    // Cascaded 2-level splitter tree: 100/min -> S1 -> [sink A, S2 -> [sink B, sink C]] => 50 / 25 / 25
    const cascadedGraph: FactoryGraph = {
      nodes: [
        { id: 'src', kind: 'source', position: { x: 0, y: 0 }, itemId: ironIngot.id, ratePerMin: 100 },
        { id: 's1', kind: 'splitter', position: { x: 150, y: 0 }, itemId: ironIngot.id },
        { id: 's2', kind: 'splitter', position: { x: 300, y: 80 }, itemId: ironIngot.id },
        { id: 'sk_a', kind: 'sink', position: { x: 450, y: -80 }, itemId: ironIngot.id },
        { id: 'sk_b', kind: 'sink', position: { x: 450, y: 40 }, itemId: ironIngot.id },
        { id: 'sk_c', kind: 'sink', position: { x: 450, y: 120 }, itemId: ironIngot.id },
      ],
      edges: [
        { id: 'e0', source: 'src', target: 's1', itemId: ironIngot.id },
        { id: 'ea', source: 's1', sourceHandle: 'out-0', target: 'sk_a', itemId: ironIngot.id },
        { id: 'e12', source: 's1', sourceHandle: 'out-1', target: 's2', itemId: ironIngot.id },
        { id: 'eb', source: 's2', sourceHandle: 'out-0', target: 'sk_b', itemId: ironIngot.id },
        { id: 'ec', source: 's2', sourceHandle: 'out-1', target: 'sk_c', itemId: ironIngot.id },
      ],
    };
    const cascRes = await solveFactoryGraph(cascadedGraph, vProf);
    assertSolverInvariants(cascadedGraph, vProf, cascRes, {}, 'cascaded_splitters');
    expect(cascRes.edges['ea'].flowPerMin).toBeCloseTo(50, 2);
    expect(cascRes.edges['eb'].flowPerMin).toBeCloseTo(25, 2);
    expect(cascRes.edges['ec'].flowPerMin).toBeCloseTo(25, 2);
    totalSolved++;

    expect(totalSolved).toBe(42);
  });

  it('3. Priority splitters, priority mergers, and rate splitters (25 graphs across Vanilla, SF+, FantisFactory)', async () => {
    const cases: Array<{
      catalog: ProfileCatalog;
      mode: 'priority_splitter' | 'priority_merger' | 'rate_splitter';
      seed: number;
    }> = [];

    for (let i = 0; i < 4; i++) {
      cases.push({ catalog: vanilla, mode: 'priority_splitter', seed: 70001 + i });
      cases.push({ catalog: vanilla, mode: 'priority_merger', seed: 70101 + i });
    }
    // Rate splitter fallback on Vanilla (2 graphs)
    for (let i = 0; i < 2; i++) {
      cases.push({ catalog: vanilla, mode: 'rate_splitter', seed: 70201 + i });
    }
    // Rate splitters + priority logistics on SF+ (10 graphs)
    for (let i = 0; i < 6; i++) {
      cases.push({ catalog: sfPlus, mode: 'rate_splitter', seed: 71001 + i });
    }
    for (let i = 0; i < 2; i++) {
      cases.push({ catalog: sfPlus, mode: 'priority_splitter', seed: 71101 + i });
      cases.push({ catalog: sfPlus, mode: 'priority_merger', seed: 71201 + i });
    }
    // Priority splitters & mergers on FantisFactory (5 graphs)
    for (let i = 0; i < 3; i++) {
      cases.push({ catalog: fantis, mode: 'priority_splitter', seed: 72001 + i });
    }
    for (let i = 0; i < 2; i++) {
      cases.push({ catalog: fantis, mode: 'priority_merger', seed: 72101 + i });
    }

    for (const c of cases) {
      const rng = new SeededRng(c.seed);
      const { graph, options, meta } = generateSpecialLogisticsGraph(c.catalog, rng, c.mode);
      const res = await solveFactoryGraph(graph, c.catalog.profile, options);
      const ctxLabel = `logistics[${c.catalog.profile.id}:${c.mode}#${c.seed}]`;

      assertSolverInvariants(graph, c.catalog.profile, res, options, ctxLabel);

      if (c.mode === 'priority_splitter') {
        const supply = meta.supply as number;
        const priCap = meta.priCap as number;
        const expectedPri = Math.min(supply, priCap);
        const expectedOvf = Math.max(0, supply - expectedPri);
        expect(res.edges['e_pri'].flowPerMin, `${ctxLabel} primary`).toBeCloseTo(expectedPri, 2);
        expect(res.edges['e_ovf'].flowPerMin, `${ctxLabel} overflow`).toBeCloseTo(expectedOvf, 2);
      } else if (c.mode === 'priority_merger') {
        const priSupply = meta.priSupply as number;
        const secSupply = meta.secSupply as number;
        const sinkCap = meta.sinkCap as number;
        const expectedPri = Math.min(priSupply, sinkCap);
        const expectedSec = Math.min(secSupply, Math.max(0, sinkCap - expectedPri));
        expect(res.edges['e_pri'].flowPerMin, `${ctxLabel} primary`).toBeCloseTo(expectedPri, 2);
        expect(res.edges['e_sec'].flowPerMin, `${ctxLabel} secondary`).toBeCloseTo(expectedSec, 2);
      }
    }
    expect(cases.length).toBe(25);
  });

  it('4. Multi-input / multi-output recipes & small cyclic feedback loops (26 graphs)', async () => {
    const multiIoPlan: Array<{ catalog: ProfileCatalog; count: number; baseSeed: number }> = [
      { catalog: vanilla, count: 8, baseSeed: 80001 },
      { catalog: sfPlus, count: 5, baseSeed: 81001 },
      { catalog: fantis, count: 4, baseSeed: 82001 },
    ];

    let totalSolved = 0;
    for (const { catalog, count, baseSeed } of multiIoPlan) {
      for (let i = 0; i < count; i++) {
        const seed = baseSeed + i;
        const rng = new SeededRng(seed);
        const { graph, options } = generateMultiIoGraph(catalog, rng);
        const res = await solveFactoryGraph(graph, catalog.profile, options);
        assertSolverInvariants(
          graph,
          catalog.profile,
          res,
          options,
          `multi_io[${catalog.profile.id}#${seed}]`
        );
        totalSolved++;
      }
    }

    const loopModes: Array<'regular_merger' | 'priority_merger' | 'overflow_relief'> = [
      'regular_merger',
      'priority_merger',
      'overflow_relief',
    ];
    const loopPlan: Array<{ catalog: ProfileCatalog; count: number; baseSeed: number }> = [
      { catalog: vanilla, count: 3, baseSeed: 85001 },
      { catalog: sfPlus, count: 3, baseSeed: 86001 },
      { catalog: fantis, count: 3, baseSeed: 87001 },
    ];
    for (const { catalog, count, baseSeed } of loopPlan) {
      for (let i = 0; i < count; i++) {
        const seed = baseSeed + i;
        const rng = new SeededRng(seed);
        const mode = loopModes[i % loopModes.length];
        const { graph, options } = generateCyclicLoopGraph(catalog, rng, mode);
        const res = await solveFactoryGraph(graph, catalog.profile, options);
        assertSolverInvariants(
          graph,
          catalog.profile,
          res,
          options,
          `cyclic[${catalog.profile.id}:${mode}#${seed}]`
        );
        totalSolved++;
      }
    }
    expect(totalSolved).toBe(26);
  });

  it('5. Exhaustive PlannerConstraints combinations across Vanilla, SF+, and FantisFactory (24 solves)', async () => {
    const catalogs = [vanilla, sfPlus, fantis];
    let totalSolved = 0;

    for (let ci = 0; ci < catalogs.length; ci++) {
      const catalog = catalogs[ci];
      // Build one graph per profile with explicit underclocked, overclocked, and slooped machines
      const sloopedRec = catalog.productionRecipes.find(
        (r) =>
          r.inputs.length === 1 &&
          r.outputs.length === 1 &&
          (catalog.profile.machines[r.machineId]?.somersloopSlots ?? 0) > 0
      )!;
      const inpItem = sloopedRec.inputs[0].itemId;
      const outItem = sloopedRec.outputs[0].itemId;
      const maxSlots = catalog.profile.machines[sloopedRec.machineId].somersloopSlots;

      const graph: FactoryGraph = {
        nodes: [
          { id: 'src', kind: 'source', position: { x: 0, y: 0 }, itemId: inpItem, ratePerMin: 5000 },
          { id: 'spl', kind: 'splitter', position: { x: 160, y: 0 }, itemId: inpItem },
          {
            id: 'm_under',
            kind: 'machine',
            position: { x: 340, y: -100 },
            recipeId: sloopedRec.id,
            machineCount: 2,
            overclock: 0.4,
            somersloops: maxSlots,
          },
          {
            id: 'm_over',
            kind: 'machine',
            position: { x: 340, y: 100 },
            recipeId: sloopedRec.id,
            machineCount: 1.5,
            overclock: 2.25,
            somersloops: maxSlots,
          },
          { id: 'mrg', kind: 'merger', position: { x: 540, y: 0 }, itemId: outItem },
          { id: 'sk', kind: 'sink', position: { x: 720, y: 0 }, itemId: outItem, sinkMode: 'awesome' },
        ],
        edges: [
          { id: 'e_s', source: 'src', target: 'spl', itemId: inpItem },
          { id: 'e_u', source: 'spl', sourceHandle: 'out-0', target: 'm_under', itemId: inpItem },
          { id: 'e_o', source: 'spl', sourceHandle: 'out-1', target: 'm_over', itemId: inpItem },
          { id: 'e_mu', source: 'm_under', target: 'mrg', targetHandle: 'in-0', itemId: outItem },
          { id: 'e_mo', source: 'm_over', target: 'mrg', targetHandle: 'in-1', itemId: outItem },
          { id: 'e_out', source: 'mrg', target: 'sk', itemId: outItem },
        ],
      };

      for (const constraints of ALL_CONSTRAINT_COMBOS) {
        const options: SolverOptions = { constraints };
        const res = await solveFactoryGraph(graph, catalog.profile, options);
        const tag = `constraints[${catalog.profile.id}:u=${+constraints.noUnderclocking},o=${+constraints.noOverclocking},s=${+constraints.noSomersloops}]`;
        assertSolverInvariants(graph, catalog.profile, res, options, tag);

        const baseIn = (sloopedRec.inputs[0].amount / sloopedRec.durationSec) * 60;
        const expectedUnderClock = constraints.noUnderclocking ? 1.0 : 0.4;
        const expectedOverClock = constraints.noOverclocking ? 1.0 : 2.25;
        const expectedSloopMult = constraints.noSomersloops ? 1.0 : 2.0;

        expect(res.edges['e_u'].flowPerMin, `${tag} under input`).toBeCloseTo(
          baseIn * 2 * expectedUnderClock,
          2
        );
        expect(res.edges['e_o'].flowPerMin, `${tag} over input`).toBeCloseTo(
          baseIn * 1.5 * expectedOverClock,
          2
        );
        expect(res.nodes['m_under'].somersloopOutputMultiplier, `${tag} sloop`).toBeCloseTo(
          expectedSloopMult,
          5
        );
        totalSolved++;
      }
    }
    expect(totalSolved).toBe(24);
  });

  it('6. Degenerate & boundary cases (empty graph, zero caps/valves, disconnected machines, SF+ duplicate-output aggregation)', async () => {
    const vProf = vanilla.profile;
    const ironOre = vProf.items['iron_ore'];
    const ironIngot = vProf.items['iron_ingot'];
    const smelterRec = Object.values(vProf.recipes).find((r) => r.name === 'Iron Ingot')!;

    // 6a. Empty graph
    const emptyRes = await solveFactoryGraph({ nodes: [], edges: [] }, vProf);
    assertSolverInvariants({ nodes: [], edges: [] }, vProf, emptyRes, {}, 'degenerate[empty]');

    // 6b. Zero-rate source + disconnected machine + zero-limit valve
    const zeroGraph: FactoryGraph = {
      nodes: [
        { id: 's0', kind: 'source', position: { x: 0, y: 0 }, itemId: ironOre.id, ratePerMin: 0 },
        { id: 'm0', kind: 'machine', position: { x: 200, y: 0 }, recipeId: smelterRec.id, machineCount: 1, overclock: 1, somersloops: 0 },
        { id: 'sk0', kind: 'sink', position: { x: 400, y: 0 }, itemId: ironIngot.id },
        { id: 's1', kind: 'source', position: { x: 0, y: 150 }, itemId: ironOre.id, ratePerMin: 60 },
        { id: 'm1', kind: 'machine', position: { x: 200, y: 150 }, recipeId: smelterRec.id, machineCount: 1, overclock: 1, somersloops: 0 },
        { id: 'm_disc', kind: 'machine', position: { x: 200, y: 300 }, recipeId: smelterRec.id, machineCount: 2, overclock: 1.5, somersloops: 0 },
      ],
      edges: [
        { id: 'e0', source: 's0', target: 'm0', itemId: ironOre.id },
        { id: 'e0_out', source: 'm0', target: 'sk0', itemId: ironIngot.id },
        { id: 'e1_valve0', source: 's1', target: 'm1', itemId: ironOre.id, rateLimitPerMin: 0 },
      ],
    };
    const zeroRes = await solveFactoryGraph(zeroGraph, vProf);
    assertSolverInvariants(zeroGraph, vProf, zeroRes, {}, 'degenerate[zero_caps]');
    expect(zeroRes.edges['e0'].flowPerMin).toBeCloseTo(0, 5);
    expect(zeroRes.edges['e1_valve0'].flowPerMin).toBeCloseTo(0, 5);
    expect(zeroRes.nodes['m_disc'].utilization).toBeCloseTo(0, 5);

    // 6c. SF+ Rate Splitter with 0-capped port + overflow port
    const sfProf = sfPlus.profile;
    const sfOre = sfProf.items['iron_ore'] ?? Object.values(sfProf.items)[0];
    const zeroRsGraph: FactoryGraph = {
      nodes: [
        { id: 'src', kind: 'source', position: { x: 0, y: 0 }, itemId: sfOre.id, ratePerMin: 80 },
        { id: 'rs', kind: 'rate_splitter', position: { x: 180, y: 0 }, itemId: sfOre.id, outputLimits: [0, 25, null] },
        { id: 'sk0', kind: 'sink', position: { x: 360, y: -80 }, itemId: sfOre.id },
        { id: 'sk1', kind: 'sink', position: { x: 360, y: 0 }, itemId: sfOre.id },
        { id: 'sk2', kind: 'sink', position: { x: 360, y: 80 }, itemId: sfOre.id },
      ],
      edges: [
        { id: 'ein', source: 'src', target: 'rs', itemId: sfOre.id },
        { id: 'eo0', source: 'rs', sourceHandle: 'out-0', target: 'sk0', itemId: sfOre.id },
        { id: 'eo1', source: 'rs', sourceHandle: 'out-1', target: 'sk1', itemId: sfOre.id },
        { id: 'eo2', source: 'rs', sourceHandle: 'out-2', target: 'sk2', itemId: sfOre.id },
      ],
    };
    const zeroRsRes = await solveFactoryGraph(zeroRsGraph, sfProf);
    assertSolverInvariants(zeroRsGraph, sfProf, zeroRsRes, {}, 'degenerate[rate_splitter_zero]');
    expect(zeroRsRes.edges['eo0'].flowPerMin).toBeCloseTo(0, 5);
    expect(zeroRsRes.edges['eo1'].flowPerMin).toBeCloseTo(25, 4);
    expect(zeroRsRes.edges['eo2'].flowPerMin).toBeCloseTo(55, 4);

    // 6d. SF+ duplicate-output recipe aggregation (e.g. Monochrome Crushed Caterium has two 15-unit output slots for the same itemId)
    const dupRec = sfProf.recipes['recipe_repaint_caterium_copper_c'];
    expect(dupRec).toBeDefined();
    const dupTotalOutPerMin =
      dupRec.outputs.reduce((acc, o) => acc + o.amount, 0) / dupRec.durationSec * 60;
    const dupNodes: FactoryNode[] = [
      { id: 'm_dup', kind: 'machine', position: { x: 200, y: 0 }, recipeId: dupRec.id, machineCount: 1, overclock: 1, somersloops: 0 },
      { id: 'sk_dup', kind: 'sink', position: { x: 420, y: 0 }, itemId: dupRec.outputs[0].itemId },
    ];
    const dupEdges: FactoryEdge[] = [
      { id: 'e_dup_out', source: 'm_dup', target: 'sk_dup', itemId: dupRec.outputs[0].itemId },
    ];
    dupRec.inputs.forEach((inp, idx) => {
      dupNodes.push({
        id: `s_dup_${idx}`,
        kind: 'source',
        position: { x: 0, y: idx * 70 },
        itemId: inp.itemId,
        ratePerMin: 1000,
      });
      dupEdges.push({ id: `e_dup_in_${idx}`, source: `s_dup_${idx}`, target: 'm_dup', itemId: inp.itemId });
    });
    const dupGraph: FactoryGraph = { nodes: dupNodes, edges: dupEdges };
    const dupRes = await solveFactoryGraph(dupGraph, sfProf);
    assertSolverInvariants(dupGraph, sfProf, dupRes, {}, 'regression[sf_plus_dup_outputs]');
    expect(dupRes.nodes['m_dup'].utilization).toBeCloseTo(1, 5);
    expect(dupRes.edges['e_dup_out'].flowPerMin).toBeCloseTo(dupTotalOutPerMin, 3);
  });
});
