import {
  DEFAULT_GAME_RULES,
  type GameRulesSettings,
} from '../types/gameRules';
import type { ModProfile, ProfileMachine, ProfileRecipe } from '../types/profile';

export function sanitizeGameRules(raw?: Partial<GameRulesSettings> | null): GameRulesSettings {
  if (!raw) return { ...DEFAULT_GAME_RULES };
  const clamp = (v: unknown, min: number, max: number, fallback: number): number => {
    if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
    return Math.max(min, Math.min(max, Math.round(v * 1000) / 1000));
  };
  return {
    partsCostMultiplier: clamp(raw.partsCostMultiplier, 0.1, 10, 1),
    powerCostMultiplier: clamp(raw.powerCostMultiplier, 0.05, 20, 1),
    spacePartsCostMultiplier: clamp(raw.spacePartsCostMultiplier, 0.25, 100, 1),
    noPower: Boolean(raw.noPower),
    noFuelCost: Boolean(raw.noFuelCost),
    noBuildCost: Boolean(raw.noBuildCost),
    noUnderclocking: Boolean(raw.noUnderclocking),
    noOverclocking: Boolean(raw.noOverclocking),
    noSomersloops: Boolean(raw.noSomersloops),
  };
}

export function isDefaultGameRules(rules: GameRulesSettings): boolean {
  return (
    Math.abs(rules.partsCostMultiplier - 1) < 1e-4 &&
    Math.abs(rules.powerCostMultiplier - 1) < 1e-4 &&
    Math.abs(rules.spacePartsCostMultiplier - 1) < 1e-4 &&
    !rules.noPower &&
    !rules.noFuelCost &&
    !rules.noBuildCost &&
    !rules.noUnderclocking &&
    !rules.noOverclocking &&
    !rules.noSomersloops
  );
}

/**
 * Scales a single recipe ingredient amount using Satisfactory 1.2's integer rounding:
 * - Solid items round to nearest integer (minimum 1).
 * - Fluids & gases are stored internally in mL (1 m³ = 1000 mL), so round to 0.001 m³ (minimum 0.001).
 */
export function scaleRecipeInputAmount(
  baseAmount: number,
  multiplier: number,
  isSolid: boolean
): number {
  if (Math.abs(multiplier - 1) < 1e-4) return baseAmount;
  if (isSolid) {
    return Math.max(1, Math.round(baseAmount * multiplier));
  }
  return Math.max(0.001, Math.round(baseAmount * multiplier * 1000) / 1000);
}

/**
 * Produces a derived ModProfile with Satisfactory 1.2 Game Modes & Creative rules applied.
 * Because the Solver, Auto-Expand Wizard, Factory Layout Compiler, Palette Catalog, and UI
 * all read from this derived profile, every calculation stays 100% consistent with zero branching.
 */
export function applyGameRulesToProfile(
  baseProfile: ModProfile,
  rawRules: GameRulesSettings
): ModProfile {
  const rules = sanitizeGameRules(rawRules);
  if (isDefaultGameRules(rules)) {
    return baseProfile;
  }

  const powerMult = rules.noPower ? 0 : rules.powerCostMultiplier;
  const scalePower = (v: number | undefined): number | undefined => {
    if (v === undefined) return undefined;
    if (v <= 0) return v;
    return Math.round(v * powerMult * 10000) / 10000;
  };

  // Transform machines: scale power consumption (never powerGeneratedMW), apply No Build Cost & No Somersloops
  const machines: Record<string, ProfileMachine> = {};
  for (const [id, mach] of Object.entries(baseProfile.machines)) {
    machines[id] = {
      ...mach,
      powerMW: mach.powerMW > 0 ? Math.round(mach.powerMW * powerMult * 10000) / 10000 : mach.powerMW,
      ...(mach.powerMinMW !== undefined ? { powerMinMW: scalePower(mach.powerMinMW) } : {}),
      ...(mach.powerMaxMW !== undefined ? { powerMaxMW: scalePower(mach.powerMaxMW) } : {}),
      ...(rules.noBuildCost ? { buildCost: [] } : {}),
      ...(rules.noSomersloops ? { somersloopSlots: 0 } : {}),
    };
  }

  // Transform recipes: scale ingredient inputs (PartsCostMultiplier / NoFuelCost) and recipe variable power
  const recipes: Record<string, ProfileRecipe> = {};
  for (const [id, rec] of Object.entries(baseProfile.recipes)) {
    const mach = baseProfile.machines[rec.machineId];
    const isGenerator =
      (rec.powerGeneratedMW ?? mach?.powerGeneratedMW ?? 0) > 0 ||
      mach?.category === 'power' ||
      mach?.category === 'boiler';

    let nextInputs = rec.inputs;
    if (rules.noFuelCost && isGenerator && rec.inputs.length > 0) {
      nextInputs = [];
    } else if (Math.abs(rules.partsCostMultiplier - 1) >= 1e-4 && rec.inputs.length > 0) {
      nextInputs = rec.inputs.map((inp) => {
        const item = baseProfile.items[inp.itemId];
        const isSolid = (item?.form ?? 'solid') === 'solid';
        return {
          ...inp,
          amount: scaleRecipeInputAmount(inp.amount, rules.partsCostMultiplier, isSolid),
        };
      });
    }

    recipes[id] = {
      ...rec,
      inputs: nextInputs,
      ...(rec.powerMinMW !== undefined ? { powerMinMW: scalePower(rec.powerMinMW) } : {}),
      ...(rec.powerMaxMW !== undefined ? { powerMaxMW: scalePower(rec.powerMaxMW) } : {}),
    };
  }

  return {
    ...baseProfile,
    machines,
    recipes,
    appliedGameRules: rules,
  };
}

