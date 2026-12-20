import type {
  ConduitLengthEntry,
  PhysicalBomSummary,
  PhysicalFactoryLayout,
} from '../types';
import { FOUNDATION_M } from './constants';
import type { CompileContext, ExtraMachineCount } from './context';
import { countConduitCrossings } from './crossings';

/** Minimal 4x4-foundation layout returned when the active scope has no buildings. */
export function buildEmptyLayout(ctx: CompileContext): PhysicalFactoryLayout {
  const { maxBeltTier, maxPipeTier, warnings } = ctx;
  warnings.push({
    id: 'warn_empty',
    code: 'EMPTY_GRAPH',
    severity: 'info',
    message: 'No buildings in the active factory scope. Add machines in Flow View or run Auto-Expand.',
  });
  return {
    foundationSizeM: FOUNDATION_M,
    widthM: FOUNDATION_M * 4,
    heightM: FOUNDATION_M * 4,
    maxBeltTierId: maxBeltTier.id,
    maxBeltTierName: maxBeltTier.name,
    maxBeltRatePerMin: maxBeltTier.ratePerMin,
    maxPipeTierId: maxPipeTier.id,
    maxPipeTierName: maxPipeTier.name,
    maxPipeRatePerMin: maxPipeTier.ratePerMin,
    machines: [],
    logistics: [],
    conduits: [],
    bankBanners: [],
    warnings,
    bom: {
      foundationsX: 4,
      foundationsY: 4,
      totalFoundations: 16,
      fullScaleFoundations: 16,
      machines: [],
      splitters: 0,
      mergers: 0,
      prioritySplitters: 0,
      priorityMergers: 0,
      rateSplitters: 0,
      pipeJunctions: 0,
      beltMetersByTier: [],
      pipeMetersByTier: [],
      totalBeltMeters: 0,
      totalPipeMeters: 0,
      conduitCrossings: 0,
      beltCrossings: 0,
    },
    stageCount: 0,
    isCompactSummary: false,
    totalPhysicalMachines: 0,
    summarizedBankCount: 0,
  };
}

