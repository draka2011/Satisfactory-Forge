/**
 * Planner Constraints are user planning preferences (not Satisfactory game mechanics).
 * They never mutate the ModProfile; they are applied when resolving each machine's
 * effective clock / Somersloop state (see utils/effectiveMachine.ts) and by the
 * auto-setup tools (Wizard, Quick-Connect, Target Output, Round, Bake, Layout).
 */
export interface PlannerConstraints {
  /** Keep every machine at >= 100% clock; auto-setup rounds up to whole machines instead of underclocking. */
  noUnderclocking: boolean;
  /** Keep every machine at <= 100% clock; auto-setup adds machines instead of Power Shards. */
  noOverclocking: boolean;
  /** Ignore Somersloops everywhere (stored per-node values are kept and return when this is turned off). */
  noSomersloops: boolean;
}

export const DEFAULT_PLANNER_CONSTRAINTS: PlannerConstraints = {
  noUnderclocking: false,
  noOverclocking: false,
  noSomersloops: false,
};

export function sanitizePlannerConstraints(
  raw?: Partial<PlannerConstraints> | null
): PlannerConstraints {
  if (!raw) return { ...DEFAULT_PLANNER_CONSTRAINTS };
  return {
    noUnderclocking: Boolean(raw.noUnderclocking),
    noOverclocking: Boolean(raw.noOverclocking),
    noSomersloops: Boolean(raw.noSomersloops),
  };
}

export function isDefaultPlannerConstraints(c: PlannerConstraints): boolean {
  return !c.noUnderclocking && !c.noOverclocking && !c.noSomersloops;
}

/** Short badge such as "Strict 100% · No Sloops", or null when no constraint is active. */
export function formatPlannerConstraintsBadge(c: PlannerConstraints): string | null {
  const parts: string[] = [];
  if (c.noUnderclocking && c.noOverclocking) {
    parts.push('Strict 100%');
  } else {
    if (c.noUnderclocking) parts.push('No Underclock');
    if (c.noOverclocking) parts.push('No Overclock');
  }
  if (c.noSomersloops) parts.push('No Sloops');
  return parts.length > 0 ? parts.join(' · ') : null;
}
