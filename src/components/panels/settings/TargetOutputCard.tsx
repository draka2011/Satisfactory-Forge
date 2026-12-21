import { useEffect, useState } from 'react';
import { Target } from 'lucide-react';
import { isMixedPurityCluster, getPurityCountsTotal, type MachineNode } from '../../../types/graph';
import type { ModProfile, ProfileMachine, ProfileRecipe } from '../../../types/profile';
import type { PlannerConstraints } from '../../../types/plannerConstraints';
import { formatItemRateUnit } from '../../../utils/search';
import {
  clampOverclock,
  computeMachinesAt100ForTargetOutput,
  computeOverclockForTargetOutput,
  getRecipeOutputRatePerMachineAt100,
} from '../../../utils/overclock';
import { snapRational } from '../../../solver/rational';

export interface TargetOutputCardProps {
  node: MachineNode;
  profile: ModProfile;
  recipe: ProfileRecipe;
  machine: ProfileMachine | undefined;
  plannerConstraints: PlannerConstraints;
  solvedMachineCount: number | undefined;
  maxOc: number;
  maxPct: number;
  onApply: (patch: { autoScale: false; machineCount: number; overclock: number }) => void;
}

export function TargetOutputCard({
  node,
  profile,
  recipe,
  machine,
  plannerConstraints,
  solvedMachineCount,
  maxOc,
  maxPct,
  onApply,
}: TargetOutputCardProps) {
  const [targetOutputItemId, setTargetOutputItemId] = useState<string>('');
  const [targetRateDraft, setTargetRateDraft] = useState<string>('');
  const isMixed = isMixedPurityCluster(node, machine);
  const clusterCount = isMixed ? getPurityCountsTotal(node.purityCounts) : node.machineCount || 1;

  useEffect(() => {
    if (recipe.outputs.length === 0) {
      setTargetOutputItemId('');
      setTargetRateDraft('');
      return;
    }
    const chosenItemId = recipe.outputs.some((o) => o.itemId === targetOutputItemId)
      ? targetOutputItemId
      : recipe.outputs[0].itemId;
    setTargetOutputItemId(chosenItemId);
    const base100 = getRecipeOutputRatePerMachineAt100(
      recipe,
      machine,
      chosenItemId,
      node.somersloops,
      node.purity,
      plannerConstraints,
      node.purityCounts
    );
    const effectiveCount =
      node.autoScale && solvedMachineCount !== undefined ? solvedMachineCount : clusterCount;
    const effOc = clampOverclock(node.overclock || 1, plannerConstraints);
    const currentTotal = base100 * effectiveCount * effOc;
    setTargetRateDraft(String(Math.round(currentTotal * 1000) / 1000));
  }, [
    profile,
    node.id,
    node.recipeId,
    node.machineCount,
    node.overclock,
    node.somersloops,
    node.purity,
    node.purityCounts,
    node.autoScale,
    clusterCount,
    plannerConstraints,
    targetOutputItemId,
  ]);

  const activeOutId = recipe.outputs.some((o) => o.itemId === targetOutputItemId)
    ? targetOutputItemId
    : recipe.outputs[0].itemId;
  const outItem = profile.items[activeOutId];
  const base100 = getRecipeOutputRatePerMachineAt100(
    recipe,
    machine,
    activeOutId,
    node.somersloops,
    node.purity,
    plannerConstraints,
    node.purityCounts
  );
  const maxAtCap = base100 * clusterCount * maxOc;

  const applyTargetOverclock = () => {
    const desired = Number(targetRateDraft);
    if (!Number.isFinite(desired) || desired <= 0) return;
    const { machineCount, overclock } = computeOverclockForTargetOutput(
      node,
      recipe,
      machine,
      activeOutId,
      desired,
      true,
      plannerConstraints
    );
    onApply({ autoScale: false, machineCount, overclock });
  };

  const applyAt100Clock = () => {
    const desired = Number(targetRateDraft);
    if (!Number.isFinite(desired) || desired <= 0) return;
    const { machineCount, overclock } = computeMachinesAt100ForTargetOutput(
      node,
      recipe,
      machine,
      activeOutId,
      desired,
      plannerConstraints
    );
    onApply({ autoScale: false, machineCount, overclock });
  };

  return (
    <div
      className="rounded-lg border p-2 space-y-1.5"
      style={{
        backgroundColor: 'var(--theme-surface-alt)',
        borderColor: 'var(--theme-border)',
      }}
    >
      <div className="flex items-center justify-between gap-1 text-[11px] font-semibold">
        <span className="inline-flex items-center gap-1 text-[var(--theme-primary)]">
          <Target className="w-3.5 h-3.5" />
          Target Output
        </span>
        <span className="text-[10px] font-mono text-[var(--theme-text-muted)]">
          {maxPct}%: {snapRational(maxAtCap).formatted}
          {formatItemRateUnit(outItem)}
        </span>
      </div>

      {recipe.outputs.length > 1 && (
        <select
          value={activeOutId}
          onChange={(e) => setTargetOutputItemId(e.target.value)}
          className="w-full rounded border px-2 py-0.5 text-[11px]"
          style={{
            backgroundColor: 'var(--theme-bg)',
            borderColor: 'var(--theme-border)',
          }}
        >
          {recipe.outputs.map((o) => (
            <option key={o.itemId} value={o.itemId}>
              {profile.items[o.itemId]?.name ?? o.itemId}
            </option>
          ))}
        </select>
      )}

      <div className="flex items-center gap-1.5">
        <input
          type="number"
          min={0.01}
          step="any"
          value={targetRateDraft}
          onChange={(e) => setTargetRateDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') applyTargetOverclock();
          }}
          placeholder="Exact rate/min"
          className="flex-1 min-w-0 rounded border px-2 py-1 text-xs font-mono font-bold"
          style={{
            backgroundColor: 'var(--theme-bg)',
            borderColor: 'var(--theme-border)',
          }}
        />
        <span className="text-[10px] text-[var(--theme-text-muted)] shrink-0">
          {formatItemRateUnit(outItem)}
        </span>
      </div>

      <div className={isMixed ? 'grid grid-cols-1' : 'grid grid-cols-2 gap-1.5'}>
        <button
          type="button"
          onClick={applyTargetOverclock}
          className="rounded px-2 py-1 text-[10px] font-bold text-white cursor-pointer"
          style={{ backgroundColor: 'var(--theme-primary)' }}
        >
          {isMixed ? 'Set Cluster Overclock' : 'Set Overclock'}
        </button>
        {!isMixed && (
          <button
            type="button"
            onClick={applyAt100Clock}
            className="rounded border px-2 py-1 text-[10px] font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
            style={{ borderColor: 'var(--theme-border)' }}
          >
            Match @ 100%
          </button>
        )}
      </div>
    </div>
  );
}