/** Compute tight world bounds snapped to exact 8m x 8m Foundations (+1 foundation margin). */
function measureFoundationGrid(ctx: CompileContext): { foundationsX: number; foundationsY: number } {
  let maxX = FOUNDATION_M * 4;
  let maxY = FOUNDATION_M * 4;
  for (const m of ctx.placedMachines) {
    maxX = Math.max(maxX, m.x + m.widthM);
    maxY = Math.max(maxY, m.y + m.heightM);
  }
  for (const l of ctx.placedLogistics) {
    maxX = Math.max(maxX, l.x + l.widthM);
    maxY = Math.max(maxY, l.y + l.heightM);
  }
  for (const c of ctx.conduits) {
    for (const p of c.points) {
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
  }

  const foundationsX = Math.max(4, Math.ceil((maxX + FOUNDATION_M) / FOUNDATION_M));
  const foundationsY = Math.max(4, Math.ceil((maxY + FOUNDATION_M) / FOUNDATION_M));
  return { foundationsX, foundationsY };
}

/**
 * Assemble Physical BOM Summary (including full 1:1 totals for any summarized mega-factory banks!).
 */
function buildBom(
  ctx: CompileContext,
  foundationsX: number,
  foundationsY: number
): PhysicalBomSummary {
  const { placedMachines, placedLogistics, conduits, extras } = ctx;
  const machCounts = new Map<string, ExtraMachineCount>();
  for (const pm of placedMachines) {
    const prev = machCounts.get(pm.machineId);
    if (prev) prev.count++;
    else machCounts.set(pm.machineId, { machineId: pm.machineId, name: pm.machineName, icon: pm.icon, count: 1 });
  }
  for (const extra of extras.machCounts.values()) {
    const prev = machCounts.get(extra.machineId);
    if (prev) prev.count += extra.count;
    else machCounts.set(extra.machineId, { ...extra });
  }

  let splitters = extras.splitters;
  let mergers = extras.mergers;
  let prioritySplitters = 0;
  let priorityMergers = 0;
  let rateSplitters = 0;
  let pipeJunctions = extras.pipeJunctions;
  for (const l of placedLogistics) {
    if (l.kind === 'splitter') splitters++;
    else if (l.kind === 'merger') mergers++;
    else if (l.kind === 'priority_splitter') prioritySplitters++;
    else if (l.kind === 'priority_merger') priorityMergers++;
    else if (l.kind === 'rate_splitter') rateSplitters++;
    else if (l.kind === 'pipe_junction') pipeJunctions++;
  }

  const beltMap = new Map<string, ConduitLengthEntry>();
  const pipeMap = new Map<string, ConduitLengthEntry>();
  let totalBeltMeters = extras.beltMeters;
  let totalPipeMeters = extras.pipeMeters;

  for (const c of conduits) {
    const map = c.form === 'solid' ? beltMap : pipeMap;
    if (c.form === 'solid') totalBeltMeters += c.lengthM;
    else totalPipeMeters += c.lengthM;

    const prev = map.get(c.tierId);
    if (prev) {
      prev.meters += c.lengthM;
      prev.segmentCount++;
    } else {
      map.set(c.tierId, {
        tierId: c.tierId,
        tierName: c.tierName,
        tierIndex: c.tierIndex,
        meters: c.lengthM,
        segmentCount: 1,
      });
    }
  }
  for (const ex of extras.beltMap.values()) {
    const prev = beltMap.get(ex.tierId);
    if (prev) {
      prev.meters += ex.meters;
      prev.segmentCount += ex.segmentCount;
    } else {
      beltMap.set(ex.tierId, { ...ex });
    }
  }
  for (const ex of extras.pipeMap.values()) {
    const prev = pipeMap.get(ex.tierId);
    if (prev) {
      prev.meters += ex.meters;
      prev.segmentCount += ex.segmentCount;
    } else {
      pipeMap.set(ex.tierId, { ...ex });
    }
  }

  const drawnFoundations = foundationsX * foundationsY;
  const fullScaleFoundations =
    drawnFoundations + Math.ceil(extras.fullScaleAreaM2 / (FOUNDATION_M * FOUNDATION_M));
  const { beltCrossings, conduitCrossings } = countConduitCrossings(conduits);

  return {
    foundationsX,
    foundationsY,
    totalFoundations: drawnFoundations,
    fullScaleFoundations,
    machines: Array.from(machCounts.values()).sort((a, b) => b.count - a.count),
    splitters,
    mergers,
    prioritySplitters,
    priorityMergers,
    rateSplitters,
    pipeJunctions,
    beltMetersByTier: Array.from(beltMap.values()).sort((a, b) => a.tierIndex - b.tierIndex),
    pipeMetersByTier: Array.from(pipeMap.values()).sort((a, b) => a.tierIndex - b.tierIndex),
    totalBeltMeters: Math.round(totalBeltMeters),
    totalPipeMeters: Math.round(totalPipeMeters),
    conduitCrossings,
    beltCrossings,
  };
}

/** Final assembly: foundation grid, BOM and the complete PhysicalFactoryLayout result. */
export function assembleLayout(
  ctx: CompileContext,
  summary: { stageCount: number; totalPhysicalMachines: number; summarizedBankCount: number }
): PhysicalFactoryLayout {
  const { maxBeltTier, maxPipeTier } = ctx;
  const { foundationsX, foundationsY } = measureFoundationGrid(ctx);
  const widthM = foundationsX * FOUNDATION_M;
  const heightM = foundationsY * FOUNDATION_M;
  const bom = buildBom(ctx, foundationsX, foundationsY);

  return {
    foundationSizeM: FOUNDATION_M,
    widthM,
    heightM,
    maxBeltTierId: maxBeltTier.id,
    maxBeltTierName: maxBeltTier.name,
    maxBeltRatePerMin: maxBeltTier.ratePerMin,
    maxPipeTierId: maxPipeTier.id,
    maxPipeTierName: maxPipeTier.name,
    maxPipeRatePerMin: maxPipeTier.ratePerMin,
    machines: ctx.placedMachines,
    logistics: ctx.placedLogistics,
    conduits: ctx.conduits,
    bankBanners: ctx.bankBanners,
    warnings: ctx.warnings,
    bom,
    stageCount: summary.stageCount,
    isCompactSummary: summary.summarizedBankCount > 0,
    totalPhysicalMachines: summary.totalPhysicalMachines,
    summarizedBankCount: summary.summarizedBankCount,
  };
}
