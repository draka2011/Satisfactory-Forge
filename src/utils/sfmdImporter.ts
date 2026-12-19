import type {
  FactoryEdge,
  FactoryGraph,
  FactoryNode,
  MachineNode,
  PriorityMergerNode,
  PrioritySplitterNode,
  SinkNode,
  SourceNode,
  SubGraphNode,
  SubGraphPort,
} from '../types/graph';
import type { GameRulesSettings } from '../types/gameRules';
import {
  profileSupportsRateSplitter,
  type ModProfile,
  type ProfileItem,
  type ProfileRecipe,
} from '../types/profile';
import type { ConnectionStyle } from '../store/factoryStore';
import { clampOverclock } from './effectiveMachine';

export interface SfmdNodeEntry {
  Name?: string;
  X?: number;
  Y?: number;
  Max?: string | number;
  Min?: string | number;
  Clock?: string | number;
  Overclock?: string | number;
  ClockSpeed?: string | number;
  Machines?: string | number;
  Count?: string | number;
  MachineCount?: string | number;
  Sloops?: string | number;
  Somersloops?: string | number;
  Text?: string;
  Comment?: string;
  Inputs?: Record<string, unknown[]> | unknown[];
  Data?: SfmdNodeEntry[];
  [key: string]: unknown;
}

export interface SfmdDocument {
  Version?: string;
  Language?: string;
  Solver?: string;
  Path?: string;
  UseBuildingGrid?: boolean;
  BuildingGridX?: string | number;
  ConnectionGridX?: string | number;
  InputMultiplier?: string | number;
  PartsCostMultiplier?: string | number;
  PowerMultiplier?: string | number;
  PowerCostMultiplier?: string | number;
  SpaceElevatorMultiplier?: string | number;
  SpacePartsCostMultiplier?: string | number;
  NoPower?: boolean;
  NoFuelCost?: boolean;
  NoBuildCost?: boolean;
  Data: SfmdNodeEntry[];
  [key: string]: unknown;
}

export interface SfmdImportResult {
  graph: FactoryGraph;
  warnings: string[];
  importedNodeCount: number;
  importedEdgeCount: number;
  suggestedConnectionStyle?: ConnectionStyle;
  suggestedGridSize?: number;
  suggestedGameRules?: Partial<GameRulesSettings>;
}

export function isSfmdDocument(raw: unknown): raw is SfmdDocument {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  return Array.isArray(obj.Data) && !('graph' in obj && 'profileId' in obj);
}

function normName(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/^alternate:\s*/i, '')
    .replace(/\s+/g, ' ');
}

function parseNumeric(val: string | number | undefined): number | null {
  if (val === undefined || val === null || val === '') return null;
  const n = typeof val === 'number' ? val : Number(String(val).trim());
  return Number.isFinite(n) ? n : null;
}

function buildLookupTables(profile: ModProfile) {
  const itemByKey = new Map<string, ProfileItem>();
  for (const item of Object.values(profile.items)) {
    itemByKey.set(normName(item.name), item);
    itemByKey.set(item.id.toLowerCase(), item);
    for (const alias of item.aliases ?? []) {
      const k = normName(alias);
      if (!itemByKey.has(k)) itemByKey.set(k, item);
    }
  }

  const recipeByExact = new Map<string, ProfileRecipe>();
  const recipeByStripped = new Map<string, ProfileRecipe>();
  const recipeByAlias = new Map<string, ProfileRecipe>();

  for (const rec of Object.values(profile.recipes)) {
    const exact = rec.name.trim().toLowerCase();
    recipeByExact.set(exact, rec);
    recipeByExact.set(rec.id.toLowerCase(), rec);

    const stripped = normName(rec.name);
    // Prefer standard recipes over alternates if both share a stripped name
    const prev = recipeByStripped.get(stripped);
    if (!prev || (prev.isAlternate && !rec.isAlternate)) {
      recipeByStripped.set(stripped, rec);
    }

    for (const alias of rec.aliases ?? []) {
      const ak = normName(alias);
      const prevA = recipeByAlias.get(ak);
      if (!prevA || (prevA.isAlternate && !rec.isAlternate)) {
        recipeByAlias.set(ak, rec);
      }
    }
  }

  const findItem = (name: string): ProfileItem | undefined =>
    itemByKey.get(normName(name)) ?? itemByKey.get(name.trim().toLowerCase());

  const findRecipe = (name: string): ProfileRecipe | undefined => {
    const exact = name.trim().toLowerCase();
    const stripped = normName(name);
    return (
      recipeByExact.get(exact) ??
      recipeByStripped.get(stripped) ??
      recipeByAlias.get(stripped)
    );
  };

  return { findItem, findRecipe };
}

