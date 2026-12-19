import {
  getNodePurityMultiplier,
  type MachineNode,
  type ResourceNodePurity,
} from '../types/graph';
import type { ProfileMachine, ProfileRecipe } from '../types/profile';

export const MIN_OVERCLOCK = 0.01;
export const MAX_OVERCLOCK = 2.5;

export function getRecipeOutputRatePerMachineAt100(
  recipe: ProfileRecipe,
  machine: ProfileMachine | undefined,
  itemId: string,
  somersloops: number,
  purity?: ResourceNodePurity
): number {
  const out = recipe.outputs.find((o) => o.itemId === itemId);
  if (!out || recipe.durationSec <= 0) return 0;
  const slots = Math.max(0, machine?.somersloopSlots ?? 0);
  const inserted = Math.max(0, Math.min(slots, Math.floor(somersloops || 0)));
  const sloopOutMult = slots > 0 ? 1 + inserted / slots : 1;
  const purityMult = getNodePurityMultiplier({ purity }, machine);
  return (out.amount / recipe.durationSec) * 60 * sloopOutMult * purityMult;
}

/**
 * Given a desired total output rate/min for a specific output item on a MachineNode,
 * calculates the exact overclock (clamped 1%..250%).
 * If the desired rate exceeds 250% on the current machineCount and `autoScaleMachines` is true,
 * scales machineCount up to the minimum integer machines needed and distributes the overclock evenly.
 */
export function computeOverclockForTargetOutput(
  node: MachineNode,
  recipe: ProfileRecipe,
  machine: ProfileMachine | undefined,
  outputItemId: string,
  targetRatePerMin: number,
  autoScaleMachines = true
): { machineCount: number; overclock: number } {
  const base100 = getRecipeOutputRatePerMachineAt100(
    recipe,
    machine,
    outputItemId,
    node.somersloops,
    node.purity
  );
  if (base100 <= 0 || !Number.isFinite(targetRatePerMin) || targetRatePerMin <= 0) {
    return { machineCount: node.machineCount, overclock: node.overclock };
  }

  let count = Math.max(0.1, node.machineCount || 1);
  let oc = targetRatePerMin / (base100 * count);

  if (oc > MAX_OVERCLOCK && autoScaleMachines) {
    count = Math.max(1, Math.ceil(targetRatePerMin / (base100 * MAX_OVERCLOCK) - 1e-9));
    oc = targetRatePerMin / (base100 * count);
  }

  const clampedOc = Math.max(MIN_OVERCLOCK, Math.min(MAX_OVERCLOCK, oc));
  // Preserve 6 decimal places so rational rates like 133.3333% solve cleanly
  const roundedOc = Math.round(clampedOc * 1_000_000) / 1_000_000;
  return { machineCount: count, overclock: roundedOc };
}

/**
 * Keeps clock speed at 100% (1.0) and sets machineCount to match the exact target output rate.
 */
export function computeMachinesAt100ForTargetOutput(
  node: MachineNode,
  recipe: ProfileRecipe,
  machine: ProfileMachine | undefined,
  outputItemId: string,
  targetRatePerMin: number
): { machineCount: number; overclock: number } {
  const base100 = getRecipeOutputRatePerMachineAt100(
    recipe,
    machine,
    outputItemId,
    node.somersloops,
    node.purity
  );
  if (base100 <= 0 || !Number.isFinite(targetRatePerMin) || targetRatePerMin <= 0) {
    return { machineCount: node.machineCount, overclock: node.overclock };
  }
  const exactCount = Math.max(0.01, Math.round((targetRatePerMin / base100) * 10000) / 10000);
  return { machineCount: exactCount, overclock: 1.0 };
}

/**
 * Rounds fractional machineCount up to whole physical machines and underclocks them evenly
 * to keep the exact same total throughput at lower total MW (via overclock^1.3219).
 * Example: 2.4× @ 100% -> 3× @ 80%.
 */
export function roundUpAndUnderclock(
  machineCount: number,
  overclock: number
): { machineCount: number; overclock: number } {
  const totalSpeed = Math.max(0.01, (machineCount || 1) * (overclock || 1));
  const minMachinesAt100 = Math.max(1, Math.ceil(totalSpeed - 1e-6));
  const newOc = Math.max(
    MIN_OVERCLOCK,
    Math.min(MAX_OVERCLOCK, totalSpeed / minMachinesAt100)
  );
  return {
    machineCount: minMachinesAt100,
    overclock: Math.round(newOc * 1_000_000) / 1_000_000,
  };
}

/**
 * Satisfactory Power Shard count required per machine at a given overclock multiplier.
 */
export function powerShardsPerMachine(overclock: number): number {
  if (overclock <= 1.0 + 1e-6) return 0;
  if (overclock <= 1.5 + 1e-6) return 1;
  if (overclock <= 2.0 + 1e-6) return 2;
  return 3;
}

