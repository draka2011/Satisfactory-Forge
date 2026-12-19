import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Copy,
  Layers,
  Lock,
  Scale,
  Sliders,
  Sparkles,
  Target,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import {
  getNodePurityMultiplier,
  PURITY_MULTIPLIER,
  type MachineNode,
  type NoteNode,
  type RateSplitterNode,
  type ResourceNodePurity,
  type SinkNode,
  type SourceNode,
  type SubGraphNode,
} from '../../types/graph';
import {
  getProfileAwesomeSinkName,
  machineSupportsPurity,
  profileSupportsRateSplitter,
} from '../../types/profile';
import {
  collectUpstreamNodeIds,
  findNodeScopePath,
  getScopeAtPath,
  useFactoryStore,
} from '../../store/factoryStore';
import { formatItemRateUnit, searchItems } from '../../utils/search';
import {
  clampOverclock,
  computeMachinesAt100ForTargetOutput,
  computeOverclockForTargetOutput,
  getClockBounds,
  getRecipeOutputRatePerMachineAt100,
  roundUpAndUnderclock,
} from '../../utils/overclock';
import { resolveEffectiveMachine } from '../../utils/effectiveMachine';
import { snapRational } from '../../solver/rational';

const COLOR_SWATCHES: Array<{ id: string; hex: string; label: string }> = [
  { id: '', hex: '#94a3b8', label: 'Default' },
  { id: 'emerald', hex: '#10b981', label: 'Emerald' },
  { id: 'sky', hex: '#0ea5e9', label: 'Sky' },
  { id: 'amber', hex: '#f59e0b', label: 'Amber' },
  { id: 'violet', hex: '#8b5cf6', label: 'Violet' },
  { id: 'rose', hex: '#f43f5e', label: 'Rose' },
];

export interface BuildingSettingsContentProps {
  nodeId: string;
  /** Optional close handler (shown as an × button when rendered inside a floating popover). */
  onClose?: () => void;
  /** Render slightly tighter chrome without bottom border when inside a floating popover. */
  inPopover?: boolean;
}