function hasAnyInputs(inputs: SfmdNodeEntry['Inputs']): boolean {
  if (!inputs) return false;
  if (Array.isArray(inputs)) return inputs.length > 0;
  return Object.keys(inputs).length > 0;
}

function collectReferencedSourceIndices(entries: SfmdNodeEntry[]): Map<number, Set<string>> {
  const bySource = new Map<number, Set<string>>();
  const record = (srcIdx: number, itemHint: string | null) => {
    let set = bySource.get(srcIdx);
    if (!set) {
      set = new Set();
      bySource.set(srcIdx, set);
    }
    if (itemHint) set.add(itemHint);
  };

  for (const entry of entries) {
    const inputs = entry.Inputs;
    if (!inputs) continue;
    if (Array.isArray(inputs)) {
      for (const portEntry of inputs) {
        if (typeof portEntry === 'number') {
          record(portEntry, null);
        } else if (Array.isArray(portEntry)) {
          if (typeof portEntry[0] === 'number') {
            record(portEntry[0], typeof portEntry[1] === 'string' ? portEntry[1] : null);
          } else {
            for (const conn of portEntry) {
              if (typeof conn === 'number') record(conn, null);
              else if (Array.isArray(conn) && typeof conn[0] === 'number') {
                record(conn[0], typeof conn[1] === 'string' ? conn[1] : null);
              }
            }
          }
        }
      }
    } else if (typeof inputs === 'object') {
      for (const [itemName, sources] of Object.entries(inputs)) {
        if (!Array.isArray(sources)) continue;
        for (const srcRef of sources) {
          if (typeof srcRef === 'number') record(srcRef, itemName);
          else if (Array.isArray(srcRef) && typeof srcRef[0] === 'number') {
            record(srcRef[0], typeof srcRef[1] === 'string' ? srcRef[1] : itemName);
          }
        }
      }
    }
  }
  return bySource;
}

function collectEntryInputItemIds(
  entry: SfmdNodeEntry,
  findItem: (name: string) => ProfileItem | undefined
): Set<string> {
  const items = new Set<string>();
  const inputs = entry.Inputs;
  if (!inputs) return items;
  if (Array.isArray(inputs)) {
    for (const portEntry of inputs) {
      if (!Array.isArray(portEntry)) continue;
      if (typeof portEntry[0] === 'number' && typeof portEntry[1] === 'string') {
        const it = findItem(portEntry[1]);
        if (it) items.add(it.id);
      } else {
        for (const conn of portEntry) {
          if (Array.isArray(conn) && typeof conn[0] === 'number' && typeof conn[1] === 'string') {
            const it = findItem(conn[1]);
            if (it) items.add(it.id);
          }
        }
      }
    }
  } else if (typeof inputs === 'object') {
    for (const itemName of Object.keys(inputs)) {
      const it = findItem(itemName);
      if (it) items.add(it.id);
    }
  }
  return items;
}

