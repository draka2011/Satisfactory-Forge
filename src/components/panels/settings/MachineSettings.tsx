import { Lock, Scale } from 'lucide-react';
import {
  formatMixedPurityCompact,
  formatMixedPurityVerbose,
  getNodePurityMultiplier,
  isMixedPurityCluster,
  type FactoryGraph,
  type MachineNode,
  type ResourceNodePurity,
  type SourceNode,
} from '../../../types/graph';
import { machineSupportsPurity, type ModProfile } from '../../../types/profile';
import {
  collectDownstreamNodeIds,
  collectUpstreamNodeIds,
  useFactoryStore,
} from '../../../store/factoryStore';
import { formatItemRateUnit } from '../../../utils/search';
import {
  clampOverclock,
  getClockBounds,
  roundUpAndUnderclock,
} from '../../../utils/overclock';
import { resolveEffectiveMachine } from '../../../utils/effectiveMachine';
import { snapRational } from '../../../solver/rational';
import { PurityPicker } from './PurityPicker';
import { OverclockControl, SomersloopControl } from './ClockSloopControls';
import { TargetOutputCard } from './TargetOutputCard';

export interface MachineSettingsProps {
  node: MachineNode;
  profile: ModProfile;
  nodeScope: FactoryGraph;
}

export function MachineSettings({ node: mNode, profile, nodeScope }: MachineSettingsProps) {
  const solverResult = useFactoryStore((s) => s.solverResult);
  const plannerConstraints = useFactoryStore((s) => s.plannerConstraints);
  const updateNode = useFactoryStore((s) => s.updateNode);
  const autoScaleUpstreamOfNode = useFactoryStore((s) => s.autoScaleUpstreamOfNode);
  const lockUpstreamAutoScaleOfNode = useFactoryStore((s) => s.lockUpstreamAutoScaleOfNode);
  const autoScaleDownstreamOfNode = useFactoryStore((s) => s.autoScaleDownstreamOfNode);
  const lockDownstreamAutoScaleOfNode = useFactoryStore((s) => s.lockDownstreamAutoScaleOfNode);

  const rules = plannerConstraints;
  const { min: minOc, max: maxOc } = getClockBounds(rules);
  const minPct = Math.round(minOc * 100);
  const maxPct = Math.round(maxOc * 100);
  const clockLocked = minPct === maxPct;
  const eff = resolveEffectiveMachine(mNode, profile, rules);
  const effOc = eff?.clock ?? clampOverclock(mNode.overclock || 1, rules);
  const recipe = profile.recipes[mNode.recipeId];
  const machine = recipe ? profile.machines[recipe.machineId] : undefined;
  const maxSloops = eff?.sloopSlots ?? 0;
  const solvedNode = solverResult?.nodes[mNode.id];
  const sameMachineRecipes = Object.values(profile.recipes)
    .filter((r) => !recipe || r.machineId === recipe.machineId)
    .sort((a, b) => a.name.localeCompare(b.name));

  const effectiveCount =
    mNode.autoScale && solvedNode?.computedMachineCount !== undefined
      ? solvedNode.computedMachineCount
      : mNode.machineCount;
  const isFractional = Math.abs(effectiveCount - Math.round(effectiveCount)) > 1e-3;

  const upstreamIds = collectUpstreamNodeIds(nodeScope, mNode.id);
  const upstreamMachines = nodeScope.nodes.filter(
    (n): n is MachineNode => n.kind === 'machine' && upstreamIds.has(n.id)
  );
  const upstreamSources = nodeScope.nodes.filter(
    (n): n is SourceNode => n.kind === 'source' && upstreamIds.has(n.id)
  );
  const lockedSrcCount = upstreamSources.filter((s) => s.locked).length;
  const anyUpstreamAuto =
    upstreamMachines.some((m) => m.autoScale) ||
    upstreamSources.some((s) => s.autoSupply && !s.locked);

  const isZeroInputExtractor = Boolean(recipe && recipe.inputs.length === 0);
  const downstreamIds = isZeroInputExtractor
    ? collectDownstreamNodeIds(nodeScope, mNode.id)
    : new Set<string>();
  const downstreamMachines = isZeroInputExtractor
    ? nodeScope.nodes.filter(
        (n): n is MachineNode => n.kind === 'machine' && downstreamIds.has(n.id)
      )
    : [];
  const anyDownstreamAuto = downstreamMachines.some((m) => m.autoScale);
  const allDownstreamAuto =
    downstreamMachines.length > 0 && downstreamMachines.every((m) => Boolean(m.autoScale));

  const purityMult = eff?.purityMult ?? getNodePurityMultiplier(mNode, machine);
  const activePurity: ResourceNodePurity = mNode.purity ?? 'normal';
  const supportsPurity = machineSupportsPurity(machine);
  const mixedCluster = isMixedPurityCluster(mNode, machine);
  const mainOutput = recipe?.outputs[0];
  const mainOutputItem = mainOutput ? profile.items[mainOutput.itemId] : undefined;
  const normalRateAt100 =
    recipe && mainOutput && recipe.durationSec > 0
      ? (mainOutput.amount / recipe.durationSec) * 60
      : undefined;

  return (
    <div className="space-y-2.5 text-xs">
      <div className="flex items-center gap-2">
        {machine?.icon && (
          <img src={machine.icon} alt="" className="w-7 h-7 rounded object-contain shrink-0" />
        )}
        <div className="min-w-0">
          <div className="font-bold font-display truncate">{machine?.name ?? 'Machine'}</div>
          <div className="text-[10px] text-[var(--theme-text-muted)]">
            {solvedNode
              ? `${Math.round(solvedNode.utilization * 100)}% util • ${
                  solvedNode.powerGeneratedMW > 0
                    ? `+${solvedNode.powerGeneratedMW.toFixed(1)} MW`
                    : `${solvedNode.powerConsumedMW.avg.toFixed(1)} MW`
                }`
              : machine?.category}
          </div>
        </div>
      </div>

      <label className="block space-y-1">
        <span className="text-[11px] text-[var(--theme-text-muted)]">Active Recipe</span>
        <select
          value={mNode.recipeId}
          onChange={(e) => updateNode(mNode.id, { recipeId: e.target.value })}
          className="w-full rounded border px-2 py-1 text-xs"
          style={{
            backgroundColor: 'var(--theme-bg)',
            borderColor: 'var(--theme-border)',
          }}
        >
          {sameMachineRecipes.map((r) => {
            const mainOut = r.outputs[0];
            const mainOutItem = mainOut ? profile.items[mainOut.itemId] : undefined;
            const rate100 = mainOut ? (mainOut.amount / r.durationSec) * 60 : null;
            return (
              <option key={r.id} value={r.id}>
                {r.name}
                {rate100 !== null
                  ? ` — ${snapRational(rate100).formatted}${formatItemRateUnit(mainOutItem)}`
                  : ''}
                {r.isAlternate ? ' [ALT]' : ''}
              </option>
            );
          })}
        </select>
      </label>

      {supportsPurity && (
        <PurityPicker
          purity={activePurity}
          purityCounts={mNode.purityCounts}
          machineCount={effectiveCount}
          normalRateAt100={normalRateAt100}
          rateUnit={formatItemRateUnit(mainOutputItem)}
          onChangeSingle={(purity) =>
            updateNode(mNode.id, { purity, purityCounts: undefined })
          }
          onChangeMixed={(purityCounts) => updateNode(mNode.id, { purityCounts })}
        />
      )}

      {recipe && (
        <div
          className="rounded-lg border px-2 py-1.5 space-y-1 text-[10px]"
          style={{
            backgroundColor: 'var(--theme-surface-alt)',
            borderColor: 'var(--theme-border)',
          }}
        >
          <div className="flex items-center justify-between text-[var(--theme-text-muted)]">
            <span className="font-bold uppercase tracking-wider">
              {mixedCluster
                ? `Cluster @ 100% (${effectiveCount}× · ${formatMixedPurityCompact(mNode.purityCounts)})`
                : `1× ${supportsPurity ? 'Node' : 'Machine'} @ 100%${
                    supportsPurity && activePurity !== 'normal' ? ` (${activePurity})` : ''
                  }`}
            </span>
            <span className="font-mono">
              {recipe.durationSec}s
              {machine && machine.powerMW > 0
                ? ` · ${mixedCluster ? `${snapRational(machine.powerMW * effectiveCount).formatted} MW` : `${machine.powerMW} MW`}`
                : ''}
            </span>
          </div>

          {recipe.outputs.length > 0 && (
            <div className="space-y-0.5 font-mono">
              {recipe.outputs.map((out) => {
                const it = profile.items[out.itemId];
                const rateFactor = mixedCluster ? effectiveCount : 1;
                const base100 = (out.amount / recipe.durationSec) * 60 * purityMult * rateFactor;
                const sloopMult = eff?.sloopOutputMult ?? 1;
                return (
                  <div
                    key={`m100-out-${out.itemId}`}
                    className="flex items-center justify-between gap-1.5"
                  >
                    <span className="inline-flex items-center gap-1 min-w-0 truncate text-[var(--theme-text)]">
                      <span className="text-[var(--theme-primary)] font-bold">Out</span>
                      {it?.icon && (
                        <img
                          src={it.icon}
                          alt=""
                          className="w-3.5 h-3.5 object-contain shrink-0"
                        />
                      )}
                      <span className="truncate">{it?.name ?? out.itemId}</span>
                    </span>
                    <span className="font-bold text-[var(--theme-primary)] shrink-0">
                      {snapRational(base100).formatted}
                      {formatItemRateUnit(it)}
                      {sloopMult > 1 && (
                        <span className="text-fuchsia-500">
                          {' '}
                          ({snapRational(base100 * sloopMult).formatted} slooped)
                        </span>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {recipe.inputs.length > 0 && (
            <div className="space-y-0.5 font-mono text-[var(--theme-text-muted)]">
              {recipe.inputs.map((inp) => {
                const it = profile.items[inp.itemId];
                const base100 = (inp.amount / recipe.durationSec) * 60;
                return (
                  <div
                    key={`m100-in-${inp.itemId}`}
                    className="flex items-center justify-between gap-1.5"
                  >
                    <span className="inline-flex items-center gap-1 min-w-0 truncate">
                      <span>In</span>
                      {it?.icon && (
                        <img
                          src={it.icon}
                          alt=""
                          className="w-3.5 h-3.5 object-contain shrink-0"
                        />
                      )}
                      <span className="truncate">{it?.name ?? inp.itemId}</span>
                    </span>
                    <span className="shrink-0">
                      {snapRational(base100).formatted}
                      {formatItemRateUnit(it)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className="space-y-1">
        <div className="flex items-center justify-between text-[11px] text-[var(--theme-text-muted)]">
          <span>{supportsPurity ? 'Nodes / Miners' : 'Machine Count'}</span>
          {!mixedCluster && (
            <label className="inline-flex items-center gap-1 cursor-pointer select-none text-[10px]">
              <input
                type="checkbox"
                checked={Boolean(mNode.autoScale)}
                onChange={(e) =>
                  updateNode(mNode.id, {
                    autoScale: e.target.checked,
                    ...(e.target.checked
                      ? { machineCount: 1 }
                      : solvedNode?.computedMachineCount
                        ? { machineCount: Math.max(0.1, solvedNode.computedMachineCount) }
                        : {}),
                  })
                }
                className="accent-[var(--theme-accent)]"
              />
              <span className="font-semibold text-[var(--theme-accent)]">Auto-Size</span>
            </label>
          )}
        </div>

        {(upstreamMachines.length > 0 || upstreamSources.length > 0) && (
          <div className="flex items-center gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => autoScaleUpstreamOfNode(mNode.id)}
              className="flex-1 inline-flex items-center justify-center gap-1 rounded border px-2 py-1 text-[10px] font-bold hover:border-[var(--theme-accent)] text-[var(--theme-accent)] cursor-pointer"
              style={{
                backgroundColor: 'var(--theme-surface-alt)',
                borderColor: 'var(--theme-border)',
              }}
              title="Enable Auto-Size on all upstream machines (and Auto-Supply on unlocked resources). Locked resources keep their exact limit."
            >
              <Scale className="w-3 h-3 shrink-0" />
              <span>Auto-Size All Upstream ({upstreamMachines.length})</span>
            </button>
            {anyUpstreamAuto && (
              <button
                type="button"
                onClick={() => lockUpstreamAutoScaleOfNode(mNode.id)}
                className="rounded border px-2 py-1 text-[10px] font-semibold hover:border-[var(--theme-primary)] text-[var(--theme-text-muted)] hover:text-[var(--theme-text)] cursor-pointer shrink-0"
                style={{
                  backgroundColor: 'var(--theme-surface-alt)',
                  borderColor: 'var(--theme-border)',
                }}
                title="Bake current solved upstream counts back into fixed numbers"
              >
                Bake
              </button>
            )}
            {lockedSrcCount > 0 && (
              <span
                className="inline-flex items-center gap-0.5 text-[9px] font-semibold text-amber-600 dark:text-amber-400 shrink-0"
                title={`${lockedSrcCount} locked resource limit${lockedSrcCount > 1 ? 's' : ''} will be respected as upper cap${lockedSrcCount > 1 ? 's' : ''}`}
              >
                <Lock className="w-3 h-3" />
                {lockedSrcCount}
              </span>
            )}
          </div>
        )}

        {isZeroInputExtractor && downstreamMachines.length > 0 && (
          <div className="flex items-center gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => autoScaleDownstreamOfNode(mNode.id)}
              className="flex-1 inline-flex items-center justify-center gap-1 rounded border px-2 py-1 text-[10px] font-bold hover:border-[var(--theme-accent)] text-[var(--theme-accent)] cursor-pointer"
              style={{
                backgroundColor: 'var(--theme-surface-alt)',
                borderColor: 'var(--theme-border)',
              }}
              title="Recalculate all downstream machines and other required resources to match this extractor's supply rate"
            >
              <Scale className="w-3 h-3 shrink-0" />
              <span>
                {allDownstreamAuto
                  ? `Live Downstream (${downstreamMachines.length})`
                  : `Recalculate Downstream (${downstreamMachines.length})`}
              </span>
            </button>
            {anyDownstreamAuto && (
              <button
                type="button"
                onClick={() => lockDownstreamAutoScaleOfNode(mNode.id)}
                className="rounded border px-2 py-1 text-[10px] font-semibold hover:border-[var(--theme-primary)] text-[var(--theme-text-muted)] hover:text-[var(--theme-text)] cursor-pointer shrink-0"
                style={{
                  backgroundColor: 'var(--theme-surface-alt)',
                  borderColor: 'var(--theme-border)',
                }}
                title="Bake current solved downstream machine counts back into fixed numbers"
              >
                Bake
              </button>
            )}
          </div>
        )}

        {mixedCluster ? (
          <div
            className="rounded border px-2 py-1 text-[11px] flex items-center justify-between gap-2"
            style={{
              backgroundColor: 'var(--theme-bg)',
              borderColor: 'var(--theme-border)',
            }}
            title={`Mixed cluster: ${formatMixedPurityVerbose(mNode.purityCounts)}`}
          >
            <span className="font-mono font-bold text-[var(--theme-text)]">
              {effectiveCount}× {machine?.name ?? 'Miners'}
            </span>
            <span className="text-[10px] text-[var(--theme-text-muted)] truncate">
              {formatMixedPurityVerbose(mNode.purityCounts)}
            </span>
          </div>
        ) : mNode.autoScale ? (
          <div
            className="rounded border px-2 py-1 text-xs font-mono text-[var(--theme-accent)] flex items-center justify-between"
            style={{
              backgroundColor: 'var(--theme-bg)',
              borderColor: 'var(--theme-border)',
            }}
          >
            <span>
              Solved: {snapRational(solvedNode?.computedMachineCount ?? 0).formatted}×
            </span>
            <button
              type="button"
              onClick={() => {
                const c = solvedNode?.computedMachineCount ?? 1;
                const rounded = roundUpAndUnderclock(c, mNode.overclock, rules);
                updateNode(mNode.id, {
                  autoScale: false,
                  machineCount: rounded.machineCount,
                  overclock: rounded.overclock,
                });
              }}
              className="text-[10px] underline cursor-pointer"
            >
              {rules?.noUnderclocking ? 'Lock Whole' : 'Lock Rounded'}
            </button>
          </div>
        ) : (
          <div className="space-y-1">
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min={rules?.noUnderclocking || supportsPurity ? 1 : 0.1}
                max={1000000}
                step={rules?.noUnderclocking || supportsPurity ? 1 : 0.5}
                value={mNode.machineCount}
                onChange={(e) =>
                  updateNode(mNode.id, {
                    machineCount: Math.max(
                      rules?.noUnderclocking ? 1 : 0.1,
                      Number(e.target.value) || 1
                    ),
                  })
                }
                className="flex-1 min-w-0 rounded border px-2 py-1 text-xs font-mono"
                style={{
                  backgroundColor: 'var(--theme-bg)',
                  borderColor: 'var(--theme-border)',
                }}
              />
              {(isFractional || effOc > 1.001) && (
                <button
                  type="button"
                  onClick={() => {
                    const rounded = roundUpAndUnderclock(mNode.machineCount, mNode.overclock, rules);
                    updateNode(mNode.id, rounded);
                  }}
                  className="inline-flex items-center gap-1 rounded border px-2 py-1 text-[10px] font-semibold hover:border-[var(--theme-primary)] shrink-0 cursor-pointer"
                  style={{ borderColor: 'var(--theme-border)' }}
                  title={
                    rules?.noUnderclocking
                      ? 'Round up to whole physical machines at 100% (No Underclocking rule active)'
                      : 'Round up to whole physical machines & underclock evenly to save MW'
                  }
                >
                  <Scale className="w-3 h-3" />
                  Round
                </button>
              )}
            </div>
            {supportsPurity && normalRateAt100 !== undefined && (
              <div className="text-[10px] text-[var(--theme-text-muted)]">
                {snapRational(effectiveCount).formatted} {activePurity}{' '}
                {effectiveCount === 1 ? 'node' : 'nodes'} @ {Math.round(effOc * 100)}% ={' '}
                <span className="font-mono font-semibold text-[var(--theme-text)]">
                  {snapRational(normalRateAt100 * purityMult * effectiveCount * effOc).formatted}
                  {formatItemRateUnit(mainOutputItem)}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      <OverclockControl
        effOc={effOc}
        minPct={minPct}
        maxPct={maxPct}
        clockLocked={clockLocked}
        onChangeOverclock={(overclock) => updateNode(mNode.id, { overclock })}
      />

      {/* Target Output Rate -> Auto-Calculate Overclock */}
      {recipe && recipe.outputs.length > 0 && (
        <TargetOutputCard
          node={mNode}
          profile={profile}
          recipe={recipe}
          machine={machine}
          plannerConstraints={rules}
          solvedMachineCount={solvedNode?.computedMachineCount}
          maxOc={maxOc}
          maxPct={maxPct}
          onApply={(patch) => updateNode(mNode.id, patch)}
        />
      )}

      <SomersloopControl
        somersloops={mNode.somersloops}
        maxSloops={maxSloops}
        onChangeSomersloops={(somersloops) => updateNode(mNode.id, { somersloops })}
      />
    </div>
  );
}
