import { useMemo } from 'react';
import { RotateCcw } from 'lucide-react';
import { useFactoryStore } from '../../store/factoryStore';
import { isDefaultPlannerConstraints } from '../../types/plannerConstraints';
import { getMaxProfileTier } from '../../utils/search';

export function PlannerConstraintsTab() {
  const profile = useFactoryStore((s) => s.profile);
  const plannerConstraints = useFactoryStore((s) => s.plannerConstraints);
  const updatePlannerConstraints = useFactoryStore((s) => s.updatePlannerConstraints);
  const resetPlannerConstraints = useFactoryStore((s) => s.resetPlannerConstraints);
  const maxUnlockedTier = useFactoryStore((s) => s.maxUnlockedTier);
  const setMaxUnlockedTier = useFactoryStore((s) => s.setMaxUnlockedTier);
  const allowAlternates = useFactoryStore((s) => s.allowAlternates);
  const setAllowAlternates = useFactoryStore((s) => s.setAllowAlternates);

  const maxTier = useMemo(() => (profile ? getMaxProfileTier(profile) : 10), [profile]);
  const hasCustomConstraints = !isDefaultPlannerConstraints(plannerConstraints);

  return (
    <div className="space-y-3">
      <div className="text-[10px] text-[var(--theme-text-muted)] leading-snug">
        Planning preferences applied by the solver, Layout, Wizard, Quick-Connect, Target Output,
        Round and Bake. They never change recipes or game data, and stored node values come back
        when a constraint is turned off.
      </div>
      {/* Planner Constraints (planning preferences, not game rules) */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
          Auto-Setup Constraints
        </div>
        <div className="grid grid-cols-1 gap-1.5 text-[11px]">
          <label
            className="flex items-center justify-between cursor-pointer select-none"
            title="Keep all auto-setup, Wizard, Quick-Connect, Round, and Layout machines at >= 100% clock (whole machines instead of underclocking)"
          >
            <span>No Underclocking (min 100%, whole machines)</span>
            <input
              type="checkbox"
              checked={plannerConstraints.noUnderclocking}
              onChange={(e) => updatePlannerConstraints({ noUnderclocking: e.target.checked })}
              className="accent-[var(--theme-primary)]"
            />
          </label>
          <label
            className="flex items-center justify-between cursor-pointer select-none"
            title="Prevent overclocking above 100%; Target Output and auto-setup add machines instead of Power Shards"
          >
            <span>No Overclocking (max 100%, 0 shards)</span>
            <input
              type="checkbox"
              checked={plannerConstraints.noOverclocking}
              onChange={(e) => updatePlannerConstraints({ noOverclocking: e.target.checked })}
              className="accent-[var(--theme-primary)]"
            />
          </label>
          <label
            className="flex items-center justify-between cursor-pointer select-none"
            title="Disable Somersloop slots across solver, layout, and building settings"
          >
            <span>No Somersloops (disable sloop slots)</span>
            <input
              type="checkbox"
              checked={plannerConstraints.noSomersloops}
              onChange={(e) => updatePlannerConstraints({ noSomersloops: e.target.checked })}
              className="accent-[var(--theme-primary)]"
            />
          </label>
        </div>
      </div>

      {/* Recipe Catalog Filter (synced with Left Catalog Pane) */}
      <div
        className="space-y-1.5 pt-2 border-t"
        style={{ borderColor: 'var(--theme-border)' }}
      >
        <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
          Recipe Catalog &amp; Tier Filter
        </div>
        <div className="grid grid-cols-1 gap-1.5 text-[11px]">
          <label className="flex items-center justify-between gap-2">
            <span>Max Unlocked Tier</span>
            <select
              value={maxUnlockedTier}
              onChange={(e) => setMaxUnlockedTier(Number(e.target.value))}
              className="rounded-md border px-2 py-1 text-[11px] font-semibold outline-none"
              style={{
                backgroundColor: 'var(--theme-surface-alt)',
                borderColor: 'var(--theme-border)',
                color: 'var(--theme-text)',
              }}
            >
              {Array.from({ length: maxTier + 1 }, (_, i) => i).map((t) => (
                <option key={t} value={t}>
                  Tier {t}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center justify-between cursor-pointer select-none">
            <span>Allow Alternate Recipes</span>
            <input
              type="checkbox"
              checked={allowAlternates}
              onChange={(e) => setAllowAlternates(e.target.checked)}
              className="accent-[var(--theme-primary)]"
            />
          </label>
        </div>
      </div>

      {hasCustomConstraints && (
        <button
          type="button"
          onClick={resetPlannerConstraints}
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
          style={{
            backgroundColor: 'var(--theme-surface-alt)',
            borderColor: 'var(--theme-border)',
          }}
        >
          <RotateCcw className="w-3 h-3" />
          <span>Clear Planner Constraints</span>
        </button>
      )}
    </div>
  );
}