function synthesizeOutpostPorts(
  innerGraph: FactoryGraph,
  profile: ModProfile,
  prefix: string,
  outerSuppliedItemIds: Set<string>,
  outerConsumedFromOutpost: boolean
): {
  nodes: FactoryNode[];
  edges: FactoryEdge[];
  inputPorts: SubGraphPort[];
  outputPorts: SubGraphPort[];
} {
  let nodes = [...innerGraph.nodes];
  let edges = [...innerGraph.edges];
  const inputPorts: SubGraphPort[] = [];
  const outputPorts: SubGraphPort[] = [];
  let portSeq = 0;

  // 1. If outer inputs supply items into this Outpost and internal proxy SourceNodes exist for them,
  //    convert those proxy SourceNodes into exposed inputPorts (or internal splitters when fan-out > 1).
  if (outerSuppliedItemIds.size > 0) {
    const removedSourceIds = new Set<string>();
    const addedSplitters: FactoryNode[] = [];
    for (const n of nodes) {
      if (n.kind !== 'source' || !outerSuppliedItemIds.has(n.itemId)) continue;
      const outEdges = edges.filter((e) => e.source === n.id);
      if (outEdges.length === 0) continue;
      removedSourceIds.add(n.id);
      const itemLabel = profile.items[n.itemId]?.name ?? n.itemId;
      if (outEdges.length === 1) {
        const e0 = outEdges[0];
        edges = edges.filter((e) => e.id !== e0.id);
        inputPorts.push({
          id: `${prefix}_in_${portSeq++}`,
          label: itemLabel,
          itemId: n.itemId,
          internalNodeId: e0.target,
          internalHandleId: e0.targetHandle,
        });
      } else {
        const splId = `${prefix}_in_spl_${portSeq}`;
        addedSplitters.push({
          id: splId,
          kind: 'splitter',
          position: n.position,
          label: `${itemLabel} In`,
        });
        let sOut = 0;
        edges = edges.map((e) =>
          e.source === n.id ? { ...e, source: splId, sourceHandle: `out-${Math.min(2, sOut++)}` } : e
        );
        inputPorts.push({
          id: `${prefix}_in_${portSeq++}`,
          label: itemLabel,
          itemId: n.itemId,
          internalNodeId: splId,
          internalHandleId: 'in-0',
        });
      }
    }
    if (removedSourceIds.size > 0) {
      nodes = [...nodes.filter((n) => !removedSourceIds.has(n.id)), ...addedSplitters];
    }
  }

  // 2. Expose any unconnected recipe inputs on internal machines as boundary inputPorts
  for (const n of nodes) {
    if (n.kind !== 'machine') continue;
    const rec = profile.recipes[n.recipeId];
    if (!rec) continue;
    for (const inp of rec.inputs) {
      const hasInternalSupplier = edges.some((e) => e.target === n.id && e.itemId === inp.itemId);
      const alreadyExposed = inputPorts.some(
        (p) => p.internalNodeId === n.id && p.itemId === inp.itemId
      );
      if (!hasInternalSupplier && !alreadyExposed) {
        inputPorts.push({
          id: `${prefix}_in_${portSeq++}`,
          label: profile.items[inp.itemId]?.name ?? inp.itemId,
          itemId: inp.itemId,
          internalNodeId: n.id,
          internalHandleId: `in-${inp.itemId}`,
        });
      }
    }
  }

  // 3. If outer nodes consume from this Outpost, convert internal proxy Storage Sinks into exposed outputPorts
  if (outerConsumedFromOutpost) {
    const removedSinkIds = new Set<string>();
    for (const n of nodes) {
      if (n.kind !== 'sink' || n.sinkMode === 'awesome' || n.isOverflowSink) continue;
      const inc = edges.filter((e) => e.target === n.id);
      if (inc.length !== 1) continue;
      const e0 = inc[0];
      removedSinkIds.add(n.id);
      edges = edges.filter((e) => e.id !== e0.id);
      outputPorts.push({
        id: `${prefix}_out_${portSeq++}`,
        label: profile.items[e0.itemId]?.name ?? e0.itemId,
        itemId: e0.itemId,
        internalNodeId: e0.source,
        internalHandleId: e0.sourceHandle,
      });
    }
    if (removedSinkIds.size > 0) {
      nodes = nodes.filter((n) => !removedSinkIds.has(n.id));
    }
  }

  // 4. Expose any unconnected recipe outputs on internal machines as boundary outputPorts
  for (const n of nodes) {
    if (n.kind !== 'machine') continue;
    const rec = profile.recipes[n.recipeId];
    if (!rec) continue;
    for (const out of rec.outputs) {
      const hasInternalConsumer = edges.some((e) => e.source === n.id && e.itemId === out.itemId);
      const alreadyExposed = outputPorts.some(
        (p) => p.internalNodeId === n.id && p.itemId === out.itemId
      );
      if (!hasInternalConsumer && !alreadyExposed) {
        outputPorts.push({
          id: `${prefix}_out_${portSeq++}`,
          label: profile.items[out.itemId]?.name ?? out.itemId,
          itemId: out.itemId,
          internalNodeId: n.id,
          internalHandleId: `out-${out.itemId}`,
        });
      }
    }
  }

  return { nodes, edges, inputPorts, outputPorts };
}

