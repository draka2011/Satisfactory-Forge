import { useMemo, useState } from 'react';
import { Lock, Scale, Unlock } from 'lucide-react';
import type { FactoryGraph, MachineNode, SourceNode } from '../../../types/graph';
import { machineSupportsPurity, type ModProfile } from '../../../types/profile';
import {
  collectDownstreamNodeIds,
  collectUpstreamNodeIds,
  useFactoryStore,
} from '../../../store/factoryStore';
import { searchItems } from '../../../utils/search';

const PURITY_PRESETS = [
  {
    id: 'impure',
    label: 'Imp',
    mult: 0.5,
    cls: 'hover:border-amber-500 text-amber-600 dark:text-amber-400',
  },
  {
    id: 'normal',
    label: 'Nrm',
    mult: 1.0,
    cls: 'hover:border-sky-500 text-sky-600 dark:text-sky-400',
  },
  {
    id: 'pure',
    label: 'Pure',
    mult: 2.0,
    cls: 'hover:border-emerald-500 text-emerald-600 dark:text-emerald-400',
  },
] as const;

export interface SourceSettingsProps {
  node: SourceNode;
  profile: ModProfile;
  nodeScope: FactoryGraph;
}

export function SourceSettings({ node: sNode, profile, nodeScope }: SourceSettingsProps) {
  const updateNode = useFactoryStore((s) => s.updateNode);
  const autoScaleDownstreamOfNode = useFactoryStore((s) => s.autoScaleDownstreamOfNode);
  const lockDownstreamAutoScaleOfNode = useFactoryStore((s) => s.lockDownstreamAutoScaleOfNode);
  const allItems = useMemo(() => searchItems(profile, ''), [profile]);
  const [presetMode, setPresetMode] = useState<'set' | 'add'>('set');

  const downstreamIds = useMemo(
    () => collectDownstreamNodeIds(nodeScope, sNode.id),
    [nodeScope, sNode.id]
  );
  const downstreamMachines = useMemo(
    () =>
      nodeScope.nodes.filter(
        (n): n is MachineNode => n.kind === 'machine' && downstreamIds.has(n.id)
      ),
    [nodeScope.nodes, downstreamIds]
  );
  const { coSources, anyAffectedAuto, lockedSiblingCount } = useMemo(() => {
    const coUp = new Set<string>();
    for (const m of downstreamMachines) {
      for (const uid of collectUpstreamNodeIds(nodeScope, m.id)) {
        if (uid !== sNode.id && !downstreamIds.has(uid)) coUp.add(uid);
      }
    }
    const coSrcs = nodeScope.nodes.filter(
      (n): n is SourceNode => n.kind === 'source' && coUp.has(n.id)
    );
    const coMachs = nodeScope.nodes.filter(
      (n): n is MachineNode => n.kind === 'machine' && coUp.has(n.id)
    );
    const anyAuto =
      downstreamMachines.some((m) => m.autoScale) ||
      coMachs.some((m) => m.autoScale) ||
      coSrcs.some((s) => s.autoSupply && !s.locked);
    const lockedCount = coSrcs.filter((s) => s.locked).length;
    return { coSources: coSrcs, anyAffectedAuto: anyAuto, lockedSiblingCount: lockedCount };
  }, [downstreamMachines, nodeScope, sNode.id, downstreamIds]);
  const allDownstreamAuto =
    downstreamMachines.length > 0 && downstreamMachines.every((m) => Boolean(m.autoScale));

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

        {downstreamMachines.length > 0 && (
          <div className="space-y-1 pt-1">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => autoScaleDownstreamOfNode(sNode.id)}
                className="flex-1 inline-flex items-center justify-center gap-1 rounded border px-2 py-1 text-[10px] font-bold hover:border-[var(--theme-accent)] text-[var(--theme-accent)] cursor-pointer"
                style={{
                  backgroundColor: 'var(--theme-surface-alt)',
                  borderColor: 'var(--theme-border)',
                }}
                title={
                  coSources.length > 0
                    ? 'Auto-size all downstream machines to maximize output from this supply rate (respecting any locked sibling supply caps)'
                    : 'Auto-size all downstream machines to maximize output from this supply rate'
                }
              >
                <Scale className="w-3 h-3 shrink-0" />
                <span>
                  {allDownstreamAuto
                    ? `Live Downstream (${downstreamMachines.length})`
                    : `Recalculate Downstream (${downstreamMachines.length})`}
                </span>
              </button>
              {anyAffectedAuto && (
                <button
                  type="button"
                  onClick={() => lockDownstreamAutoScaleOfNode(sNode.id)}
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
              {lockedSiblingCount > 0 && (
                <span
                  className="inline-flex items-center gap-0.5 text-[9px] font-semibold text-amber-600 dark:text-amber-400 shrink-0"
                  title={`${lockedSiblingCount} other locked supply limit${lockedSiblingCount > 1 ? 's' : ''} will also be respected as upper cap${lockedSiblingCount > 1 ? 's' : ''}`}
                >
                  <Lock className="w-3 h-3" />
                  {lockedSiblingCount}
                </span>
              )}
            </div>
            {allDownstreamAuto && (
              <p className="text-[10px] text-[var(--theme-text-muted)] leading-snug">
                Downstream machines auto-scale live as you edit this supply rate. Click{' '}
                <strong>Bake</strong> to lock counts.
              </p>
            )}
          </div>
        )}
      </div>

      {extRecipes.length > 0 && (
        <div
          className="rounded-lg border p-2 space-y-1.5"
          style={{
            backgroundColor: 'var(--theme-surface-alt)',
            borderColor: 'var(--theme-border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
              Node Purity Presets (100%)
            </span>
            <div
              className="inline-flex items-center rounded border p-0.5 text-[9px]"
              style={{
                backgroundColor: 'var(--theme-bg)',
                borderColor: 'var(--theme-border)',
              }}
            >
              <button
                type="button"
                onClick={() => setPresetMode('set')}
                className={`px-1.5 py-0.5 rounded font-semibold cursor-pointer ${
                  presetMode === 'set' ? 'text-white' : 'text-[var(--theme-text-muted)]'
                }`}
                style={presetMode === 'set' ? { backgroundColor: 'var(--theme-primary)' } : undefined}
                title="Clicking a preset replaces the supply rate with 1 node"
              >
                Set 1×
              </button>
              <button
                type="button"
                onClick={() => setPresetMode('add')}
                className={`px-1.5 py-0.5 rounded font-semibold cursor-pointer ${
                  presetMode === 'add' ? 'text-white' : 'text-[var(--theme-text-muted)]'
                }`}
                style={presetMode === 'add' ? { backgroundColor: 'var(--theme-primary)' } : undefined}
                title="Clicking a preset adds another node's output to the current supply rate (stack mixed nodes)"
              >
                + Add
              </button>
            </div>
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
                  {PURITY_PRESETS.map((p) => {
                    const rate = Math.round(normalRate * p.mult * 100) / 100;
                    const isMatch =
                      presetMode === 'set' &&
                      !sNode.autoSupply &&
                      Math.abs(sNode.ratePerMin - rate) < 1e-3;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          const nextRate =
                            presetMode === 'add'
                              ? Math.round(((sNode.autoSupply ? 0 : sNode.ratePerMin) + rate) * 100) / 100
                              : rate;
                          updateNode(sNode.id, {
                            ratePerMin: nextRate,
                            autoSupply: false,
                            locked: true,
                          });
                        }}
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
                        title={
                          presetMode === 'add'
                            ? `Add +${rate}/min (${mach?.name} on ${p.id} node @ 100%)`
                            : `${mach?.name} on ${p.id} node @ 100% = ${rate}/min`
                        }
                      >
                        {presetMode === 'add' ? `+${rate}` : `${p.label} ${rate}`}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
