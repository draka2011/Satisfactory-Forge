import dagre from '@dagrejs/dagre';
import type {
  FactoryEdge,
  FactoryGraph,
  FactoryNode,
  MachineNode,
  PriorityMergerNode,
  SinkNode,
  SourceNode,
  SplitterNode,
} from '../types/graph';
import type { ModProfile, ProfileItem, ProfileRecipe } from '../types/profile';
import { getHighsInstance } from '../solver/highsLoader';
import type { PlannerConstraints } from '../types/plannerConstraints';

export interface WizardPlanRequest {
  targetItemId: string;
  targetRatePerMin: number;
  maxTier: number;
  allowAlternates: boolean;
  /** Optional map of itemId -> preferred recipeId. */
  preferredRecipeByItem?: Record<string, string>;
  /** Optional explicit list of itemIds treated as raw inputs. */
  rawResourceOverrides?: string[];
  /** Planner preferences; `noUnderclocking` rounds every machine group up to whole machines. */
  constraints?: PlannerConstraints;
}

export interface WizardPlanResult {
  graph: FactoryGraph;
  summary: {
    targetItemId: string;
    targetRatePerMin: number;
    selectedRecipes: Array<{ recipeId: string; machineCount: number }>;
    rawInputs: Array<{ itemId: string; ratePerMin: number }>;
    byproducts: Array<{ itemId: string; ratePerMin: number }>;
  };
}

function isNaturalRawItem(item: ProfileItem, producingRecipes: ProfileRecipe[]): boolean {
  if (item.isRawResource) return true;
  if (producingRecipes.length === 0) return true;
  // Extractor-only recipes (0 inputs) mean the item is a natural raw resource
  return producingRecipes.every((r) => r.inputs.length === 0);
}

function fmtCoeff(n: number): string {
  if (!Number.isFinite(n) || Math.abs(n) < 1e-12) return '0';
  const s = n.toFixed(8).replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
}

function roundRate(n: number): number {
  return Math.round(n * 10000) / 10000;
}

let wizSeq = 1;
function wid(prefix: string): string {
  return `wiz_${prefix}_${wizSeq++}`;
}

/**
 * Stateless Auto-Expand Production Chain Planner:
 * Uses HiGHS LP to select optimal recipe mix & exact machine counts, synthesizes a
 * clean wired FactoryGraph (with Splitters and Priority Mergers for loops), and lays it out via Dagre.
 */
