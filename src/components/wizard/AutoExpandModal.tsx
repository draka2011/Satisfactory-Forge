import { useEffect, useMemo, useState } from 'react';
import { Layers, Loader2, Play, Search, Sparkles, X } from 'lucide-react';
import { useFactoryStore } from '../../store/factoryStore';
import {
  formatItemRateUnit,
  getDisplayAlias,
  getMaxProfileTier,
  searchItems,
} from '../../utils/search';
import { solverClient } from '../../solver/workerClient';
import type { WizardPlanResult } from '../../wizard/planner';
import { snapRational } from '../../solver/rational';

export function AutoExpandModal() {
  const profile = useFactoryStore((s) => s.profile);
  const wizardOpen = useFactoryStore((s) => s.wizardOpen);
  const storeMaxTier = useFactoryStore((s) => s.maxUnlockedTier);
  const storeAllowAlts = useFactoryStore((s) => s.allowAlternates);

  const setWizardOpen = useFactoryStore((s) => s.setWizardOpen);
  const insertGraphFragment = useFactoryStore((s) => s.insertGraphFragment);

  const [itemSearch, setItemSearch] = useState('');
  const [targetItemId, setTargetItemId] = useState('');
  const [targetRate, setTargetRate] = useState(30);
  const [maxTier, setMaxTier] = useState(storeMaxTier);
  const [allowAlternates, setAllowAlternates] = useState(storeAllowAlts);
  const [preferredRecipeId, setPreferredRecipeId] = useState('');
  const [wrapAsOutpost, setWrapAsOutpost] = useState(false);
  const [outpostName, setOutpostName] = useState('');

  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [tierNotice, setTierNotice] = useState<string | null>(null);
  const [preview, setPreview] = useState<WizardPlanResult | null>(null);

  const maxProfileTier = useMemo(() => (profile ? getMaxProfileTier(profile) : 10), [profile]);

  // Minimum unlock tier per craftable item (preferring Standard recipe tier so normal recipes always unlock cleanly)
  const itemUnlockTierMap = useMemo(() => {
    const stdMin = new Map<string, number>();
    const anyMin = new Map<string, number>();
    if (!profile) return { stdMin, anyMin };
    for (const r of Object.values(profile.recipes)) {
      const m = profile.machines[r.machineId];
      if (!m || m.category === 'power') continue;
      for (const o of r.outputs) {
        const prevAny = anyMin.get(o.itemId);
        if (prevAny === undefined || r.tier < prevAny) anyMin.set(o.itemId, r.tier);
        if (!r.isAlternate) {
          const prevStd = stdMin.get(o.itemId);
          if (prevStd === undefined || r.tier < prevStd) stdMin.set(o.itemId, r.tier);
        }
      }
    }
    return { stdMin, anyMin };
  }, [profile]);

  const getRequiredTierForItem = (itemId: string): number =>
    itemUnlockTierMap.stdMin.get(itemId) ?? itemUnlockTierMap.anyMin.get(itemId) ?? 0;

  const craftableItems = useMemo(() => {
    if (!profile) return [];
    const producedSet = new Set<string>(itemUnlockTierMap.anyMin.keys());
    return searchItems(profile, itemSearch).filter((it) => producedSet.has(it.id));
  }, [profile, itemSearch, itemUnlockTierMap]);

  // Initialize default target item when modal opens or profile switches
  useEffect(() => {
    if (!wizardOpen || !profile) return;
    const cap = getMaxProfileTier(profile);
    let nextTarget = targetItemId;
    if (!nextTarget || !profile.items[nextTarget]) {
      nextTarget = craftableItems[0]?.id ?? Object.keys(profile.items)[0] ?? '';
      setTargetItemId(nextTarget);
      setPreferredRecipeId('');
    }
    const reqTier = nextTarget ? getRequiredTierForItem(nextTarget) : 0;
    const baseTier = Math.min(storeMaxTier, cap);
    if (reqTier > baseTier) {
      setMaxTier(Math.min(reqTier, cap));
      setTierNotice(
        `Tier raised to ≤ ${Math.min(reqTier, cap)} so standard recipes for ${profile.items[nextTarget]?.name ?? nextTarget} are available.`
      );
    } else {
      setMaxTier(baseTier);
      setTierNotice(null);
    }
    setAllowAlternates(storeAllowAlts);
    setPreview(null);
    setPlanError(null);
  }, [wizardOpen, profile, storeMaxTier, storeAllowAlts]);

  const candidateRecipes = useMemo(() => {
    if (!profile || !targetItemId) return [];
    return Object.values(profile.recipes)
      .filter((r) => {
        const m = profile.machines[r.machineId];
        return (
          m &&
          m.category !== 'power' &&
          r.outputs.some((o) => o.itemId === targetItemId) &&
          r.tier <= maxTier &&
          (allowAlternates || !r.isAlternate)
        );
      })
      .sort((a, b) => {
        // Always list Standard recipes first, then Alternates, sorted by tier & name
        if (a.isAlternate !== b.isAlternate) return a.isAlternate ? 1 : -1;
        if (a.tier !== b.tier) return a.tier - b.tier;
        return a.name.localeCompare(b.name);
      });
  }, [profile, targetItemId, maxTier, allowAlternates]);

  const requiredTargetTier = targetItemId ? getRequiredTierForItem(targetItemId) : 0;
  const targetLockedByTier = Boolean(targetItemId) && candidateRecipes.length === 0 && requiredTargetTier > maxTier;

  if (!wizardOpen || !profile) return null;

  const targetItem = profile.items[targetItemId];

  const handleComputePlan = async () => {
    if (!targetItemId) return;
    setPlanning(true);
    setPlanError(null);
    try {
      const result = await solverClient.plan(profile, {
        targetItemId,
        targetRatePerMin: targetRate,
        maxTier,
        allowAlternates,
        preferredRecipeByItem: preferredRecipeId
          ? { [targetItemId]: preferredRecipeId }
          : undefined,
        constraints: useFactoryStore.getState().plannerConstraints,
      });
      setPreview(result);
    } catch (err) {
      setPlanError(err instanceof Error ? err.message : String(err));
      setPreview(null);
    } finally {
      setPlanning(false);
    }
  };

  const selectTargetItem = (nextId: string) => {
    setTargetItemId(nextId);
    setPreferredRecipeId('');
    setPreview(null);
    setPlanError(null);
    const reqTier = getRequiredTierForItem(nextId);
    if (reqTier > maxTier) {
      const bumped = Math.min(reqTier, maxProfileTier);
      setMaxTier(bumped);
      setTierNotice(
        `Auto-raised Tier filter to ≤ ${bumped} so standard recipes for ${profile.items[nextId]?.name ?? nextId} are unlocked.`
      );
    } else {
      setTierNotice(null);
    }
  };

  const handleInsert = () => {
    if (!preview) return;
    const label = wrapAsOutpost
      ? outpostName.trim() || `${targetItem?.name ?? 'Production'} (${targetRate}/m)`
      : undefined;
    insertGraphFragment(preview.graph, label);
    setWizardOpen(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
      <div
        className="w-full max-w-2xl rounded-2xl border shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        style={{
          backgroundColor: 'var(--theme-surface)',
          borderColor: 'var(--theme-border)',
          color: 'var(--theme-text)',
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between px-5 py-3.5 border-b"
          style={{
            backgroundColor: 'var(--theme-surface-alt)',
            borderColor: 'var(--theme-border)',
          }}
        >
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-[var(--theme-primary)]" />
            <div>
              <h2 className="text-sm font-bold font-display">Auto-Expand Production Chain Wizard</h2>
              <p className="text-[11px] text-[var(--theme-text-muted)]">
                Stateless LP recipe planner + Dagre auto-layout ({profile.name})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setWizardOpen(false)}
            className="p-1.5 rounded-lg hover:bg-[var(--theme-surface)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {/* Item Search + Selection */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold text-[var(--theme-text-muted)]">
                Target Item (Bilingual Search)
              </label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--theme-text-muted)]" />
                <input
                  type="text"
                  value={itemSearch}
                  onChange={(e) => setItemSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && craftableItems.length > 0) {
                      e.preventDefault();
                      selectTargetItem(craftableItems[0].id);
                    }
                  }}
                  placeholder="Filter items or [vanilla aliases]…"
                  className="w-full rounded-md border pl-8 pr-2.5 py-1.5 text-xs outline-none focus:border-[var(--theme-primary)]"
                  style={{
                    backgroundColor: 'var(--theme-bg)',
                    borderColor: 'var(--theme-border)',
                  }}
                />
              </div>
              <div
                role="listbox"
                aria-label="Target Item"
                className="h-44 overflow-y-auto rounded-md border p-1 space-y-0.5 text-xs"
                style={{
                  backgroundColor: 'var(--theme-bg)',
                  borderColor: 'var(--theme-border)',
                }}
              >
                {craftableItems.length === 0 ? (
                  <div className="px-2 py-4 text-center text-[11px] text-[var(--theme-text-muted)]">
                    No matching craftable items.
                  </div>
                ) : (
                  craftableItems.map((it) => {
                    const alias = getDisplayAlias(it.aliases);
                    const itemTier = getRequiredTierForItem(it.id);
                    const isSelected = it.id === targetItemId;
                    return (
                      <button
                        key={it.id}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => selectTargetItem(it.id)}
                        className={`w-full flex items-center justify-between gap-2 rounded px-2 py-1 text-left transition cursor-pointer ${
                          isSelected
                            ? 'text-white font-semibold'
                            : 'hover:bg-[var(--theme-surface-alt)] text-[var(--theme-text)]'
                        }`}
                        style={
                          isSelected
                            ? { backgroundColor: 'var(--theme-primary)' }
                            : undefined
                        }
                      >
                        <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                          {it.icon && (
                            <img
                              src={it.icon}
                              alt=""
                              className="w-4 h-4 object-contain shrink-0"
                            />
                          )}
                          <span className="truncate">
                            {it.name}
                            {alias ? (
                              <span
                                className={
                                  isSelected
                                    ? ' opacity-85'
                                    : ' text-[var(--theme-text-muted)]'
                                }
                              >
                                {' '}
                                [{alias}]
                              </span>
                            ) : null}
                          </span>
                        </span>
                        <span
                          className={`shrink-0 font-mono text-[10px] px-1 py-0.5 rounded ${
                            isSelected
                              ? 'bg-black/20 text-white'
                              : 'bg-[var(--theme-surface)] text-[var(--theme-text-muted)]'
                          }`}
                        >
                          T{itemTier}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-[var(--theme-text-muted)]">
                  Target Output Rate ({formatItemRateUnit(targetItem)})
                </span>
                <input
                  type="number"
                  min={0.5}
                  max={10000}
                  step={5}
                  value={targetRate}
                  onChange={(e) => {
                    setTargetRate(Math.max(0.5, Number(e.target.value) || 10));
                    setPreview(null);
                  }}
                  className="w-full rounded-md border px-2.5 py-1.5 text-sm font-mono font-bold"
                  style={{
                    backgroundColor: 'var(--theme-bg)',
                    borderColor: 'var(--theme-border)',
                  }}
                />
              </label>

              <div className="space-y-1">
                <div className="flex justify-between text-[11px] text-[var(--theme-text-muted)]">
                  <span>Unlocked Milestone Tier</span>
                  <span className="font-bold text-[var(--theme-text)]">
                    Tier ≤ {Math.min(maxTier, maxProfileTier)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={maxProfileTier}
                  value={Math.min(maxTier, maxProfileTier)}
                  onChange={(e) => {
                    setMaxTier(Number(e.target.value));
                    setTierNotice(null);
                    setPreview(null);
                    setPlanError(null);
                  }}
                  className="w-full accent-[var(--theme-primary)]"
                />
                {tierNotice && (
                  <p className="text-[10px] text-sky-400 leading-snug">{tierNotice}</p>
                )}
              </div>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowAlternates}
                  onChange={(e) => {
                    setAllowAlternates(e.target.checked);
                    setPreview(null);
                    setPlanError(null);
                  }}
                  className="accent-[var(--theme-primary)]"
                />
                <span>Allow Alternate Recipes</span>
              </label>

              {targetLockedByTier ? (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] text-amber-300 flex items-center justify-between gap-2">
                  <span>
                    <strong>{targetItem?.name}</strong> unlocks at{' '}
                    <strong>Tier {requiredTargetTier}</strong> (currently Tier ≤ {maxTier}).
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setMaxTier(Math.min(requiredTargetTier, maxProfileTier));
                      setTierNotice(null);
                      setPlanError(null);
                      setPreview(null);
                    }}
                    className="shrink-0 rounded px-2 py-1 text-[10px] font-bold bg-amber-500 text-slate-950 cursor-pointer hover:opacity-90"
                  >
                    Set Tier {requiredTargetTier}
                  </button>
                </div>
              ) : (
                candidateRecipes.length > 0 && (() => {
                  const previewRecipe =
                    (preferredRecipeId ? profile.recipes[preferredRecipeId] : null) ??
                    candidateRecipes[0];
                  const previewMachine = previewRecipe
                    ? profile.machines[previewRecipe.machineId]
                    : undefined;
                  const targetOutEntry = previewRecipe?.outputs.find(
                    (o) => o.itemId === targetItemId
                  );
                  const targetOutRate100 =
                    previewRecipe && targetOutEntry
                      ? (targetOutEntry.amount / previewRecipe.durationSec) * 60
                      : 0;
                  const previewMachinesNeeded =
                    targetOutRate100 > 0 ? targetRate / targetOutRate100 : 0;

                  const formatTargetRateOption = (r: (typeof candidateRecipes)[number]) => {
                    const out = r.outputs.find((o) => o.itemId === targetItemId) ?? r.outputs[0];
                    if (!out) return '';
                    const rate = (out.amount / r.durationSec) * 60;
                    const it = profile.items[out.itemId];
                    return ` — ${snapRational(rate).formatted}${formatItemRateUnit(it)} @ 100%`;
                  };

                  return (
                    <div className="space-y-2">
                      <label className="block space-y-1">
                        <span className="text-[11px] font-semibold text-[var(--theme-text-muted)]">
                          Preferred Target Recipe (Optional)
                        </span>
                        <select
                          value={preferredRecipeId}
                          onChange={(e) => {
                            setPreferredRecipeId(e.target.value);
                            setPreview(null);
                            setPlanError(null);
                          }}
                          className="w-full rounded-md border px-2 py-1.5 text-xs"
                          style={{
                            backgroundColor: 'var(--theme-bg)',
                            borderColor: 'var(--theme-border)',
                          }}
                        >
                          <option value="">
                            {allowAlternates
                              ? 'Auto-select optimal recipe'
                              : `Standard: ${candidateRecipes[0].name}${formatTargetRateOption(candidateRecipes[0])}`}
                          </option>
                          {candidateRecipes.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name} ({profile.machines[r.machineId]?.name})
                              {formatTargetRateOption(r)} · T{r.tier}
                              {r.isAlternate ? ' [ALT]' : ' [Standard]'}
                            </option>
                          ))}
                        </select>
                      </label>

                      {previewRecipe && (
                        <div
                          className="rounded-lg border px-2.5 py-2 space-y-1.5 text-[11px]"
                          style={{
                            backgroundColor: 'var(--theme-bg)',
                            borderColor: 'var(--theme-border)',
                          }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 min-w-0 font-semibold text-[var(--theme-text)]">
                              {previewMachine?.icon && (
                                <img
                                  src={previewMachine.icon}
                                  alt=""
                                  className="w-4 h-4 object-contain shrink-0"
                                />
                              )}
                              <span className="truncate">
                                1× {previewMachine?.name ?? 'Machine'} @ 100%
                              </span>
                            </span>
                            <span className="font-mono text-[10px] text-[var(--theme-text-muted)] shrink-0">
                              {previewRecipe.durationSec}s
                              {previewMachine && previewMachine.powerMW > 0
                                ? ` · ${previewMachine.powerMW} MW`
                                : ''}
                            </span>
                          </div>

                          <div className="space-y-0.5 text-[10px] font-mono">
                            {previewRecipe.outputs.map((out) => {
                              const it = profile.items[out.itemId];
                              const rate = (out.amount / previewRecipe.durationSec) * 60;
                              const isTarget = out.itemId === targetItemId;
                              return (
                                <div
                                  key={`out-${out.itemId}`}
                                  className="flex items-center justify-between gap-2"
                                >
                                  <span
                                    className={`inline-flex items-center gap-1 min-w-0 truncate ${
                                      isTarget
                                        ? 'font-bold text-[var(--theme-primary)]'
                                        : 'text-[var(--theme-text-muted)]'
                                    }`}
                                  >
                                    <span>Out:</span>
                                    {it?.icon && (
                                      <img
                                        src={it.icon}
                                        alt=""
                                        className="w-3.5 h-3.5 object-contain shrink-0"
                                      />
                                    )}
                                    <span className="truncate">{it?.name ?? out.itemId}</span>
                                  </span>
                                  <span
                                    className={`shrink-0 ${
                                      isTarget
                                        ? 'font-bold text-[var(--theme-primary)]'
                                        : 'text-[var(--theme-text)]'
                                    }`}
                                  >
                                    {snapRational(rate).formatted}
                                    {formatItemRateUnit(it)}
                                  </span>
                                </div>
                              );
                            })}
                            {previewRecipe.inputs.map((inp) => {
                              const it = profile.items[inp.itemId];
                              const rate = (inp.amount / previewRecipe.durationSec) * 60;
                              return (
                                <div
                                  key={`in-${inp.itemId}`}
                                  className="flex items-center justify-between gap-2 text-[var(--theme-text-muted)]"
                                >
                                  <span className="inline-flex items-center gap-1 min-w-0 truncate">
                                    <span>In:</span>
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
                                    {snapRational(rate).formatted}
                                    {formatItemRateUnit(it)}
                                  </span>
                                </div>
                              );
                            })}
                          </div>

                          {targetOutRate100 > 0 && (
                            <div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--theme-border)] text-[10px]">
                              <span className="text-[var(--theme-text-muted)]">
                                At target ({snapRational(targetRate).formatted}
                                {formatItemRateUnit(targetItem)}):{' '}
                                <strong className="font-mono text-[var(--theme-text)]">
                                  {snapRational(previewMachinesNeeded).formatted}×
                                </strong>
                              </span>
                              {Math.abs(targetRate - targetOutRate100) > 1e-3 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTargetRate(Math.round(targetOutRate100 * 1000) / 1000);
                                    setPreview(null);
                                  }}
                                  className="font-semibold text-[var(--theme-accent)] hover:underline cursor-pointer shrink-0"
                                  title="Set target output rate to match 1 machine at 100%"
                                >
                                  Use 1× ({snapRational(targetOutRate100).formatted})
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()
              )}

              <div className="pt-1 space-y-1.5 border-t border-[var(--theme-border)]">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={wrapAsOutpost}
                    onChange={(e) => setWrapAsOutpost(e.target.checked)}
                    className="accent-[var(--theme-primary)]"
                  />
                  <span className="inline-flex items-center gap-1 font-medium">
                    <Layers className="w-3.5 h-3.5 text-[var(--theme-primary)]" />
                    Wrap generated chain in a Sub-Graph Outpost
                  </span>
                </label>
                {wrapAsOutpost && (
                  <input
                    type="text"
                    value={outpostName}
                    onChange={(e) => setOutpostName(e.target.value)}
                    placeholder={`${targetItem?.name ?? 'Outpost'} (${targetRate}/min)`}
                    className="w-full rounded-md border px-2.5 py-1 text-xs"
                    style={{
                      backgroundColor: 'var(--theme-bg)',
                      borderColor: 'var(--theme-border)',
                    }}
                  />
                )}
              </div>
            </div>
          </div>

          {planError && (
            <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-2.5 text-red-400">
              {planError}
            </div>
          )}

          {/* Plan Preview */}
          {preview && (
            <div
              className="rounded-xl border p-3.5 space-y-3"
              style={{
                backgroundColor: 'var(--theme-surface-alt)',
                borderColor: 'var(--theme-border)',
              }}
            >
              <div className="flex items-center justify-between">
                <span className="font-bold text-xs uppercase tracking-wider text-[var(--theme-primary)]">
                  Calculated Production Plan
                </span>
                <span className="text-[11px] font-mono text-[var(--theme-text-muted)]">
                  {preview.graph.nodes.length} nodes • {preview.graph.edges.length} belts/pipes
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <div className="text-[10px] font-bold uppercase text-[var(--theme-text-muted)] mb-1">
                    Raw Inputs
                  </div>
                  <div className="space-y-1">
                    {preview.summary.rawInputs.map((r) => {
                      const it = profile.items[r.itemId];
                      return (
                        <div key={r.itemId} className="flex items-center justify-between text-[11px]">
                          <span className="truncate">{it?.name ?? r.itemId}</span>
                          <span className="font-mono font-semibold">
                            {snapRational(r.ratePerMin).formatted}
                            {formatItemRateUnit(it)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="text-[10px] font-bold uppercase text-[var(--theme-text-muted)] mb-1">
                    Machines ({preview.summary.selectedRecipes.length} stages)
                  </div>
                  <div className="space-y-1 max-h-28 overflow-y-auto">
                    {preview.summary.selectedRecipes.map((sr) => {
                      const rec = profile.recipes[sr.recipeId];
                      const mach = rec ? profile.machines[rec.machineId] : undefined;
                      return (
                        <div key={sr.recipeId} className="flex items-center justify-between text-[11px]">
                          <span className="truncate">
                            {rec?.name} ({mach?.name})
                          </span>
                          <span className="font-mono font-bold text-[var(--theme-primary)]">
                            {snapRational(sr.machineCount).formatted}×
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-end gap-2 px-5 py-3 border-t"
          style={{
            backgroundColor: 'var(--theme-surface-alt)',
            borderColor: 'var(--theme-border)',
          }}
        >
          <button
            type="button"
            onClick={() => setWizardOpen(false)}
            className="rounded-lg border px-3.5 py-1.5 text-xs font-semibold hover:bg-[var(--theme-surface)] cursor-pointer"
            style={{ borderColor: 'var(--theme-border)' }}
          >
            Cancel
          </button>

          <button
            type="button"
            disabled={planning || !targetItemId || targetLockedByTier}
            onClick={handleComputePlan}
            className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-xs font-bold hover:border-[var(--theme-primary)] disabled:opacity-50 cursor-pointer"
            style={{
              backgroundColor: 'var(--theme-surface)',
              borderColor: 'var(--theme-border)',
            }}
          >
            {planning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            <span>Calculate Chain</span>
          </button>

          <button
            type="button"
            disabled={!preview}
            onClick={handleInsert}
            className="inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-bold text-white shadow disabled:opacity-40 cursor-pointer"
            style={{ backgroundColor: 'var(--theme-primary)' }}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Insert onto Canvas</span>
          </button>
        </div>
      </div>
    </div>
  );
}
