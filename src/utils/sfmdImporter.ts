import type {
  FactoryEdge,
  FactoryGraph,
  FactoryNode,
  MachineNode,
  SinkNode,
  SourceNode,
} from '../types/graph';
import {
  profileSupportsRateSplitter,
  type ModProfile,
  type ProfileItem,
  type ProfileRecipe,
} from '../types/profile';
import type { ConnectionStyle } from '../store/factoryStore';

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
  Data: SfmdNodeEntry[];
  [key: string]: unknown;
}

export interface SfmdImportResult {
  graph: FactoryGraph;
  warnings: string[];
  importedNodeCount: number;
  importedEdgeCount: number;
  suggestedConnectionStyle?: ConnectionStyle;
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

/**
 * Converts a Satisfactory Modeler (.sfmd) save file into a Satisfactory Forge FactoryGraph
 * normalized against the active ModProfile (works across Vanilla, SF+, PEP, and FantisFactory via aliases).
 */
export function parseSfmdToFactoryGraph(
  doc: SfmdDocument,
  profile: ModProfile
): SfmdImportResult {
  const { findItem, findRecipe } = buildLookupTables(profile);
  const warnings: string[] = [];
  const nodes: FactoryNode[] = [];
  const edges: FactoryEdge[] = [];

  const indexToNode = new Map<number, FactoryNode>();
  const prefix = `sfmd_${Date.now().toString(36)}`;
  const allowRateSplitter = profileSupportsRateSplitter(profile);

  // Scale Modeler coordinates slightly so larger Forge machine cards have comfortable spacing
  const X_SCALE = 1.45;
  const Y_SCALE = 1.35;

  // Pass 1: Create nodes for each Data[i]
  doc.Data.forEach((entry, idx) => {
    const rawName = (entry.Name ?? '').trim();
    const lower = rawName.toLowerCase();
    const pos = {
      x: Math.round((Number(entry.X) || 0) * X_SCALE),
      y: Math.round((Number(entry.Y) || 0) * Y_SCALE),
    };
    const id = `${prefix}_n${idx}`;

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
      return;
    }
    if (lower === 'splitter' || lower.includes('splitter')) {
      const n: FactoryNode = { id, kind: 'splitter', position: pos, label: rawName };
      nodes.push(n);
      indexToNode.set(idx, n);
      return;
    }
    if (lower === 'merger' || lower.includes('merger')) {
      const n: FactoryNode = { id, kind: 'merger', position: pos, label: rawName };
      nodes.push(n);
      indexToNode.set(idx, n);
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
      return;
    }

    // 5. Raw Resource Source (no Inputs + matches an Item in the active ModProfile)
    const matchedItem = findItem(rawName);
    const matchedRecipe = findRecipe(rawName);

    if (!hasAnyInputs(entry.Inputs) && matchedItem) {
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
          ? Math.max(0.01, Math.min(2.5, rawClock > 2.5 ? rawClock / 100 : rawClock))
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
  });

  // Pass 2: Wire Inputs -> Edges
  let edgeSeq = 0;
  const resolveSourceHandle = (srcNode: FactoryNode, itemId: string): string | undefined => {
    if (srcNode.kind === 'source') return 'out-source';
    if (srcNode.kind === 'machine') return `out-${itemId}`;
    if (srcNode.kind === 'priority_splitter') return 'out-priority';
    if (srcNode.kind === 'splitter' || srcNode.kind === 'rate_splitter' || srcNode.kind === 'merger' || srcNode.kind === 'priority_merger') {
      return 'out-0';
    }
    return undefined;
  };

  const resolveTargetHandle = (
    tgtNode: FactoryNode,
    itemId: string,
    portIdx: number
  ): { handle?: string; priority?: 'primary' | 'secondary' } => {
    if (tgtNode.kind === 'machine') return { handle: `in-${itemId}` };
    if (tgtNode.kind === 'sink') return { handle: 'in-sink' };
    if (tgtNode.kind === 'priority_merger') {
      return portIdx === 0
        ? { handle: 'in-priority', priority: 'primary' }
        : { handle: 'in-secondary', priority: 'secondary' };
    }
    if (tgtNode.kind === 'merger') return { handle: `in-${Math.min(2, portIdx)}` };
    if (tgtNode.kind === 'splitter' || tgtNode.kind === 'priority_splitter' || tgtNode.kind === 'rate_splitter') {
      return { handle: 'in-0' };
    }
    return {};
  };

  const inferItemFromSource = (srcNode: FactoryNode): string | null => {
    if (srcNode.kind === 'source') return srcNode.itemId;
    if (srcNode.kind === 'machine') {
      return profile.recipes[srcNode.recipeId]?.outputs[0]?.itemId ?? null;
    }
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
      warnings.push(`Could not resolve item "${itemNameHint ?? 'unknown'}" on edge ${srcIdx} -> ${tgtIdx}.`);
      return;
    }

    const { handle: targetHandle, priority } = resolveTargetHandle(tgtNode, itemId, portIdx);
    edges.push({
      id: `${prefix}_e${edgeSeq++}`,
      source: srcNode.id,
      target: tgtNode.id,
      sourceHandle: resolveSourceHandle(srcNode, itemId),
      targetHandle,
      itemId,
      ...(priority ? { priority } : {}),
    });
  };

  doc.Data.forEach((entry, tgtIdx) => {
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

  let suggestedConnectionStyle: ConnectionStyle | undefined;
  if (typeof doc.Path === 'string') {
    const p = doc.Path.toLowerCase();
    if (p.includes('curve')) suggestedConnectionStyle = 'curved';
    else if (p.includes('avoid')) suggestedConnectionStyle = 'avoidance';
    else if (p.includes('angle') || p.includes('straight') || p.includes('right')) {
      suggestedConnectionStyle = 'angled';
    }
  }

  return {
    graph: { nodes, edges },
    warnings,
    importedNodeCount: nodes.length,
    importedEdgeCount: edges.length,
    suggestedConnectionStyle,
  };
}