function parseSfmdScope(
  entries: SfmdNodeEntry[],
  profile: ModProfile,
  lookups: ReturnType<typeof buildLookupTables>,
  prefix: string,
  warnings: string[],
  depth = 0,
  parentSuppliedItemIds: Set<string> = new Set()
): { graph: FactoryGraph; totalLeafAndSubNodes: number; totalEdges: number } {
  const { findItem, findRecipe } = lookups;
  const nodes: FactoryNode[] = [];
  const edges: FactoryEdge[] = [];
  let totalLeafAndSubNodes = 0;
  let totalEdges = 0;

  const indexToNode = new Map<number, FactoryNode>();
  const allowRateSplitter = profileSupportsRateSplitter(profile);
  const referencedAsSource = collectReferencedSourceIndices(entries);

  // Scale Modeler coordinates slightly so larger Forge machine cards have comfortable spacing
  const X_SCALE = 1.45;
  const Y_SCALE = 1.35;

  // Pass 1: Create nodes for each entries[i]
  entries.forEach((entry, idx) => {
    const rawName = (entry.Name ?? '').trim();
    const lower = rawName.toLowerCase();
    const pos = {
      x: Math.round((Number(entry.X) || 0) * X_SCALE),
      y: Math.round((Number(entry.Y) || 0) * Y_SCALE),
    };
    const id = `${prefix}_n${idx}`;

    // 0. Nested Modeler Outpost (`entry.Data` array)
    if (Array.isArray(entry.Data) && entry.Data.length > 0 && depth < 16) {
      const childPrefix = `${prefix}_sg${idx}`;
      const outerSuppliedItems = collectEntryInputItemIds(entry, findItem);
      const outerConsumesThis = referencedAsSource.has(idx);
      const childParsed = parseSfmdScope(
        entry.Data,
        profile,
        lookups,
        childPrefix,
        warnings,
        depth + 1,
        outerSuppliedItems
      );
      const synth = synthesizeOutpostPorts(
        childParsed.graph,
        profile,
        childPrefix,
        outerSuppliedItems,
        outerConsumesThis
      );
      const sgNode: SubGraphNode = {
        id,
        kind: 'subgraph',
        label: rawName || `Outpost #${idx + 1}`,
        position: pos,
        nodes: synth.nodes,
        edges: synth.edges,
        inputPorts: synth.inputPorts,
        outputPorts: synth.outputPorts,
      };
      nodes.push(sgNode);
      indexToNode.set(idx, sgNode);
      totalLeafAndSubNodes += 1 + childParsed.totalLeafAndSubNodes;
      totalEdges += childParsed.totalEdges;
      return;
    }

    // 1. AWESOME Sink
    if (lower === 'awesome sink' || lower.includes('awesome sink') || lower === 'sink') {
      const awesomeMach = Object.values(profile.machines).find(
        (m) => m.logisticsRole === 'sink_awesome'
      );
      const maxCap = parseNumeric(entry.Max);
      const sinkNode: SinkNode = {
        id,
        kind: 'sink',
        position: pos,
        label: awesomeMach?.name ?? rawName,
        sinkMode: 'awesome',
        ...(awesomeMach ? { machineId: awesomeMach.id } : {}),
        ...(maxCap !== null && maxCap >= 0 ? { rateCapPerMin: maxCap } : {}),
      };
      nodes.push(sinkNode);
      indexToNode.set(idx, sinkNode);
      totalLeafAndSubNodes++;
      return;
    }

    // 2. Storage / Output / Dimensional Depot
    if (
      lower.includes('storage') ||
      lower.includes('dimensional depot') ||
      lower === 'output' ||
      lower === 'target'
    ) {
      const storageMach = Object.values(profile.machines).find(
        (m) =>
          m.logisticsRole === 'sink_storage' &&
          (m.name.toLowerCase() === lower || m.aliases?.some((a) => a.toLowerCase() === lower))
      );
      const maxCap = parseNumeric(entry.Max);
      const sinkNode: SinkNode = {
        id,
        kind: 'sink',
        position: pos,
        label: rawName || 'Target / Storage',
        sinkMode: 'storage',
        ...(storageMach ? { machineId: storageMach.id } : {}),
        ...(maxCap !== null && maxCap >= 0 ? { rateCapPerMin: maxCap } : {}),
      };
      nodes.push(sinkNode);
      indexToNode.set(idx, sinkNode);
      totalLeafAndSubNodes++;
      return;
    }

    // 3. Logistics nodes (Splitter / Merger / Priority / Rate Splitter)
    if (lower.includes('priority merger')) {
      const n: FactoryNode = {
        id,
        kind: 'priority_merger',
        position: pos,
        label: rawName,
      };
      nodes.push(n);
      indexToNode.set(idx, n);
      totalLeafAndSubNodes++;
      return;
    }
    if (lower.includes('priority splitter') || lower.includes('smart splitter') || lower.includes('overflow')) {
      const n: FactoryNode = {
        id,
        kind: 'priority_splitter',
        position: pos,
        label: rawName,
      };
      nodes.push(n);
      indexToNode.set(idx, n);
      totalLeafAndSubNodes++;
      return;
    }
    if (lower.includes('rate splitter') && allowRateSplitter) {
      const rsMach = Object.values(profile.machines).find(
        (m) => m.logisticsRole === 'rate_splitter'
      );
      const n: FactoryNode = {
        id,
        kind: 'rate_splitter',
        position: pos,
        label: rsMach?.name ?? rawName,
        ...(rsMach ? { machineId: rsMach.id } : {}),
        outputLimits: [null, null, null],
      };
      nodes.push(n);
      indexToNode.set(idx, n);
      totalLeafAndSubNodes++;
      return;
    }
    if (lower === 'splitter' || lower.includes('splitter')) {
      const n: FactoryNode = { id, kind: 'splitter', position: pos, label: rawName };
      nodes.push(n);
      indexToNode.set(idx, n);
      totalLeafAndSubNodes++;
      return;
    }
    if (lower === 'merger' || lower.includes('merger')) {
      const n: FactoryNode = { id, kind: 'merger', position: pos, label: rawName };
      nodes.push(n);
      indexToNode.set(idx, n);
      totalLeafAndSubNodes++;
      return;
    }

    // 4. Notes / Comments
    if (
      lower === 'note' ||
      lower === 'comment' ||
      lower === 'text' ||
      (entry.Text !== undefined && !findItem(rawName) && !findRecipe(rawName))
    ) {
      const n: FactoryNode = {
        id,
        kind: 'note',
        position: pos,
        title: rawName || 'Modeler Note',
        text: String(entry.Text ?? entry.Comment ?? ''),
        color: 'amber',
      };
      nodes.push(n);
      indexToNode.set(idx, n);
      totalLeafAndSubNodes++;
      return;
    }

    // 5. Raw Resource Source (no Inputs + matches an Item, unless explicit machine fields or parent Outpost input indicate a Recipe Machine)
    const matchedItem = findItem(rawName);
    const matchedRecipe = findRecipe(rawName);
    const hasExplicitMachineFields =
      entry.Machines !== undefined ||
      entry.Count !== undefined ||
      entry.MachineCount !== undefined ||
      entry.Clock !== undefined ||
      entry.Overclock !== undefined ||
      entry.ClockSpeed !== undefined ||
      entry.Sloops !== undefined ||
      entry.Somersloops !== undefined;
    const isOutpostSuppliedRecipe =
      depth > 0 &&
      Boolean(
        matchedRecipe &&
          matchedRecipe.inputs.some((inp) => parentSuppliedItemIds.has(inp.itemId))
      );

    if (
      !hasAnyInputs(entry.Inputs) &&
      matchedItem &&
      !(matchedRecipe && (hasExplicitMachineFields || isOutpostSuppliedRecipe))
    ) {
      const maxVal = parseNumeric(entry.Max);
      const srcNode: SourceNode = {
        id,
        kind: 'source',
        position: pos,
        itemId: matchedItem.id,
        ratePerMin: maxVal !== null ? Math.max(0, maxVal) : matchedItem.form === 'solid' ? 120 : 300,
        ...(maxVal !== null ? { locked: true, autoSupply: false } : { autoSupply: true }),
      };
      nodes.push(srcNode);
      indexToNode.set(idx, srcNode);
      totalLeafAndSubNodes++;
      return;
    }

    // 6. Production / Power / Extraction Recipe Machine
    if (matchedRecipe) {
      const machine = profile.machines[matchedRecipe.machineId];
      const rawClock =
        parseNumeric(entry.Clock) ??
        parseNumeric(entry.Overclock) ??
        parseNumeric(entry.ClockSpeed);
      const overclock =
        rawClock !== null
          ? clampOverclock(rawClock > 2.5 ? rawClock / 100 : rawClock)
          : 1.0;

      const rawCount =
        parseNumeric(entry.Machines) ??
        parseNumeric(entry.Count) ??
        parseNumeric(entry.MachineCount);

      const rawSloops = parseNumeric(entry.Sloops) ?? parseNumeric(entry.Somersloops) ?? 0;
      const maxSloops = machine?.somersloopSlots ?? 0;
      const somersloops = Math.max(0, Math.min(maxSloops, Math.floor(rawSloops)));

      const machineNode: MachineNode = {
        id,
        kind: 'machine',
        position: pos,
        recipeId: matchedRecipe.id,
        machineCount: rawCount !== null && rawCount > 0 ? rawCount : 1,
        overclock,
        somersloops,
        // Satisfactory Modeler auto-sizes unconstrained machines unless a fixed machine count is given
        autoScale: rawCount === null || rawCount <= 0,
      };
      nodes.push(machineNode);
      indexToNode.set(idx, machineNode);
      totalLeafAndSubNodes++;
      return;
    }

    // Fallback: if item matched despite having inputs, create a Storage sink; else a Note warning
    if (matchedItem) {
      const sk: SinkNode = {
        id,
        kind: 'sink',
        position: pos,
        label: rawName,
        itemId: matchedItem.id,
        sinkMode: 'storage',
      };
      nodes.push(sk);
      indexToNode.set(idx, sk);
      totalLeafAndSubNodes++;
      return;
    }

    warnings.push(`Unrecognized Modeler node "${rawName || `#${idx}`}" imported as a Note.`);
    const fallbackNote: FactoryNode = {
      id,
      kind: 'note',
      position: pos,
      title: rawName || `Modeler Node #${idx}`,
      text: `Not found in profile "${profile.name}".`,
      color: 'rose',
    };
    nodes.push(fallbackNote);
    indexToNode.set(idx, fallbackNote);
    totalLeafAndSubNodes++;
  });

  // Pass 2: Wire Inputs -> Edges (with sequential output port indexing for Splitters / Priority Splitters)
  let edgeSeq = 0;
  const outPortCountByNode = new Map<string, number>();

  const resolveSourceHandle = (
    srcNode: FactoryNode,
    itemId: string
  ): { handle?: string; priority?: 'primary' | 'secondary'; setPriorityEdgeOnSource?: boolean } => {
    if (srcNode.kind === 'source') return { handle: 'out-source' };
    if (srcNode.kind === 'machine') return { handle: `out-${itemId}` };
    if (srcNode.kind === 'subgraph') {
      const port = srcNode.outputPorts.find((p) => p.itemId === itemId) ?? srcNode.outputPorts[0];
      return { handle: port?.id };
    }
    if (srcNode.kind === 'priority_splitter') {
      const outIdx = outPortCountByNode.get(srcNode.id) ?? 0;
      outPortCountByNode.set(srcNode.id, outIdx + 1);
      return outIdx === 0
        ? { handle: 'out-priority', priority: 'primary', setPriorityEdgeOnSource: true }
        : { handle: 'out-overflow', priority: 'secondary' };
    }
    if (srcNode.kind === 'splitter' || srcNode.kind === 'rate_splitter') {
      const outIdx = outPortCountByNode.get(srcNode.id) ?? 0;
      outPortCountByNode.set(srcNode.id, outIdx + 1);
      return { handle: `out-${Math.min(2, outIdx)}` };
    }
    if (srcNode.kind === 'merger' || srcNode.kind === 'priority_merger') {
      return { handle: 'out-0' };
    }
    return {};
  };

  const resolveTargetHandle = (
    tgtNode: FactoryNode,
    itemId: string,
    portIdx: number
  ): { handle?: string; priority?: 'primary' | 'secondary'; setPriorityEdgeOnTarget?: boolean } => {
    if (tgtNode.kind === 'machine') return { handle: `in-${itemId}` };
    if (tgtNode.kind === 'sink') return { handle: 'in-sink' };
    if (tgtNode.kind === 'subgraph') {
      const port = tgtNode.inputPorts.find((p) => p.itemId === itemId) ?? tgtNode.inputPorts[0];
      return { handle: port?.id };
    }
    if (tgtNode.kind === 'priority_merger') {
      return portIdx === 0
        ? { handle: 'in-priority', priority: 'primary', setPriorityEdgeOnTarget: true }
        : { handle: 'in-secondary', priority: 'secondary' };
    }
    if (tgtNode.kind === 'merger') return { handle: `in-${Math.min(2, portIdx)}` };
    if (
      tgtNode.kind === 'splitter' ||
      tgtNode.kind === 'priority_splitter' ||
      tgtNode.kind === 'rate_splitter'
    ) {
      return { handle: 'in-0' };
    }
    return {};
  };

  const inferItemFromSource = (srcNode: FactoryNode): string | null => {
    if (srcNode.kind === 'source') return srcNode.itemId;
    if (srcNode.kind === 'machine') {
      return profile.recipes[srcNode.recipeId]?.outputs[0]?.itemId ?? null;
    }
    if (srcNode.kind === 'subgraph') {
      return srcNode.outputPorts[0]?.itemId ?? null;
    }
    const incoming = edges.find((e) => e.target === srcNode.id);
    if (incoming) return incoming.itemId;
    return null;
  };

  const addConnection = (
    srcIdx: number,
    tgtIdx: number,
    itemNameHint: string | null,
    portIdx: number
  ) => {
    const srcNode = indexToNode.get(srcIdx);
    const tgtNode = indexToNode.get(tgtIdx);
    if (!srcNode || !tgtNode || srcNode.kind === 'note' || tgtNode.kind === 'note') return;

    let itemId = itemNameHint ? findItem(itemNameHint)?.id ?? null : null;
    if (!itemId) {
      itemId = inferItemFromSource(srcNode);
    }
    if (!itemId) {
      warnings.push(
        `Could not resolve item "${itemNameHint ?? 'unknown'}" on edge ${srcIdx} -> ${tgtIdx}.`
      );
      return;
    }

    const edgeId = `${prefix}_e${edgeSeq++}`;
    const srcResolved = resolveSourceHandle(srcNode, itemId);
    const tgtResolved = resolveTargetHandle(tgtNode, itemId, portIdx);

    if (srcResolved.setPriorityEdgeOnSource && srcNode.kind === 'priority_splitter') {
      (srcNode as PrioritySplitterNode).priorityEdgeId = edgeId;
    }
    if (tgtResolved.setPriorityEdgeOnTarget && tgtNode.kind === 'priority_merger') {
      (tgtNode as PriorityMergerNode).priorityEdgeId = edgeId;
    }

    const priority = tgtResolved.priority ?? srcResolved.priority;
    edges.push({
      id: edgeId,
      source: srcNode.id,
      target: tgtNode.id,
      sourceHandle: srcResolved.handle,
      targetHandle: tgtResolved.handle,
      itemId,
      ...(priority ? { priority } : {}),
    });
    totalEdges++;
  };

  entries.forEach((entry, tgtIdx) => {
    const inputs = entry.Inputs;
    if (!inputs) return;

    if (Array.isArray(inputs)) {
      // Array-style inputs, e.g. AWESOME Sink: Inputs: [ [ [3, "Iron Rod"] ] ]
      inputs.forEach((portEntry, portIdx) => {
        if (typeof portEntry === 'number') {
          addConnection(portEntry, tgtIdx, null, portIdx);
          return;
        }
        if (!Array.isArray(portEntry)) return;

        // Could be [srcIdx, "Item Name"] directly OR [[srcIdx, "Item Name"], ...]
        if (typeof portEntry[0] === 'number') {
          const itemHint = typeof portEntry[1] === 'string' ? portEntry[1] : null;
          addConnection(portEntry[0], tgtIdx, itemHint, portIdx);
        } else {
          for (const conn of portEntry) {
            if (typeof conn === 'number') {
              addConnection(conn, tgtIdx, null, portIdx);
            } else if (Array.isArray(conn) && typeof conn[0] === 'number') {
              const itemHint = typeof conn[1] === 'string' ? conn[1] : null;
              addConnection(conn[0], tgtIdx, itemHint, portIdx);
            }
          }
        }
      });
    } else if (typeof inputs === 'object') {
      // Map-style inputs, e.g. Machine: Inputs: { "Iron Ore": [2], "Limestone": [0] }
      let portIdx = 0;
      for (const [itemName, sources] of Object.entries(inputs)) {
        if (!Array.isArray(sources)) continue;
        for (const srcRef of sources) {
          if (typeof srcRef === 'number') {
            addConnection(srcRef, tgtIdx, itemName, portIdx);
          } else if (Array.isArray(srcRef) && typeof srcRef[0] === 'number') {
            const explicitItem = typeof srcRef[1] === 'string' ? srcRef[1] : itemName;
            addConnection(srcRef[0], tgtIdx, explicitItem, portIdx);
          }
        }
        portIdx++;
      }
    }
  });

  // Normalize graph coordinates so top-left sits nicely near (60, 60)
  if (nodes.length > 0) {
    const minX = Math.min(...nodes.map((n) => n.position.x));
    const minY = Math.min(...nodes.map((n) => n.position.y));
    const shiftX = 60 - minX;
    const shiftY = 60 - minY;
    for (const n of nodes) {
      n.position = {
        x: Math.round(n.position.x + shiftX),
        y: Math.round(n.position.y + shiftY),
      };
    }
  }

  return { graph: { nodes, edges }, totalLeafAndSubNodes, totalEdges };
}

/**
 * Converts a Satisfactory Modeler (.sfmd) save file into a Satisfactory Forge FactoryGraph
 * normalized against the active ModProfile (works across Vanilla, SF+, PEP, and FantisFactory via aliases).
 */
export function parseSfmdToFactoryGraph(
  doc: SfmdDocument,
  profile: ModProfile
): SfmdImportResult {
  const lookups = buildLookupTables(profile);
  const warnings: string[] = [];
  const prefix = `sfmd_${Date.now().toString(36)}`;
  const parsed = parseSfmdScope(doc.Data, profile, lookups, prefix, warnings, 0);

  let suggestedConnectionStyle: ConnectionStyle | undefined;
  if (typeof doc.Path === 'string') {
    const p = doc.Path.toLowerCase();
    if (p.includes('curve')) suggestedConnectionStyle = 'curved';
    else if (p.includes('avoid')) suggestedConnectionStyle = 'avoidance';
    else if (p.includes('angle') || p.includes('straight') || p.includes('right')) {
      suggestedConnectionStyle = 'angled';
    }
  }

  // Extract optional Satisfactory 1.2 Game Rules multipliers if saved in the .sfmd document
  const partsMult = parseNumeric(doc.InputMultiplier ?? doc.PartsCostMultiplier);
  const powerMult = parseNumeric(doc.PowerMultiplier ?? doc.PowerCostMultiplier);
  const spaceMult = parseNumeric(doc.SpaceElevatorMultiplier ?? doc.SpacePartsCostMultiplier);
  const suggestedGameRules: Partial<GameRulesSettings> = {};
  if (partsMult !== null && partsMult > 0) suggestedGameRules.partsCostMultiplier = partsMult;
  if (powerMult !== null && powerMult > 0) suggestedGameRules.powerCostMultiplier = powerMult;
  if (spaceMult !== null && spaceMult > 0) suggestedGameRules.spacePartsCostMultiplier = spaceMult;
  if (typeof doc.NoPower === 'boolean') suggestedGameRules.noPower = doc.NoPower;
  if (typeof doc.NoFuelCost === 'boolean') suggestedGameRules.noFuelCost = doc.NoFuelCost;
  if (typeof doc.NoBuildCost === 'boolean') suggestedGameRules.noBuildCost = doc.NoBuildCost;
  const hasSuggestedRules = Object.keys(suggestedGameRules).length > 0;

  let suggestedGridSize: number | undefined;
  const rawGridX = parseNumeric(doc.BuildingGridX);
  if (doc.UseBuildingGrid && rawGridX !== null && rawGridX >= 20) {
    suggestedGridSize = Math.max(20, Math.min(320, Math.round(rawGridX)));
  }

  return {
    graph: parsed.graph,
    warnings,
    importedNodeCount: parsed.totalLeafAndSubNodes,
    importedEdgeCount: parsed.totalEdges,
    suggestedConnectionStyle,
    ...(suggestedGridSize !== undefined ? { suggestedGridSize } : {}),
    ...(hasSuggestedRules ? { suggestedGameRules } : {}),
  };
}
