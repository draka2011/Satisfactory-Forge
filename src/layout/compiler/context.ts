import type { ItemForm, LogisticsTier, ModProfile } from '../../types/profile';
import type { SolverResult } from '../../types/solver';
import type { PlannerConstraints } from '../../types/plannerConstraints';
import type {
  BankSummaryBanner,
  ConduitLengthEntry,
  LayoutOptions,
  LayoutWarning,
  PlacedLogistics,
  PlacedMachine,
  RoutedConduit,
} from '../types';
import { EPS } from './constants';
import { pickConduitTier, polylineLength, simplifyPts } from './conduitGeometry';

export interface ExtraMachineCount {
  machineId: string;
  name: string;
  icon: string;
  count: number;
}

/** Exact 1:1 BOM multipliers for summarized mega-factory lanes & trunks (not drawn, but counted). */
export interface BomExtras {
  machCounts: Map<string, ExtraMachineCount>;
  splitters: number;
  mergers: number;
  pipeJunctions: number;
  beltMap: Map<string, ConduitLengthEntry>;
  pipeMap: Map<string, ConduitLengthEntry>;
  beltMeters: number;
  pipeMeters: number;
  fullScaleAreaM2: number;
}

/**
 * Shared mutable state threaded through every compiler pass: inputs, resolved tier caps,
 * emitted primitives (machines / logistics / conduits / banners / warnings), id sequences
 * and hidden-BOM accumulators.
 */
export interface CompileContext {
  profile: ModProfile;
  solverResult: SolverResult | null;
  options: LayoutOptions;
  constraints: PlannerConstraints | undefined;
  maxBeltTier: LogisticsTier;
  maxBeltIdx: number;
  maxPipeTier: LogisticsTier;
  maxPipeIdx: number;

  warnings: LayoutWarning[];
  placedMachines: PlacedMachine[];
  placedLogistics: PlacedLogistics[];
  conduits: RoutedConduit[];
  bankBanners: BankSummaryBanner[];

  logSeq: number;
  condSeq: number;
  extras: BomExtras;
}

export function createCompileContext(init: {
  profile: ModProfile;
  solverResult: SolverResult | null;
  options: LayoutOptions;
  constraints: PlannerConstraints | undefined;
  maxBeltTier: LogisticsTier;
  maxBeltIdx: number;
  maxPipeTier: LogisticsTier;
  maxPipeIdx: number;
}): CompileContext {
  return {
    ...init,
    warnings: [],
    placedMachines: [],
    placedLogistics: [],
    conduits: [],
    bankBanners: [],
    logSeq: 1,
    condSeq: 1,
    extras: {
      machCounts: new Map(),
      splitters: 0,
      mergers: 0,
      pipeJunctions: 0,
      beltMap: new Map(),
      pipeMap: new Map(),
      beltMeters: 0,
      pipeMeters: 0,
      fullScaleAreaM2: 0,
    },
  };
}

/** Allocates the next sequential synthesized logistics id (`log_N`). */
export function nextLogisticsId(ctx: CompileContext): string {
  return `log_${ctx.logSeq++}`;
}

/** Emits a synthesized (balancer / manifold) logistics building with a fresh sequential id. */
export function addSynthLogistics(ctx: CompileContext, l: Omit<PlacedLogistics, 'id'>): void {
  ctx.placedLogistics.push({ id: nextLogisticsId(ctx), ...l });
}

export function addExtraConduitMeters(
  ctx: CompileContext,
  form: ItemForm,
  tier: LogisticsTier,
  tierIndex: number,
  meters: number,
  segCount: number
): void {
  if (meters <= EPS) return;
  const ex = ctx.extras;
  const map = form === 'solid' ? ex.beltMap : ex.pipeMap;
  if (form === 'solid') ex.beltMeters += meters;
  else ex.pipeMeters += meters;
  const prev = map.get(tier.id);
  if (prev) {
    prev.meters += meters;
    prev.segmentCount += segCount;
  } else {
    map.set(tier.id, {
      tierId: tier.id,
      tierName: tier.name,
      tierIndex,
      meters,
      segmentCount: segCount,
    });
  }
}

/** Emits a routed belt/pipe polyline, picking its tier and scaling hidden BOM meters by `bomScale`. */
export function pushConduit(
  ctx: CompileContext,
  itemId: string,
  ratePerMin: number,
  rawPoints: Array<{ x: number; y: number }>,
  isLoopback = false,
  bomScale = 1
): void {
  const pts = simplifyPts(rawPoints);
  if (pts.length < 2) return;
  const { profile } = ctx;
  const item = profile.items[itemId];
  const form: ItemForm = item?.form ?? 'solid';
  const picked = pickConduitTier(
    form,
    ratePerMin,
    profile,
    ctx.maxBeltIdx,
    ctx.maxPipeIdx,
    ctx.options.beltTierStrategy
  );
  const lengthM = polylineLength(pts);
  ctx.conduits.push({
    id: `cond_${ctx.condSeq++}`,
    itemId,
    itemName: item?.name ?? itemId,
    form,
    ratePerMin,
    tierId: picked.tier.id,
    tierName: picked.tier.name,
    tierIndex: picked.index,
    tierCapacityPerMin: picked.tier.ratePerMin,
    exceedsMaxTier: picked.exceedsMax,
    isLoopback,
    points: pts,
    lengthM,
  });
  if (bomScale > 1 + 1e-4) {
    addExtraConduitMeters(
      ctx,
      form,
      picked.tier,
      picked.index,
      lengthM * (bomScale - 1),
      Math.max(1, Math.round(bomScale - 1))
    );
  }
}
