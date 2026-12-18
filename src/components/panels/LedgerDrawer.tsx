import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Flame,
  Layers,
  Package,
  ShieldAlert,
  Sliders,
  Sparkles,
  Target,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type { MachineNode, SinkNode, SourceNode, SubGraphNode } from '../../types/graph';
import { getScopeAtPath, useFactoryStore } from '../../store/factoryStore';
import { formatItemRateUnit, searchItems } from '../../utils/search';
import {
  computeMachinesAt100ForTargetOutput,
  computeOverclockForTargetOutput,
  getRecipeOutputRatePerMachineAt100,
} from '../../utils/overclock';
import { snapRational } from '../../solver/rational';

export function LedgerDrawer() {
  const profile = useFactoryStore((s) => s.profile);
  const graph = useFactoryStore((s) => s.graph);
  const activePath = useFactoryStore((s) => s.activeSubGraphPath);
  const selectedNodeIds = useFactoryStore((s) => s.selectedNodeIds);
  const selectedNodeId = useFactoryStore((s) => s.selectedNodeId);
  const solverResult = useFactoryStore((s) => s.solverResult);

  const updateNode = useFactoryStore((s) => s.updateNode);
  const deleteNode = useFactoryStore((s) => s.deleteNode);
  const deleteNodes = useFactoryStore((s) => s.deleteNodes);
  const wrapNodesInSubGraph = useFactoryStore((s) => s.wrapNodesInSubGraph);
  const setSelectedNodeIds = useFactoryStore((s) => s.setSelectedNodeIds);
  const enterSubGraph = useFactoryStore((s) => s.enterSubGraph);
  const selectEdge = useFactoryStore((s) => s.selectEdge);
  const exposePortOnCurrentSubGraph = useFactoryStore((s) => s.exposePortOnCurrentSubGraph);
  const removeSubGraphPort = useFactoryStore((s) => s.removeSubGraphPort);

  const scope = useMemo(() => getScopeAtPath(graph, activePath), [graph, activePath]);
  const selectedNode = useMemo(
    () => scope.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [scope.nodes, selectedNodeId]
  );

  const allItems = useMemo(() => (profile ? searchItems(profile, '') : []), [profile]);

  // Local draft string for exact target output rate editing (so user can type freely before Enter/Apply)
  const [targetOutputItemId, setTargetOutputItemId] = useState<string>('');
  const [targetRateDraft, setTargetRateDraft] = useState<string>('');

  useEffect(() => {
    if (!profile || !selectedNode || selectedNode.kind !== 'machine') {
      setTargetOutputItemId('');
      setTargetRateDraft('');
      return;
    }
    const mNode = selectedNode as MachineNode;
    const rec = profile.recipes[mNode.recipeId];
    const mach = rec ? profile.machines[rec.machineId] : undefined;
    if (!rec || rec.outputs.length === 0) {
      setTargetOutputItemId('');
      setTargetRateDraft('');
      return;
    }
    const chosenItemId =
      rec.outputs.some((o) => o.itemId === targetOutputItemId)
        ? targetOutputItemId
        : rec.outputs[0].itemId;
    setTargetOutputItemId(chosenItemId);
    const base100 = getRecipeOutputRatePerMachineAt100(rec, mach, chosenItemId, mNode.somersloops);
    const currentTotal = base100 * (mNode.machineCount || 1) * (mNode.overclock || 1);
    setTargetRateDraft(String(Math.round(currentTotal * 1000) / 1000));
  }, [
    profile,
    selectedNode?.id,
    selectedNode?.kind === 'machine' ? (selectedNode as MachineNode).recipeId : '',
    selectedNode?.kind === 'machine' ? (selectedNode as MachineNode).machineCount : 0,
    selectedNode?.kind === 'machine' ? (selectedNode as MachineNode).overclock : 0,
    selectedNode?.kind === 'machine' ? (selectedNode as MachineNode).somersloops : 0,
    targetOutputItemId,
  ]);

  const activeDiagnostics = useMemo(() => {
    if (!solverResult) return [];
    const list: Array<{ edgeId: string; code: string; message: string; severity: 'error' | 'warning' }> = [];
    for (const [edgeId, diags] of Object.entries(solverResult.diagnosticsByEdge)) {
      for (const d of diags) {
        list.push({ edgeId, code: d.code, message: d.message, severity: d.severity });
      }
    }
    return list;
  }, [solverResult]);

  if (!profile) return null;

  const power = solverResult?.power;
  const hasVariablePower =
    power && Math.abs(power.consumedMaxMW - power.consumedMinMW) > 0.1;

  return (
    <aside
      className="w-80 shrink-0 flex flex-col border-l h-full overflow-y-auto"
      style={{
        backgroundColor: 'var(--theme-surface)',
        borderColor: 'var(--theme-border)',
        color: 'var(--theme-text)',
      }}
    >
      {/* Multi-Selection Batch Actions */}
      {selectedNodeIds.length >= 2 && (
        <section
          className="p-3 border-b border-[var(--theme-border)] space-y-2 text-xs"
          style={{ backgroundColor: 'var(--theme-surface-alt)' }}
        >
          <div className="flex items-center justify-between">
            <span className="font-bold text-[var(--theme-primary)]">
              {selectedNodeIds.length} Buildings Selected
            </span>
            <button
              type="button"
              onClick={() => setSelectedNodeIds([])}
              className="text-[10px] underline text-[var(--theme-text-muted)] cursor-pointer"
            >
              Clear
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => {
                wrapNodesInSubGraph(
                  selectedNodeIds,
                  `Outpost ${Math.floor(Math.random() * 90 + 10)}`
                );
                setSelectedNodeIds([]);
              }}
              className="inline-flex items-center justify-center gap-1 rounded px-2 py-1.5 text-[11px] font-bold text-white cursor-pointer"
              style={{ backgroundColor: 'var(--theme-primary)' }}
            >
              <Layers className="w-3.5 h-3.5" /> Wrap Outpost
            </button>
            <button
              type="button"
              onClick={() => deleteNodes(selectedNodeIds)}
              className="inline-flex items-center justify-center gap-1 rounded border border-red-500/40 bg-red-500/15 px-2 py-1.5 text-[11px] font-bold text-red-400 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete All
            </button>
          </div>
        </section>
      )}

      {/* Selected Building / Node Inspector */}
      {!selectedNode && selectedNodeIds.length === 0 && (
        <section
          className="p-3 border-b border-[var(--theme-border)] text-[11px] text-[var(--theme-text-muted)] leading-relaxed"
          style={{ backgroundColor: 'var(--theme-surface-alt)' }}
        >
          Click a building to configure settings, <strong>Shift+Click</strong> or use{' '}
          <strong>Select Box</strong> to multi-select, or drag from any port onto empty canvas to
          spawn a connected recipe.
        </section>
      )}

      {selectedNode && (
        <section className="p-3 border-b border-[var(--theme-border)] space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--theme-primary)]">
              <Sliders className="w-3.5 h-3.5" />
              <span>Building Settings</span>
            </div>
            <button
              type="button"
              onClick={() => deleteNode(selectedNode.id)}
              className="p-1 rounded hover:bg-red-500/20 text-red-400 cursor-pointer"
              title="Delete Building"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>

          {selectedNode.kind === 'machine' && (() => {
            const mNode = selectedNode as MachineNode;
            const recipe = profile.recipes[mNode.recipeId];
            const machine = recipe ? profile.machines[recipe.machineId] : undefined;
            const maxSloops = machine?.somersloopSlots ?? 0;
            const solvedNode = solverResult?.nodes[mNode.id];
            const sameMachineRecipes = Object.values(profile.recipes)
              .filter((r) => !recipe || r.machineId === recipe.machineId)
              .sort((a, b) => a.name.localeCompare(b.name));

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
                    {sameMachineRecipes.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                        {r.isAlternate ? ' [ALT]' : ''}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--theme-text-muted)]">Machine Count</span>
                  <input
                    type="number"
                    min={0.1}
                    max={500}
                    step={0.5}
                    value={mNode.machineCount}
                    onChange={(e) =>
                      updateNode(mNode.id, {
                        machineCount: Math.max(0.1, Number(e.target.value) || 1),
                      })
                    }
                    className="w-full rounded border px-2 py-1 text-xs font-mono"
                    style={{
                      backgroundColor: 'var(--theme-bg)',
                      borderColor: 'var(--theme-border)',
                    }}
                  />
                </label>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[var(--theme-text-muted)]">
                    <span>Overclock</span>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min={1}
                        max={250}
                        step="any"
                        value={Math.round(mNode.overclock * 10000) / 100}
                        onChange={(e) => {
                          const pct = Math.max(1, Math.min(250, Number(e.target.value) || 100));
                          updateNode(mNode.id, { overclock: pct / 100 });
                        }}
                        className="w-18 rounded border px-1.5 py-0.5 text-right font-mono text-[11px]"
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
                    min={1}
                    max={250}
                    step={1}
                    value={Math.round(mNode.overclock * 100)}
                    onChange={(e) =>
                      updateNode(mNode.id, { overclock: Number(e.target.value) / 100 })
                    }
                    className="w-full accent-[var(--theme-primary)]"
                  />
                </div>

                {/* Target Output Rate -> Auto-Calculate Overclock */}
                {recipe && recipe.outputs.length > 0 && (() => {
                  const activeOutId =
                    recipe.outputs.some((o) => o.itemId === targetOutputItemId)
                      ? targetOutputItemId
                      : recipe.outputs[0].itemId;
                  const outItem = profile.items[activeOutId];
                  const base100 = getRecipeOutputRatePerMachineAt100(
                    recipe,
                    machine,
                    activeOutId,
                    mNode.somersloops
                  );
                  const maxAt250 = base100 * (mNode.machineCount || 1) * 2.5;

                  const applyTargetOverclock = () => {
                    const desired = Number(targetRateDraft);
                    if (!Number.isFinite(desired) || desired <= 0) return;
                    const { machineCount, overclock } = computeOverclockForTargetOutput(
                      mNode,
                      recipe,
                      machine,
                      activeOutId,
                      desired,
                      true
                    );
                    updateNode(mNode.id, { machineCount, overclock });
                  };

                  const applyAt100Clock = () => {
                    const desired = Number(targetRateDraft);
                    if (!Number.isFinite(desired) || desired <= 0) return;
                    const { machineCount, overclock } = computeMachinesAt100ForTargetOutput(
                      mNode,
                      recipe,
                      machine,
                      activeOutId,
                      desired
                    );
                    updateNode(mNode.id, { machineCount, overclock });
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
                          Max 250%: {snapRational(maxAt250).formatted}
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
                          title="Calculate exact overclock (auto-scales machine count if > 250%)"
                        >
                          Set Overclock
                        </button>
                        <button
                          type="button"
                          onClick={applyAt100Clock}
                          className="rounded border px-2 py-1 text-[10px] font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
                          style={{ borderColor: 'var(--theme-border)' }}
                          title="Keep 100% clock and adjust machine count to match target output"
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
                        <Sparkles className="w-3 h-3 text-fuchsia-400" /> Somersloops
                      </span>
                      <span className="font-mono font-semibold text-fuchsia-400">
                        {mNode.somersloops} / {maxSloops} (
                        {(1 + mNode.somersloops / maxSloops).toFixed(2)}× out)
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

          {(selectedNode.kind === 'splitter' ||
            selectedNode.kind === 'merger' ||
            selectedNode.kind === 'priority_merger') && (
            <div className="space-y-2 text-xs">
              <label className="block space-y-1">
                <span className="text-[11px] text-[var(--theme-text-muted)]">Label</span>
                <input
                  type="text"
                  value={selectedNode.label ?? ''}
                  placeholder={
                    selectedNode.kind === 'splitter'
                      ? 'Splitter'
                      : selectedNode.kind === 'priority_merger'
                        ? 'Priority Merger'
                        : 'Merger'
                  }
                  onChange={(e) =>
                    updateNode(selectedNode.id, { label: e.target.value || undefined })
                  }
                  className="w-full rounded border px-2 py-1 text-xs"
                  style={{
                    backgroundColor: 'var(--theme-bg)',
                    borderColor: 'var(--theme-border)',
                  }}
                />
              </label>

              {selectedNode.kind === 'merger' && (
                <button
                  type="button"
                  onClick={() =>
                    updateNode(selectedNode.id, {
                      kind: 'priority_merger',
                      label: selectedNode.label || 'Priority Merger',
                    })
                  }
                  className="w-full rounded-md border px-2.5 py-1.5 text-xs font-semibold hover:border-emerald-500 text-emerald-400 cursor-pointer"
                  style={{ borderColor: 'var(--theme-border)' }}
                >
                  Upgrade to Priority Merger
                </button>
              )}

              {selectedNode.kind === 'priority_merger' && (
                <button
                  type="button"
                  onClick={() =>
                    updateNode(selectedNode.id, {
                      kind: 'merger',
                      label: 'Merger',
                    })
                  }
                  className="w-full rounded-md border px-2.5 py-1.5 text-xs font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
                  style={{ borderColor: 'var(--theme-border)' }}
                >
                  Convert to Regular Merger
                </button>
              )}
            </div>
          )}

          {selectedNode.kind === 'source' && (() => {
            const sNode = selectedNode as SourceNode;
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
                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--theme-text-muted)]">
                    Supply Rate (/min or m³/min)
                  </span>
                  <input
                    type="number"
                    min={0}
                    step={10}
                    value={sNode.ratePerMin}
                    onChange={(e) =>
                      updateNode(sNode.id, { ratePerMin: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="w-full rounded border px-2 py-1 text-xs font-mono"
                    style={{
                      backgroundColor: 'var(--theme-bg)',
                      borderColor: 'var(--theme-border)',
                    }}
                  />
                </label>
              </div>
            );
          })()}

          {selectedNode.kind === 'sink' && (() => {
            const skNode = selectedNode as SinkNode;
            return (
              <div className="space-y-2 text-xs">
                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--theme-text-muted)]">Label</span>
                  <input
                    type="text"
                    value={skNode.label ?? ''}
                    placeholder={skNode.sinkMode === 'awesome' ? 'AWESOME Sink' : 'Target / Storage'}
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
                    <option value="awesome">AWESOME Sink / Tribute Altar (30 MW + Points)</option>
                  </select>
                </label>

                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(skNode.isOverflowSink)}
                    onChange={(e) => updateNode(skNode.id, { isOverflowSink: e.target.checked })}
                    className="accent-[var(--theme-primary)]"
                  />
                  <span>Overflow only (drains excess after regular consumers)</span>
                </label>
              </div>
            );
          })()}

          {selectedNode.kind === 'subgraph' && (() => {
            const sgNode = selectedNode as SubGraphNode;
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

                {(sgNode.inputPorts.length > 0 || sgNode.outputPorts.length > 0) && (
                  <div className="space-y-1 pt-1">
                    <div className="text-[10px] font-bold uppercase text-[var(--theme-text-muted)]">
                      Boundary Ports
                    </div>
                    {sgNode.inputPorts.map((p) => (
                      <div key={p.id} className="flex items-center justify-between text-[11px] rounded border px-2 py-0.5 border-[var(--theme-border)]">
                        <span className="truncate">IN: {p.label}</span>
                        <button
                          type="button"
                          onClick={() => removeSubGraphPort(sgNode.id, p.id)}
                          className="p-0.5 text-red-400 hover:bg-red-500/20 rounded cursor-pointer"
                          title="Remove Input Port"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                    {sgNode.outputPorts.map((p) => (
                      <div key={p.id} className="flex items-center justify-between text-[11px] rounded border px-2 py-0.5 border-[var(--theme-border)]">
                        <span className="truncate">OUT: {p.label}</span>
                        <button
                          type="button"
                          onClick={() => removeSubGraphPort(sgNode.id, p.id)}
                          className="p-0.5 text-red-400 hover:bg-red-500/20 rounded cursor-pointer"
                          title="Remove Output Port"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => enterSubGraph(sgNode.id)}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-bold text-white cursor-pointer"
                  style={{ backgroundColor: 'var(--theme-primary)' }}
                >
                  <Layers className="w-3.5 h-3.5" /> Open Outpost Sub-Graph
                </button>
              </div>
            );
          })()}

          {/* L1: Expose internal node ports onto parent Sub-Graph when drilled down inside an Outpost */}
          {activePath.length > 0 && selectedNode.kind === 'machine' && (() => {
            const mNode = selectedNode as MachineNode;
            const recipe = profile.recipes[mNode.recipeId];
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
                            `in-${inp.itemId}`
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
                            `out-${out.itemId}`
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
      )}

      {/* Power & Boiler Ledger */}
      <section className="p-3 border-b border-[var(--theme-border)] space-y-2">
        <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--theme-primary)]">
          <Zap className="w-3.5 h-3.5" />
          <span>Power & Boiler Ledger</span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div
            className="rounded-lg border p-2"
            style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
          >
            <div className="text-[10px] text-[var(--theme-text-muted)]">Consumed (Avg)</div>
            <div className="text-sm font-mono font-bold">
              {(power?.consumedAvgMW ?? 0).toFixed(1)} MW
            </div>
            {hasVariablePower && power && (
              <div className="text-[9px] font-mono text-[var(--theme-text-muted)]">
                Min {power.consumedMinMW.toFixed(0)} / Max {power.consumedMaxMW.toFixed(0)} MW
              </div>
            )}
          </div>

          <div
            className="rounded-lg border p-2"
            style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
          >
            <div className="text-[10px] text-[var(--theme-text-muted)]">Generated</div>
            <div className="text-sm font-mono font-bold text-emerald-500">
              +{(power?.generatedMW ?? 0).toFixed(1)} MW
            </div>
            {(power?.boilerGeneratedMW ?? 0) > 0 && (
              <div className="text-[9px] inline-flex items-center gap-0.5 text-amber-400">
                <Flame className="w-2.5 h-2.5" /> Boilers: {power!.boilerGeneratedMW.toFixed(0)} MW
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between text-[11px] px-1">
          <span className="text-[var(--theme-text-muted)]">Net Balance:</span>
          <span
            className={`font-mono font-bold ${
              (power?.netAvgMW ?? 0) >= 0 ? 'text-emerald-500' : 'text-[var(--theme-primary)]'
            }`}
          >
            {(power?.netAvgMW ?? 0) >= 0 ? '+' : ''}
            {(power?.netAvgMW ?? 0).toFixed(1)} MW
          </span>
        </div>

        <div className="flex items-center justify-between text-[11px] px-1">
          <span className="text-[var(--theme-text-muted)]">Somersloops / Sink Pts:</span>
          <span className="font-mono">
            <span className="text-fuchsia-400 font-semibold">{power?.totalSomersloops ?? 0}</span>
            {' • '}
            <span>{Math.round(solverResult?.sinkPointsPerMin ?? 0).toLocaleString()} pts/m</span>
          </span>
        </div>
      </section>

      {/* Diagnostics Alert List */}
      {activeDiagnostics.length > 0 && (
        <section className="p-3 border-b border-[var(--theme-border)] space-y-1.5">
          <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-red-400">
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>Diagnostics ({activeDiagnostics.length})</span>
          </div>
          <div className="space-y-1 max-h-36 overflow-y-auto">
            {activeDiagnostics.map((d, i) => (
              <button
                key={`${d.edgeId}_${i}`}
                type="button"
                onClick={() => selectEdge(d.edgeId)}
                className={`w-full text-left rounded-md border px-2 py-1.5 text-[11px] flex items-start gap-1.5 cursor-pointer ${
                  d.severity === 'error'
                    ? 'bg-red-500/15 border-red-500/40 text-red-300'
                    : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                }`}
              >
                {d.severity === 'error' ? (
                  <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                )}
                <span className="leading-snug">{d.message}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Full Build-Cost BOM */}
      <section className="p-3 flex-1 space-y-2">
        <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--theme-primary)]">
          <Package className="w-3.5 h-3.5" />
          <span>Build-Cost BOM ({solverResult?.bom.length ?? 0})</span>
        </div>

        {!solverResult || solverResult.bom.length === 0 ? (
          <div className="text-[11px] text-[var(--theme-text-muted)]">
            Place machines on the canvas to calculate total construction materials.
          </div>
        ) : (
          <div className="space-y-1">
            {solverResult.bom.map((entry) => {
              const item = profile.items[entry.itemId];
              return (
                <div
                  key={entry.itemId}
                  className="flex items-center justify-between gap-2 rounded px-2 py-1 text-xs border"
                  style={{
                    backgroundColor: 'var(--theme-surface-alt)',
                    borderColor: 'var(--theme-border)',
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {item?.icon && (
                      <img src={item.icon} alt="" className="w-4 h-4 rounded object-contain shrink-0" />
                    )}
                    <span className="truncate">{item?.name ?? entry.itemId}</span>
                  </div>
                  <span className="font-mono font-bold shrink-0">{entry.amount}</span>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </aside>
  );
}