export function BuildingSettingsContent({
  nodeId,
  onClose,
  inPopover = false,
}: BuildingSettingsContentProps) {
  const profile = useFactoryStore((s) => s.profile);
  const graph = useFactoryStore((s) => s.graph);
  const activePath = useFactoryStore((s) => s.activeSubGraphPath);
  const solverResult = useFactoryStore((s) => s.solverResult);
  const plannerConstraints = useFactoryStore((s) => s.plannerConstraints);

  const updateNode = useFactoryStore((s) => s.updateNode);
  const autoScaleUpstreamOfNode = useFactoryStore((s) => s.autoScaleUpstreamOfNode);
  const lockUpstreamAutoScaleOfNode = useFactoryStore((s) => s.lockUpstreamAutoScaleOfNode);
  const deleteNode = useFactoryStore((s) => s.deleteNode);
  const duplicateSelection = useFactoryStore((s) => s.duplicateSelection);
  const selectNode = useFactoryStore((s) => s.selectNode);
  const enterSubGraph = useFactoryStore((s) => s.enterSubGraph);
  const setActiveSubGraphPath = useFactoryStore((s) => s.setActiveSubGraphPath);
  const exposePortOnCurrentSubGraph = useFactoryStore((s) => s.exposePortOnCurrentSubGraph);
  const removeSubGraphPort = useFactoryStore((s) => s.removeSubGraphPort);

  const [targetOutputItemId, setTargetOutputItemId] = useState<string>('');
  const [targetRateDraft, setTargetRateDraft] = useState<string>('');

  const scope = useMemo(() => getScopeAtPath(graph, activePath), [graph, activePath]);
  const nodeLookup = useMemo(() => {
    const direct = scope.nodes.find((n) => n.id === nodeId);
    if (direct) {
      return {
        node: direct,
        path: activePath,
        outpostLabels: [] as string[],
        isOutsideActiveScope: false,
      };
    }
    const nested = findNodeScopePath(graph, nodeId);
    if (!nested) return null;
    return {
      node: nested.node,
      path: nested.path,
      outpostLabels: nested.outpostLabels,
      isOutsideActiveScope: true,
    };
  }, [scope.nodes, nodeId, activePath, graph]);

  const node = nodeLookup?.node ?? null;
  const nodeScope = useMemo(
    () =>
      nodeLookup && nodeLookup.isOutsideActiveScope
        ? getScopeAtPath(graph, nodeLookup.path)
        : scope,
    [graph, scope, nodeLookup]
  );
  const allItems = useMemo(() => (profile ? searchItems(profile, '') : []), [profile]);

  useEffect(() => {
    if (!profile || !node || node.kind !== 'machine') {
      setTargetOutputItemId('');
      setTargetRateDraft('');
      return;
    }
    const mNode = node as MachineNode;
    const rec = profile.recipes[mNode.recipeId];
    const mach = rec ? profile.machines[rec.machineId] : undefined;
    if (!rec || rec.outputs.length === 0) {
      setTargetOutputItemId('');
      setTargetRateDraft('');
      return;
    }
    const chosenItemId = rec.outputs.some((o) => o.itemId === targetOutputItemId)
      ? targetOutputItemId
      : rec.outputs[0].itemId;
    setTargetOutputItemId(chosenItemId);
    const base100 = getRecipeOutputRatePerMachineAt100(
      rec,
      mach,
      chosenItemId,
      mNode.somersloops,
      mNode.purity,
      plannerConstraints
    );
    const solvedCount = solverResult?.nodes[mNode.id]?.computedMachineCount;
    const effectiveCount =
      mNode.autoScale && solvedCount !== undefined ? solvedCount : mNode.machineCount || 1;
    const effOc = clampOverclock(mNode.overclock || 1, plannerConstraints);
    const currentTotal = base100 * effectiveCount * effOc;
    setTargetRateDraft(String(Math.round(currentTotal * 1000) / 1000));
  }, [
    profile,
    node?.id,
    node?.kind === 'machine' ? (node as MachineNode).recipeId : '',
    node?.kind === 'machine' ? (node as MachineNode).machineCount : 0,
    node?.kind === 'machine' ? (node as MachineNode).overclock : 0,
    node?.kind === 'machine' ? (node as MachineNode).somersloops : 0,
    node?.kind === 'machine' ? (node as MachineNode).purity : 'normal',
    node?.kind === 'machine' ? (node as MachineNode).autoScale : false,
    plannerConstraints,
    targetOutputItemId,
  ]);

  if (!profile || !node) return null;

  const handleDuplicate = () => {
    selectNode(node.id);
    duplicateSelection();
  };

  const handleDelete = () => {
    deleteNode(node.id);
    onClose?.();
  };

  return (
    <section
      className={`p-3 space-y-2.5 ${inPopover ? '' : 'border-b border-[var(--theme-border)]'}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--theme-primary)]">
          <Sliders className="w-3.5 h-3.5" />
          <span>Building Settings</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleDuplicate}
            className="p-1 rounded hover:bg-[var(--theme-surface-alt)] text-[var(--theme-text-muted)] hover:text-[var(--theme-text)] cursor-pointer"
            title="Duplicate Building (Ctrl+D)"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleDelete}
            className="p-1 rounded hover:bg-red-500/20 text-red-400 cursor-pointer"
            title="Delete Building"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded hover:bg-[var(--theme-surface-alt)] text-[var(--theme-text-muted)] hover:text-[var(--theme-text)] cursor-pointer"
              title="Close (Esc)"
              aria-label="Close Building Settings"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {nodeLookup?.isOutsideActiveScope && (
        <div
          className="flex items-center justify-between gap-2 rounded border px-2 py-1 text-[10px]"
          style={{
            backgroundColor: 'var(--theme-surface-alt)',
            borderColor: 'var(--theme-border)',
          }}
        >
          <span className="inline-flex items-center gap-1 min-w-0 truncate text-[var(--theme-text-muted)]">
            <Layers className="w-3 h-3 shrink-0 text-[var(--theme-accent)]" />
            <span className="truncate">
              Outpost:{' '}
              <strong className="text-[var(--theme-text)]">
                {nodeLookup.outpostLabels.join(' › ')}
              </strong>
            </span>
          </span>
          <button
            type="button"
            onClick={() => {
              setActiveSubGraphPath(nodeLookup.path, true);
              onClose?.();
            }}
            className="shrink-0 font-bold text-[var(--theme-accent)] hover:underline cursor-pointer"
            title="Jump to containing Outpost scope"
          >
            Open
          </button>
        </div>
      )}

      {node.kind === 'machine' && (() => {
        const mNode = node as MachineNode;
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

            {machineSupportsPurity(machine) && (() => {
              const activePurity: ResourceNodePurity = mNode.purity ?? 'normal';
              const purityOptions: Array<{
                id: ResourceNodePurity;
                label: string;
                mult: string;
                activeClass: string;
              }> = [
                {
                  id: 'impure',
                  label: 'Impure',
                  mult: '0.5×',
                  activeClass: 'bg-amber-600 text-white border-amber-500',
                },
                {
                  id: 'normal',
                  label: 'Normal',
                  mult: '1×',
                  activeClass: 'bg-sky-600 text-white border-sky-500',
                },
                {
                  id: 'pure',
                  label: 'Pure',
                  mult: '2×',
                  activeClass: 'bg-emerald-600 text-white border-emerald-500',
                },
              ];
              return (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[var(--theme-text-muted)]">
                    <span>Resource Node Purity</span>
                    <span className="font-mono font-bold text-[var(--theme-text)]">
                      {PURITY_MULTIPLIER[activePurity]}×
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {purityOptions.map((opt) => {
                      const isAct = activePurity === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => updateNode(mNode.id, { purity: opt.id })}
                          className={`rounded-md border px-1.5 py-1 text-[10px] font-bold transition cursor-pointer ${
                            isAct
                              ? opt.activeClass
                              : 'hover:border-[var(--theme-primary)] text-[var(--theme-text)]'
                          }`}
                          style={
                            !isAct
                              ? {
                                  backgroundColor: 'var(--theme-surface-alt)',
                                  borderColor: 'var(--theme-border)',
                                }
                              : undefined
                          }
                        >
                          {opt.label} ({opt.mult})
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            {recipe && (() => {
              const purityMult = eff?.purityMult ?? getNodePurityMultiplier(mNode, machine);
              const activePurity: ResourceNodePurity = mNode.purity ?? 'normal';
              return (
                <div
                  className="rounded-lg border px-2 py-1.5 space-y-1 text-[10px]"
                  style={{
                    backgroundColor: 'var(--theme-surface-alt)',
                    borderColor: 'var(--theme-border)',
                  }}
                >
                  <div className="flex items-center justify-between text-[var(--theme-text-muted)]">
                    <span className="font-bold uppercase tracking-wider">
                      1× Machine @ 100%
                      {machineSupportsPurity(machine) && activePurity !== 'normal'
                        ? ` (${activePurity})`
                        : ''}
                    </span>
                    <span className="font-mono">
                      {recipe.durationSec}s
                      {machine && machine.powerMW > 0 ? ` · ${machine.powerMW} MW` : ''}
                    </span>
                  </div>

                  {recipe.outputs.length > 0 && (
                    <div className="space-y-0.5 font-mono">
                      {recipe.outputs.map((out) => {
                        const it = profile.items[out.itemId];
                        const base100 = (out.amount / recipe.durationSec) * 60 * purityMult;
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
              );
            })()}

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-[var(--theme-text-muted)]">
                <span>Machine Count</span>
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
              </div>

              {(() => {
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

                if (upstreamMachines.length === 0 && upstreamSources.length === 0) return null;

                return (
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
                );
              })()}

              {mNode.autoScale ? (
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
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={rules?.noUnderclocking ? 1 : 0.1}
                    max={1000000}
                    step={rules?.noUnderclocking ? 1 : 0.5}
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
              )}
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-[var(--theme-text-muted)]">
                <span>
                  Overclock
                  {clockLocked && (
                    <span className="ml-1 text-[9px] font-bold uppercase text-amber-500">
                      (Locked 100%)
                    </span>
                  )}
                </span>
                <div className="flex items-center gap-1">
                  <input
                    type="number"
                    min={minPct}
                    max={maxPct}
                    step="any"
                    disabled={clockLocked}
                    value={Math.round(effOc * 10000) / 100}
                    onChange={(e) => {
                      const pct = Math.max(minPct, Math.min(maxPct, Number(e.target.value) || 100));
                      updateNode(mNode.id, { overclock: pct / 100 });
                    }}
                    className="w-18 rounded border px-1.5 py-0.5 text-right font-mono text-[11px] disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--theme-bg)',
                      borderColor: 'var(--theme-border)',
                    }}
                  />
                  <span>%</span>
                </div>
              </div>
              <input
                type="range"
                min={minPct}
                max={maxPct}
                step={1}
                disabled={clockLocked}
                value={Math.round(effOc * 100)}
                onChange={(e) =>
                  updateNode(mNode.id, { overclock: Number(e.target.value) / 100 })
                }
                className="w-full accent-[var(--theme-primary)] disabled:opacity-40"
              />
            </div>

            {/* Target Output Rate -> Auto-Calculate Overclock */}
            {recipe && recipe.outputs.length > 0 && (() => {
              const activeOutId = recipe.outputs.some((o) => o.itemId === targetOutputItemId)
                ? targetOutputItemId
                : recipe.outputs[0].itemId;
              const outItem = profile.items[activeOutId];
              const base100 = getRecipeOutputRatePerMachineAt100(
                recipe,
                machine,
                activeOutId,
                mNode.somersloops,
                mNode.purity,
                rules
              );
              const maxAtCap = base100 * (mNode.machineCount || 1) * maxOc;

              const applyTargetOverclock = () => {
                const desired = Number(targetRateDraft);
                if (!Number.isFinite(desired) || desired <= 0) return;
                const { machineCount, overclock } = computeOverclockForTargetOutput(
                  mNode,
                  recipe,
                  machine,
                  activeOutId,
                  desired,
                  true,
                  rules
                );
                updateNode(mNode.id, { autoScale: false, machineCount, overclock });
              };

              const applyAt100Clock = () => {
                const desired = Number(targetRateDraft);
                if (!Number.isFinite(desired) || desired <= 0) return;
                const { machineCount, overclock } = computeMachinesAt100ForTargetOutput(
                  mNode,
                  recipe,
                  machine,
                  activeOutId,
                  desired,
                  rules
                );
                updateNode(mNode.id, { autoScale: false, machineCount, overclock });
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

                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={applyTargetOverclock}
                      className="rounded px-2 py-1 text-[10px] font-bold text-white cursor-pointer"
                      style={{ backgroundColor: 'var(--theme-primary)' }}
                    >
                      Set Overclock
                    </button>
                    <button
                      type="button"
                      onClick={applyAt100Clock}
                      className="rounded border px-2 py-1 text-[10px] font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
                      style={{ borderColor: 'var(--theme-border)' }}
                    >
                      Match @ 100%
                    </button>
                  </div>
                </div>
              );
            })()}

            {maxSloops > 0 && (
              <label className="block space-y-1">
                <div className="flex justify-between text-[11px] text-[var(--theme-text-muted)]">
                  <span className="inline-flex items-center gap-1">
                    <Sparkles className="w-3 h-3 text-fuchsia-600 dark:text-fuchsia-400" /> Somersloops
                  </span>
                  <span className="font-mono font-semibold text-fuchsia-600 dark:text-fuchsia-400">
                    {mNode.somersloops} / {maxSloops} (
                    {(1 + mNode.somersloops / maxSloops).toFixed(2)}×)
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={maxSloops}
                  step={1}
                  value={mNode.somersloops}
                  onChange={(e) =>
                    updateNode(mNode.id, { somersloops: Number(e.target.value) })
                  }
                  className="w-full accent-fuchsia-500"
                />
              </label>
            )}
          </div>
        );
      })()}

      {(node.kind === 'splitter' ||
        node.kind === 'priority_splitter' ||
        node.kind === 'rate_splitter' ||
        node.kind === 'merger' ||
        node.kind === 'priority_merger') && (
        <div className="space-y-2 text-xs">
          <label className="block space-y-1">
            <span className="text-[11px] text-[var(--theme-text-muted)]">Label</span>
            <input
              type="text"
              value={node.label ?? ''}
              placeholder={node.kind.replace('_', ' ')}
              onChange={(e) =>
                updateNode(node.id, { label: e.target.value || undefined })
              }
              className="w-full rounded border px-2 py-1 text-xs"
              style={{
                backgroundColor: 'var(--theme-bg)',
                borderColor: 'var(--theme-border)',
              }}
            />
          </label>

          {node.kind === 'rate_splitter' && profileSupportsRateSplitter(profile) && (() => {
            const rsNode = node as RateSplitterNode;
            const limits = rsNode.outputLimits ?? [null, null, null];
            const updateLimit = (idx: 0 | 1 | 2, raw: string) => {
              const next: [number | null, number | null, number | null] = [
                limits[0] ?? null,
                limits[1] ?? null,
                limits[2] ?? null,
              ];
              if (!raw.trim()) {
                next[idx] = null;
              } else {
                const num = Number(raw);
                if (Number.isFinite(num) && num >= 0) next[idx] = num;
              }
              updateNode(rsNode.id, { outputLimits: next });
            };
            return (
              <div
                className="rounded-lg border p-2 space-y-1.5"
                style={{
                  backgroundColor: 'var(--theme-surface-alt)',
                  borderColor: 'var(--theme-border)',
                }}
              >
                <div className="text-[10px] font-bold uppercase text-sky-600 dark:text-sky-400">
                  Per-Output Rate Caps (/min, blank = Overflow)
                </div>
                {(['Left (Top)', 'Center (Mid)', 'Right (Bot)'] as const).map((lbl, i) => {
                  const idx = i as 0 | 1 | 2;
                  return (
                    <label key={lbl} className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-[var(--theme-text-muted)]">{lbl}</span>
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={limits[idx] !== null && limits[idx] !== undefined ? limits[idx] : ''}
                        onChange={(e) => updateLimit(idx, e.target.value)}
                        placeholder="∞ Overflow"
                        className="w-24 rounded border px-2 py-0.5 text-right font-mono text-xs"
                        style={{
                          backgroundColor: 'var(--theme-bg)',
                          borderColor: 'var(--theme-border)',
                        }}
                      />
                    </label>
                  );
                })}
              </div>
            );
          })()}

          {node.kind === 'splitter' && (
            <div
              className={
                profileSupportsRateSplitter(profile) ? 'grid grid-cols-2 gap-1.5' : 'block'
              }
            >
              <button
                type="button"
                onClick={() =>
                  updateNode(node.id, {
                    kind: 'priority_splitter',
                    label: 'Priority Splitter',
                  })
                }
                className="w-full rounded-md border px-2 py-1.5 text-[11px] font-semibold hover:border-emerald-500 text-emerald-600 dark:text-emerald-400 cursor-pointer"
                style={{ borderColor: 'var(--theme-border)' }}
              >
                Priority Split
              </button>
              {profileSupportsRateSplitter(profile) && (
                <button
                  type="button"
                  onClick={() => {
                    const rsMach = Object.values(profile.machines).find(
                      (m) => m.logisticsRole === 'rate_splitter'
                    );
                    if (!rsMach) return;
                    updateNode(node.id, {
                      kind: 'rate_splitter',
                      machineId: rsMach.id,
                      label: rsMach.name,
                      outputLimits: [null, null, null],
                    });
                  }}
                  className="w-full rounded-md border px-2 py-1.5 text-[11px] font-semibold hover:border-sky-500 text-sky-600 dark:text-sky-400 cursor-pointer"
                  style={{ borderColor: 'var(--theme-border)' }}
                >
                  Rate Splitter
                </button>
              )}
            </div>
          )}

          {(node.kind === 'priority_splitter' || node.kind === 'rate_splitter') && (
            <button
              type="button"
              onClick={() => updateNode(node.id, { kind: 'splitter', label: 'Splitter' })}
              className="w-full rounded-md border px-2.5 py-1.5 text-xs font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
              style={{ borderColor: 'var(--theme-border)' }}
            >
              Convert to Regular Splitter
            </button>
          )}

          {node.kind === 'merger' && (
            <button
              type="button"
              onClick={() =>
                updateNode(node.id, {
                  kind: 'priority_merger',
                  label: 'Priority Merger',
                })
              }
              className="w-full rounded-md border px-2.5 py-1.5 text-xs font-semibold hover:border-emerald-500 text-emerald-600 dark:text-emerald-400 cursor-pointer"
              style={{ borderColor: 'var(--theme-border)' }}
            >
              Upgrade to Priority Merger
            </button>
          )}

          {node.kind === 'priority_merger' && (
            <button
              type="button"
              onClick={() => updateNode(node.id, { kind: 'merger', label: 'Merger' })}
              className="w-full rounded-md border px-2.5 py-1.5 text-xs font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
              style={{ borderColor: 'var(--theme-border)' }}
            >
              Convert to Regular Merger
            </button>
          )}
        </div>
      )}

      {node.kind === 'source' && (() => {
        const sNode = node as SourceNode;
        return (
          <div className="space-y-2 text-xs">
            <label className="block space-y-1">
              <span className="text-[11px] text-[var(--theme-text-muted)]">Source Item</span>
              <select
                value={sNode.itemId}
                onChange={(e) => updateNode(sNode.id, { itemId: e.target.value })}
                className="w-full rounded border px-2 py-1 text-xs"
                style={{
                  backgroundColor: 'var(--theme-bg)',
                  borderColor: 'var(--theme-border)',
                }}
              >
                {allItems.map((it) => (
                  <option key={it.id} value={it.id}>
                    {it.name}
                    {it.aliases?.[0] ? ` [${it.aliases[0]}]` : ''}
                  </option>
                ))}
              </select>
            </label>
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-[var(--theme-text-muted)]">
                <span>Supply Rate (/min or m³/min)</span>
                <button
                  type="button"
                  onClick={() =>
                    updateNode(sNode.id, {
                      locked: !sNode.locked,
                      ...(!sNode.locked ? { autoSupply: false } : {}),
                    })
                  }
                  className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold border cursor-pointer ${
                    sNode.locked
                      ? 'bg-amber-500/15 border-amber-500/50 text-amber-700 dark:text-amber-300'
                      : 'border-[var(--theme-border)] text-[var(--theme-text-muted)] hover:text-[var(--theme-text)]'
                  }`}
                  title={
                    sNode.locked
                      ? 'Locked to this limit (Auto-Size All Upstream will cap at this rate)'
                      : 'Click to lock this resource to a fixed upper limit'
                  }
                >
                  {sNode.locked ? (
                    <>
                      <Lock className="w-3 h-3" /> Locked
                    </>
                  ) : (
                    <>
                      <Unlock className="w-3 h-3" /> Unlocked
                    </>
                  )}
                </button>
              </div>
              <input
                type="number"
                min={0}
                step={10}
                disabled={Boolean(sNode.autoSupply && !sNode.locked)}
                value={sNode.ratePerMin}
                onChange={(e) =>
                  updateNode(sNode.id, {
                    ratePerMin: Math.max(0, Number(e.target.value) || 0),
                    autoSupply: false,
                    locked: true,
                  })
                }
                className="w-full rounded border px-2 py-1 text-xs font-mono disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--theme-bg)',
                  borderColor: 'var(--theme-border)',
                }}
              />
              <label className="flex items-center gap-2 pt-0.5 cursor-pointer select-none text-[11px]">
                <input
                  type="checkbox"
                  checked={Boolean(sNode.autoSupply && !sNode.locked)}
                  onChange={(e) =>
                    updateNode(sNode.id, {
                      autoSupply: e.target.checked,
                      ...(e.target.checked ? { locked: false } : {}),
                    })
                  }
                  className="accent-[var(--theme-accent)]"
                />
                <span className="text-[var(--theme-text-muted)]">
                  Auto-Supply (unlimited demand)
                </span>
              </label>
            </div>

            {(() => {
              const extRecipes = Object.values(profile.recipes)
                .filter((r) => {
                  const m = profile.machines[r.machineId];
                  return (
                    machineSupportsPurity(m) &&
                    r.inputs.length === 0 &&
                    r.outputs.some((o) => o.itemId === sNode.itemId)
                  );
                })
                .sort((a, b) => {
                  const ra = (a.outputs[0]?.amount ?? 0) / a.durationSec;
                  const rb = (b.outputs[0]?.amount ?? 0) / b.durationSec;
                  return ra - rb;
                });
              if (extRecipes.length === 0) return null;
              return (
                <div
                  className="rounded-lg border p-2 space-y-1.5"
                  style={{
                    backgroundColor: 'var(--theme-surface-alt)',
                    borderColor: 'var(--theme-border)',
                  }}
                >
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
                    Node Purity Presets (100% Clock)
                  </div>
                  <div className="space-y-1">
                    {extRecipes.map((r) => {
                      const mach = profile.machines[r.machineId];
                      const out = r.outputs.find((o) => o.itemId === sNode.itemId)!;
                      const normalRate = (out.amount / r.durationSec) * 60;
                      const shortMach = (mach?.name ?? r.name)
                        .replace(/^Miner\s+/i, '')
                        .replace(/\s+Extractor$/i, '')
                        .replace(/\s+Pressurizer$/i, '');
                      return (
                        <div key={r.id} className="grid grid-cols-4 gap-1 items-center text-[10px]">
                          <span
                            className="font-semibold text-[var(--theme-text-muted)] truncate"
                            title={mach?.name}
                          >
                            {shortMach}
                          </span>
                          {(
                            [
                              { id: 'impure', label: 'Imp', mult: 0.5, cls: 'hover:border-amber-500 text-amber-600 dark:text-amber-400' },
                              { id: 'normal', label: 'Nrm', mult: 1.0, cls: 'hover:border-sky-500 text-sky-600 dark:text-sky-400' },
                              { id: 'pure', label: 'Pure', mult: 2.0, cls: 'hover:border-emerald-500 text-emerald-600 dark:text-emerald-400' },
                            ] as const
                          ).map((p) => {
                            const rate = Math.round(normalRate * p.mult * 100) / 100;
                            const isMatch =
                              !sNode.autoSupply && Math.abs(sNode.ratePerMin - rate) < 1e-3;
                            return (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() =>
                                  updateNode(sNode.id, {
                                    ratePerMin: rate,
                                    autoSupply: false,
                                    locked: true,
                                  })
                                }
                                className={`rounded border px-1 py-0.5 font-mono font-bold cursor-pointer transition ${
                                  isMatch ? 'text-white border-[var(--theme-primary)]' : p.cls
                                }`}
                                style={{
                                  backgroundColor: isMatch
                                    ? 'var(--theme-primary)'
                                    : 'var(--theme-bg)',
                                  borderColor: isMatch
                                    ? 'var(--theme-primary)'
                                    : 'var(--theme-border)',
                                }}
                                title={`${mach?.name} on ${p.id} node @ 100% = ${rate}/min`}
                              >
                                {p.label} {rate}
                              </button>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
          </div>
        );
      })()}

      {node.kind === 'sink' && (() => {
        const skNode = node as SinkNode;
        return (
          <div className="space-y-2 text-xs">
            <label className="block space-y-1">
              <span className="text-[11px] text-[var(--theme-text-muted)]">Label</span>
              <input
                type="text"
                value={skNode.label ?? ''}
                placeholder={
                  skNode.sinkMode === 'awesome'
                    ? getProfileAwesomeSinkName(profile)
                    : 'Target / Storage'
                }
                onChange={(e) => updateNode(skNode.id, { label: e.target.value || undefined })}
                className="w-full rounded border px-2 py-1 text-xs"
                style={{
                  backgroundColor: 'var(--theme-bg)',
                  borderColor: 'var(--theme-border)',
                }}
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] text-[var(--theme-text-muted)]">Endpoint Mode</span>
              <select
                value={skNode.sinkMode ?? 'storage'}
                onChange={(e) =>
                  updateNode(skNode.id, {
                    sinkMode: e.target.value as 'storage' | 'awesome',
                  })
                }
                className="w-full rounded border px-2 py-1 text-xs"
                style={{
                  backgroundColor: 'var(--theme-bg)',
                  borderColor: 'var(--theme-border)',
                }}
              >
                <option value="storage">Target Output / Fluid Drain (0 MW)</option>
                <option value="awesome">
                  {getProfileAwesomeSinkName(profile)} (30 MW + Points)
                </option>
              </select>
            </label>

            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(skNode.isOverflowSink)}
                onChange={(e) => updateNode(skNode.id, { isOverflowSink: e.target.checked })}
                className="accent-[var(--theme-primary)]"
              />
              <span>Overflow only (drains excess after consumers)</span>
            </label>
          </div>
        );
      })()}

      {node.kind === 'note' && (() => {
        const nNode = node as NoteNode;
        return (
          <div className="space-y-2 text-xs">
            <label className="block space-y-1">
              <span className="text-[11px] text-[var(--theme-text-muted)]">Note Title</span>
              <input
                type="text"
                value={nNode.title ?? ''}
                onChange={(e) => updateNode(nNode.id, { title: e.target.value })}
                className="w-full rounded border px-2 py-1 text-xs"
                style={{
                  backgroundColor: 'var(--theme-bg)',
                  borderColor: 'var(--theme-border)',
                }}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] text-[var(--theme-text-muted)]">Note Body</span>
              <textarea
                rows={4}
                value={nNode.text}
                onChange={(e) => updateNode(nNode.id, { text: e.target.value })}
                className="w-full rounded border px-2 py-1 text-xs resize-y"
                style={{
                  backgroundColor: 'var(--theme-bg)',
                  borderColor: 'var(--theme-border)',
                }}
              />
            </label>
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-[var(--theme-text-muted)]">Color:</span>
              {COLOR_SWATCHES.filter((c) => c.id).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => updateNode(nNode.id, { color: c.id })}
                  className={`w-5 h-5 rounded-full border-2 cursor-pointer ${
                    nNode.color === c.id
                      ? 'border-[var(--theme-surface)] ring-2 ring-[var(--theme-text)] scale-110'
                      : 'border-transparent'
                  }`}
                  style={{ backgroundColor: c.hex }}
                  title={c.label}
                />
              ))}
            </div>
          </div>
        );
      })()}

      {node.kind === 'subgraph' && (() => {
        const sgNode = node as SubGraphNode;
        return (
          <div className="space-y-2 text-xs">
            <label className="block space-y-1">
              <span className="text-[11px] text-[var(--theme-text-muted)]">Outpost Name</span>
              <input
                type="text"
                value={sgNode.label}
                onChange={(e) => updateNode(sgNode.id, { label: e.target.value })}
                className="w-full rounded border px-2 py-1 text-xs"
                style={{
                  backgroundColor: 'var(--theme-bg)',
                  borderColor: 'var(--theme-border)',
                }}
              />
            </label>

            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-[var(--theme-text-muted)]">Color:</span>
              {COLOR_SWATCHES.map((c) => (
                <button
                  key={c.id || 'default'}
                  type="button"
                  onClick={() => updateNode(sgNode.id, { color: c.id || undefined })}
                  className={`w-5 h-5 rounded-full border-2 cursor-pointer ${
                    (sgNode.color ?? '') === c.id
                      ? 'border-[var(--theme-surface)] ring-2 ring-[var(--theme-text)] scale-110'
                      : 'border-transparent'
                  }`}
                  style={{ backgroundColor: c.hex }}
                  title={c.label}
                />
              ))}
            </div>

            {(sgNode.inputPorts.length > 0 || sgNode.outputPorts.length > 0) && (
              <div className="space-y-1 pt-1">
                <div className="text-[10px] font-bold uppercase text-[var(--theme-text-muted)]">
                  Boundary Ports
                </div>
                {sgNode.inputPorts.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between text-[11px] rounded border px-2 py-0.5 border-[var(--theme-border)]"
                  >
                    <span className="truncate">IN: {p.label}</span>
                    <button
                      type="button"
                      onClick={() => removeSubGraphPort(sgNode.id, p.id)}
                      className="p-0.5 text-red-400 hover:bg-red-500/20 rounded cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
                {sgNode.outputPorts.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between text-[11px] rounded border px-2 py-0.5 border-[var(--theme-border)]"
                  >
                    <span className="truncate">OUT: {p.label}</span>
                    <button
                      type="button"
                      onClick={() => removeSubGraphPort(sgNode.id, p.id)}
                      className="p-0.5 text-red-400 hover:bg-red-500/20 rounded cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                enterSubGraph(sgNode.id);
                onClose?.();
              }}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-bold text-white cursor-pointer"
              style={{ backgroundColor: 'var(--theme-primary)' }}
            >
              <Layers className="w-3.5 h-3.5" /> Open Outpost Sub-Graph
            </button>
          </div>
        );
      })()}

      {(nodeLookup?.path.length ?? 0) > 0 && node.kind === 'machine' && (() => {
        const mNode = node as MachineNode;
        const recipe = profile.recipes[mNode.recipeId];
        const nodeScopePath = nodeLookup?.path ?? activePath;
        if (!recipe) return null;
        return (
          <div className="pt-2 border-t border-[var(--theme-border)] space-y-1.5 text-[11px]">
            <div className="flex items-center gap-1 font-semibold text-[var(--theme-text-muted)]">
              <ArrowRightLeft className="w-3 h-3" />
              <span>Expose on Parent Outpost</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {recipe.inputs.map((inp) => {
                const it = profile.items[inp.itemId];
                return (
                  <button
                    key={`exp-in-${inp.itemId}`}
                    type="button"
                    onClick={() =>
                      exposePortOnCurrentSubGraph(
                        'input',
                        mNode.id,
                        inp.itemId,
                        it?.name ?? inp.itemId,
                        `in-${inp.itemId}`,
                        nodeScopePath
                      )
                    }
                    className="rounded border px-2 py-0.5 text-[10px] hover:border-[var(--theme-primary)] cursor-pointer"
                    style={{ borderColor: 'var(--theme-border)' }}
                  >
                    + In: {it?.name ?? inp.itemId}
                  </button>
                );
              })}
              {recipe.outputs.map((out) => {
                const it = profile.items[out.itemId];
                return (
                  <button
                    key={`exp-out-${out.itemId}`}
                    type="button"
                    onClick={() =>
                      exposePortOnCurrentSubGraph(
                        'output',
                        mNode.id,
                        out.itemId,
                        it?.name ?? out.itemId,
                        `out-${out.itemId}`,
                        nodeScopePath
                      )
                    }
                    className="rounded border px-2 py-0.5 text-[10px] hover:border-[var(--theme-primary)] cursor-pointer"
                    style={{ borderColor: 'var(--theme-border)' }}
                  >
                    + Out: {it?.name ?? out.itemId}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })()}
    </section>
  );
}