/**
 * Formats a concise human-readable badge string summarizing active non-default 1.2 Game Rules,
 * e.g. "Parts 2× · Power 5× · No Fuel". Returns null when all rules are 1× / default.
 */
export function formatActiveGameRulesBadge(rules: GameRulesSettings): string | null {
  const parts: string[] = [];
  if (Math.abs(rules.partsCostMultiplier - 1) >= 1e-4) {
    parts.push(`Parts ${rules.partsCostMultiplier}×`);
  }
  if (rules.noPower) {
    parts.push('No Power');
  } else if (Math.abs(rules.powerCostMultiplier - 1) >= 1e-4) {
    parts.push(`Power ${rules.powerCostMultiplier}×`);
  }
  if (Math.abs(rules.spacePartsCostMultiplier - 1) >= 1e-4) {
    parts.push(`Elevator ${rules.spacePartsCostMultiplier}×`);
  }
  if (rules.noFuelCost) parts.push('No Fuel');
  if (rules.noBuildCost) parts.push('Free Build');
  if (rules.noUnderclocking && rules.noOverclocking) {
    parts.push('Strict 100%');
  } else {
    if (rules.noUnderclocking) parts.push('No Underclock');
    if (rules.noOverclocking) parts.push('No Overclock');
  }
  if (rules.noSomersloops) parts.push('No Sloops');
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** Vanilla Satisfactory 1.0/1.2 Project Assembly Phase quotas (base 1x amounts). */
export const VANILLA_SPACE_ELEVATOR_PHASES: Array<{
  phase: number;
  label: string;
  parts: Array<{ name: string; amount: number }>;
}> = [
  {
    phase: 1,
    label: 'Phase 1',
    parts: [{ name: 'Smart Plating', amount: 50 }],
  },
  {
    phase: 2,
    label: 'Phase 2',
    parts: [
      { name: 'Smart Plating', amount: 1000 },
      { name: 'Versatile Framework', amount: 1000 },
      { name: 'Automated Wiring', amount: 100 },
    ],
  },
  {
    phase: 3,
    label: 'Phase 3',
    parts: [
      { name: 'Versatile Framework', amount: 2500 },
      { name: 'Modular Engine', amount: 500 },
      { name: 'Adaptive Control Unit', amount: 100 },
    ],
  },
  {
    phase: 4,
    label: 'Phase 4',
    parts: [
      { name: 'Assembly Director System', amount: 500 },
      { name: 'Magnetic Field Generator', amount: 500 },
      { name: 'Thermal Propulsion Rocket', amount: 250 },
      { name: 'Nuclear Pasta', amount: 100 },
    ],
  },
  {
    phase: 5,
    label: 'Phase 5',
    parts: [
      { name: 'Nuclear Pasta', amount: 1000 },
      { name: 'Biochemical Sculptor', amount: 1000 },
      { name: 'AI Expansion Server', amount: 256 },
      { name: 'Ballistic Warp Drive', amount: 200 },
    ],
  },
];

export interface ResolvedSpaceElevatorPhase {
  phase: number;
  label: string;
  parts: Array<{
    canonicalName: string;
    name: string;
    itemId?: string;
    icon?: string;
    amount: number;
  }>;
}

/**
 * Resolves Space Elevator Phase 1-5 part names and icons against the active ModProfile
 * using exact name and bilingual alias matching (e.g., FantisFactory lore item names),
 * maintaining zero mod-specific UI branching.
 */
export function getProfileSpaceElevatorPhases(
  profile: ModProfile | null
): ResolvedSpaceElevatorPhase[] {
  const byCanonical = new Map<string, { id: string; name: string; icon: string }>();
  if (profile) {
    for (const item of Object.values(profile.items)) {
      const lowerName = item.name.trim().toLowerCase();
      if (!byCanonical.has(lowerName)) {
        byCanonical.set(lowerName, { id: item.id, name: item.name, icon: item.icon });
      }
      for (const alias of item.aliases ?? []) {
        const cleanAlias = alias.replace(/^\[|\]$/g, '').trim().toLowerCase();
        if (cleanAlias && !byCanonical.has(cleanAlias)) {
          byCanonical.set(cleanAlias, { id: item.id, name: item.name, icon: item.icon });
        }
      }
    }
  }

  return VANILLA_SPACE_ELEVATOR_PHASES.map((ph) => ({
    phase: ph.phase,
    label: ph.label,
    parts: ph.parts.map((pt) => {
      const match = byCanonical.get(pt.name.trim().toLowerCase());
      return {
        canonicalName: pt.name,
        name: match?.name ?? pt.name,
        ...(match ? { itemId: match.id, icon: match.icon } : {}),
        amount: pt.amount,
      };
    }),
  }));
}