export async function planProductionChain(
  profile: ModProfile,
  req: WizardPlanRequest
): Promise<WizardPlanResult> {
  const highs = await getHighsInstance();
  const targetRate = Math.max(0.01, req.targetRatePerMin);
  if (!profile.items[req.targetItemId]) {
    throw new Error(`Target item "${req.targetItemId}" does not exist in profile "${profile.id}".`);
  }

  const preferredSet = new Set(Object.values(req.preferredRecipeByItem ?? {}));
  const rawOverrideSet = new Set(req.rawResourceOverrides ?? []);

  // If the user explicitly selected a preferred recipe above maxTier, lift effectiveMaxTier
  // so its required intermediate ingredients can also be crafted instead of falling back to raw import.
  let effectiveMaxTier = req.maxTier;
  for (const prefId of preferredSet) {
    const rec = profile.recipes[prefId];
    if (rec && rec.tier > effectiveMaxTier) {
      effectiveMaxTier = rec.tier;
    }
  }

  // Filter eligible production/boiler recipes
  const eligibleRecipes = Object.values(profile.recipes).filter((r) => {
    if (r.outputs.length === 0) return false;
    const machine = profile.machines[r.machineId];
    if (!machine || machine.category === 'power') return false;
    if (preferredSet.has(r.id)) return true;
    if (r.tier > effectiveMaxTier) return false;
    if (!req.allowAlternates && r.isAlternate) return false;
    // Skip zero-input recipes for non-target raw harvesting if raw source handles it cleanly
    if (r.inputs.length === 0 && !r.outputs.some((o) => o.itemId === req.targetItemId)) {
      return false;
    }
    return true;
  });

  // Group producers per item
  const producersByItem = new Map<string, ProfileRecipe[]>();
  for (const r of eligibleRecipes) {
    for (const o of r.outputs) {
      if (!producersByItem.has(o.itemId)) producersByItem.set(o.itemId, []);
      producersByItem.get(o.itemId)!.push(r);
    }
  }

  // Filter to items reachable backwards from targetItemId so the LP stays ultra-fast (<5ms)
  const relevantItems = new Set<string>([req.targetItemId]);
  const relevantRecipes = new Map<string, ProfileRecipe>();
  const queue: string[] = [req.targetItemId];

  while (queue.length > 0) {
    const itemId = queue.shift()!;
    const item = profile.items[itemId];
    const prods = producersByItem.get(itemId) ?? [];

    // Do not expand natural raw resources unless it is the explicit target item itself
    if (
      itemId !== req.targetItemId &&
      item &&
      (rawOverrideSet.has(itemId) || isNaturalRawItem(item, prods))
    ) {
      continue;
    }

    const prefId = req.preferredRecipeByItem?.[itemId];
    const chosenProds =
      prefId && prods.some((p) => p.id === prefId)
        ? prods.filter((p) => p.id === prefId)
        : prods;

    for (const r of chosenProds) {
      if (relevantRecipes.has(r.id)) continue;
      relevantRecipes.set(r.id, r);
      for (const inp of r.inputs) {
        if (!relevantItems.has(inp.itemId)) {
          relevantItems.add(inp.itemId);
          queue.push(inp.itemId);
        }
      }
      for (const out of r.outputs) {
        relevantItems.add(out.itemId);
      }
    }
  }

  const recipeList = Array.from(relevantRecipes.values());
  const itemList = Array.from(relevantItems);

  // Never silently return a 0-machine "Raw Input -> Target" plan when the target item is craftable
  // but all of its recipes were filtered out by maxTier or allowAlternates.
  if (recipeList.length === 0) {
    const allTargetProducers = Object.values(profile.recipes).filter((r) => {
      const m = profile.machines[r.machineId];
      return m && m.category !== 'power' && r.outputs.some((o) => o.itemId === req.targetItemId);
    });
    if (allTargetProducers.length > 0) {
      const stdProducers = allTargetProducers.filter((r) => !r.isAlternate);
      const minAnyTier = Math.min(...allTargetProducers.map((r) => r.tier));
      const minStdTier =
        stdProducers.length > 0 ? Math.min(...stdProducers.map((r) => r.tier)) : minAnyTier;
      const itemName = profile.items[req.targetItemId]?.name ?? req.targetItemId;
      if (minStdTier > effectiveMaxTier) {
        throw new Error(
          `No unlocked recipes produce "${itemName}" at Tier ≤ ${effectiveMaxTier}. Raise the Milestone Tier slider to at least Tier ${minStdTier}.`
        );
      }
      if (!req.allowAlternates && stdProducers.length === 0) {
        throw new Error(
          `"${itemName}" only has Alternate recipes available at Tier ≤ ${effectiveMaxTier}. Enable "Allow Alternate Recipes" to plan it.`
        );
      }
    }
  }

  const recipeVar = new Map<string, string>();
  const rawVar = new Map<string, string>();
  const excessVar = new Map<string, string>();

  const objTerms: string[] = [];
  const bounds: string[] = [];
  const constraints: string[] = [];

  recipeList.forEach((r, idx) => {
    const v = `r${idx}`;
    recipeVar.set(r.id, v);
    bounds.push(` 0 <= ${v}`);
    const weight = preferredSet.has(r.id) ? 0.1 : r.isAlternate ? 1.3 : 1.0;
    objTerms.push(`+ ${fmtCoeff(weight)} ${v}`);
  });

  itemList.forEach((itemId, idx) => {
    const rv = `raw${idx}`;
    const ev = `ex${idx}`;
    rawVar.set(itemId, rv);
    excessVar.set(itemId, ev);
    bounds.push(` 0 <= ${rv}`);
    bounds.push(` 0 <= ${ev}`);

    const item = profile.items[itemId];
    const prods = producersByItem.get(itemId) ?? [];
    const isRaw =
      itemId !== req.targetItemId &&
      (rawOverrideSet.has(itemId) || (item ? isNaturalRawItem(item, prods) : true));

    // Natural raw resources cost 15; forcing import of a craftable item costs 100000 (fallback only!)
    const rawWeight = isRaw ? 15 : 100000;
    objTerms.push(`+ ${fmtCoeff(rawWeight)} ${rv}`);
    objTerms.push(`+ 0.5 ${ev}`);
  });

  // Flow balance constraint per relevant item
  let cIdx = 0;
  for (const itemId of itemList) {
    const terms: string[] = [`+ 1 ${rawVar.get(itemId)!}`, `- 1 ${excessVar.get(itemId)!}`];

    for (const r of recipeList) {
      const v = recipeVar.get(r.id)!;
      let netPerMin = 0;
      for (const o of r.outputs) {
        if (o.itemId === itemId) netPerMin += (o.amount / r.durationSec) * 60;
      }
      for (const i of r.inputs) {
        if (i.itemId === itemId) netPerMin -= (i.amount / r.durationSec) * 60;
      }
      if (Math.abs(netPerMin) > 1e-9) {
        terms.push(`${netPerMin >= 0 ? '+' : '-'} ${fmtCoeff(Math.abs(netPerMin))} ${v}`);
      }
    }

    const rhs = itemId === req.targetItemId ? targetRate : 0;
    constraints.push(` c${cIdx++}: ${terms.join(' ')} = ${fmtCoeff(rhs)}`);
  }

  const lp = [
    'Minimize',
    ` obj: ${objTerms.join(' ')}`,
    'Subject To',
    ...constraints,
    'Bounds',
    ...bounds,
    'End',
  ].join('\n');

  const solution = highs.solve(lp);

  // Extract active recipes, raw inputs, and excess byproducts
  const noUnderclock = Boolean(req.constraints?.noUnderclocking);
  const activeRecipes: Array<{ recipe: ProfileRecipe; machineCount: number }> = [];
  for (const r of recipeList) {
    const col = solution.Columns?.[recipeVar.get(r.id)!];
    const val = col && 'Primal' in col ? col.Primal : 0;
    if (val > 1e-4) {
      const machineCount = noUnderclock ? Math.max(1, Math.ceil(val - 1e-5)) : roundRate(val);
      activeRecipes.push({ recipe: r, machineCount });
    }
  }

  const rawInputs: Array<{ itemId: string; ratePerMin: number }> = [];
  const byproducts: Array<{ itemId: string; ratePerMin: number }> = [];
  for (const itemId of itemList) {
    const rCol = solution.Columns?.[rawVar.get(itemId)!];
    const rVal = rCol && 'Primal' in rCol ? rCol.Primal : 0;
    if (rVal > 1e-4) {
      rawInputs.push({ itemId, ratePerMin: roundRate(rVal) });
    }
    const eCol = solution.Columns?.[excessVar.get(itemId)!];
    const eVal = eCol && 'Primal' in eCol ? eCol.Primal : 0;
    if (eVal > 1e-4) {
      byproducts.push({ itemId, ratePerMin: roundRate(eVal) });
    }
  }

  // Synthesize FactoryGraph
  const nodes: FactoryNode[] = [];
  const edges: FactoryEdge[] = [];

  const sourceNodeByItem = new Map<string, SourceNode>();
  for (const raw of rawInputs) {
    const sn: SourceNode = {
      id: wid('src'),
      kind: 'source',
      position: { x: 0, y: 0 },
      itemId: raw.itemId,
      ratePerMin: raw.ratePerMin,
    };
    nodes.push(sn);
    sourceNodeByItem.set(raw.itemId, sn);
  }

  const machineNodeByRecipe = new Map<string, MachineNode>();
  for (const ar of activeRecipes) {
    const mn: MachineNode = {
      id: wid('m'),
      kind: 'machine',
      position: { x: 0, y: 0 },
      recipeId: ar.recipe.id,
      machineCount: ar.machineCount,
      overclock: 1.0,
      somersloops: 0,
    };
    nodes.push(mn);
    machineNodeByRecipe.set(ar.recipe.id, mn);
  }

  // Target Output Sink (0 MW storage/demand endpoint)
  const targetSink: SinkNode = {
    id: wid('target'),
    kind: 'sink',
    position: { x: 0, y: 0 },
    label: `Target: ${profile.items[req.targetItemId]?.name ?? req.targetItemId}`,
    itemId: req.targetItemId,
    sinkMode: 'storage',
  };
  nodes.push(targetSink);

  // Overflow Sinks for any surplus byproducts
  const overflowSinkByItem = new Map<string, SinkNode>();
  for (const bp of byproducts) {
    const sk: SinkNode = {
      id: wid('overflow'),
      kind: 'sink',
      position: { x: 0, y: 0 },
      label: `Overflow: ${profile.items[bp.itemId]?.name ?? bp.itemId}`,
      itemId: bp.itemId,
      isOverflowSink: true,
      sinkMode: 'storage',
    };
    nodes.push(sk);
    overflowSinkByItem.set(bp.itemId, sk);
  }

  // Wire per item cleanly (inserting Priority Merger when both recycled Machine + Raw Source supply an item,
  // and inserting Splitter when a single producer feeds multiple consumers!)
  for (const itemId of itemList) {
    const suppliers: Array<{ nodeId: string; handle?: string; isRecycled: boolean }> = [];
    const consumers: Array<{ nodeId: string; handle?: string }> = [];

    const src = sourceNodeByItem.get(itemId);
    if (src) {
      suppliers.push({ nodeId: src.id, handle: 'out-source', isRecycled: false });
    }
    for (const ar of activeRecipes) {
      if (ar.recipe.outputs.some((o) => o.itemId === itemId)) {
        suppliers.push({
          nodeId: machineNodeByRecipe.get(ar.recipe.id)!.id,
          handle: `out-${itemId}`,
          isRecycled: true,
        });
      }
      if (ar.recipe.inputs.some((i) => i.itemId === itemId)) {
        consumers.push({
          nodeId: machineNodeByRecipe.get(ar.recipe.id)!.id,
          handle: `in-${itemId}`,
        });
      }
    }
    if (itemId === req.targetItemId) {
      consumers.push({ nodeId: targetSink.id, handle: 'in-sink' });
    }
    const ovSink = overflowSinkByItem.get(itemId);
    if (ovSink) {
      consumers.push({ nodeId: ovSink.id, handle: 'in-sink' });
    }

    if (suppliers.length === 0 || consumers.length === 0) continue;

    // Step A: Combine multiple suppliers via Priority Merger (recycled machine outputs get primary priority!)
    let feedNodeId: string;
    let feedHandle: string | undefined;

    if (suppliers.length === 1) {
      feedNodeId = suppliers[0].nodeId;
      feedHandle = suppliers[0].handle;
    } else {
      const pmId = wid('pm');
      const pm: PriorityMergerNode = {
        id: pmId,
        kind: 'priority_merger',
        position: { x: 0, y: 0 },
        label: 'Priority Merger',
        itemId,
      };
      nodes.push(pm);
      for (const sup of suppliers) {
        const edgeId = wid('e');
        if (sup.isRecycled && !pm.priorityEdgeId) {
          pm.priorityEdgeId = edgeId;
        }
        edges.push({
          id: edgeId,
          source: sup.nodeId,
          sourceHandle: sup.handle,
          target: pmId,
          targetHandle: sup.isRecycled ? 'in-priority' : 'in-secondary',
          priority: sup.isRecycled ? 'primary' : 'secondary',
          itemId,
        });
      }
      feedNodeId = pmId;
      feedHandle = 'out-0';
    }

    // Step B: Fan out to consumers (cascade 3-way Splitters so no splitter ever exceeds 3 output ports!)
    if (consumers.length === 1) {
      edges.push({
        id: wid('e'),
        source: feedNodeId,
        sourceHandle: feedHandle,
        target: consumers[0].nodeId,
        targetHandle: consumers[0].handle,
        itemId,
      });
    } else {
      let curSourceId = feedNodeId;
      let curSourceHandle = feedHandle;
      let remaining = [...consumers];

      while (remaining.length > 1) {
        const spId = wid('sp');
        const sp: SplitterNode = {
          id: spId,
          kind: 'splitter',
          position: { x: 0, y: 0 },
          label: 'Splitter',
          itemId,
        };
        nodes.push(sp);
        edges.push({
          id: wid('e'),
          source: curSourceId,
          sourceHandle: curSourceHandle,
          target: spId,
          targetHandle: 'in-0',
          itemId,
        });

        if (remaining.length <= 3) {
          remaining.forEach((con, idx) => {
            edges.push({
              id: wid('e'),
              source: spId,
              sourceHandle: `out-${idx}`,
              target: con.nodeId,
              targetHandle: con.handle,
              itemId,
            });
          });
          remaining = [];
        } else {
          // Attach 2 consumers on out-0 and out-1, and cascade remaining consumers via out-2
          for (let idx = 0; idx < 2; idx++) {
            const con = remaining[idx];
            edges.push({
              id: wid('e'),
              source: spId,
              sourceHandle: `out-${idx}`,
              target: con.nodeId,
              targetHandle: con.handle,
              itemId,
            });
          }
          curSourceId = spId;
          curSourceHandle = 'out-2';
          remaining = remaining.slice(2);
        }
      }
    }
  }

  // Dagre Left-to-Right Auto-Layout
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'LR', nodesep: 60, ranksep: 130, marginx: 20, marginy: 20 });
  g.setDefaultEdgeLabel(() => ({}));

  for (const n of nodes) {
    const w = n.kind === 'machine' ? 260 : n.kind === 'source' || n.kind === 'sink' ? 190 : 160;
    const h = n.kind === 'machine' ? 145 : 72;
    g.setNode(n.id, { width: w, height: h });
  }
  for (const e of edges) {
    g.setEdge(e.source, e.target);
  }
  dagre.layout(g);

  for (const n of nodes) {
    const pos = g.node(n.id);
    if (pos) {
      n.position = {
        x: Math.round(pos.x - pos.width / 2),
        y: Math.round(pos.y - pos.height / 2),
      };
    }
  }

  return {
    graph: { nodes, edges },
    summary: {
      targetItemId: req.targetItemId,
      targetRatePerMin: targetRate,
      selectedRecipes: activeRecipes.map((ar) => ({
        recipeId: ar.recipe.id,
        machineCount: ar.machineCount,
      })),
      rawInputs,
      byproducts,
    },
  };
}
