import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Filter,
  GitFork,
  GitMerge,
  Layers,
  PanelLeftClose,
  Plus,
  Search,
  StickyNote,
} from 'lucide-react';
import { genId, useFactoryStore } from '../../store/factoryStore';
import {
  filterRecipes,
  formatItemRateUnit,
  getDisplayAlias,
  getMaxProfileTier,
  matchesBilingualQuery,
} from '../../utils/search';
import { machineSupportsPurity, type ProfileMachine } from '../../types/profile';
import type { ResourceNodePurity } from '../../types/graph';
import { snapRational } from '../../solver/rational';

export function PaletteSidebar() {
  const profile = useFactoryStore((s) => s.profile);
  const leftPaneOpen = useFactoryStore((s) => s.leftPaneOpen);
  const toggleLeftPane = useFactoryStore((s) => s.toggleLeftPane);
  const searchQuery = useFactoryStore((s) => s.searchQuery);
  const maxUnlockedTier = useFactoryStore((s) => s.maxUnlockedTier);
  const allowAlternates = useFactoryStore((s) => s.allowAlternates);

  const setSearchQuery = useFactoryStore((s) => s.setSearchQuery);
  const setMaxUnlockedTier = useFactoryStore((s) => s.setMaxUnlockedTier);
  const setAllowAlternates = useFactoryStore((s) => s.setAllowAlternates);
  const addNode = useFactoryStore((s) => s.addNode);
  const addMachineByRecipe = useFactoryStore((s) => s.addMachineByRecipe);

  const [visibleLimit, setVisibleLimit] = useState(120);

  const maxTier = useMemo(() => (profile ? getMaxProfileTier(profile) : 10), [profile]);

  const filteredRecipes = useMemo(() => {
    if (!profile) return [];
    return filterRecipes(profile, searchQuery, maxUnlockedTier, allowAlternates);
  }, [profile, searchQuery, maxUnlockedTier, allowAlternates]);

  // Data-driven special Logistics & Storage buildings defined by the active ModProfile
  const filteredLogisticsBuildings = useMemo(() => {
    if (!profile) return [];
    return Object.values(profile.machines)
      .filter(
        (m) =>
          m.category === 'logistics' &&
          Boolean(m.logisticsRole) &&
          matchesBilingualQuery(searchQuery, m.name, m.aliases)
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [profile, searchQuery]);

  const addLogisticsBuilding = (mach: ProfileMachine) => {
    const x = 180 + Math.round(Math.random() * 140);
    const y = 120 + Math.round(Math.random() * 140);
    if (mach.logisticsRole === 'rate_splitter') {
      addNode({
        id: genId('rsplitter'),
        kind: 'rate_splitter',
        position: { x, y },
        machineId: mach.id,
        label: mach.name,
        outputLimits: [null, null, null],
      });
    } else if (mach.logisticsRole === 'sink_awesome') {
      addNode({
        id: genId('sink'),
        kind: 'sink',
        position: { x, y },
        machineId: mach.id,
        label: mach.name,
        sinkMode: 'awesome',
      });
    } else if (mach.logisticsRole === 'sink_storage') {
      addNode({
        id: genId('storage'),
        kind: 'sink',
        position: { x, y },
        machineId: mach.id,
        label: mach.name,
        sinkMode: 'storage',
      });
    } else if (mach.logisticsRole === 'priority_splitter') {
      addNode({
        id: genId('psplitter'),
        kind: 'priority_splitter',
        position: { x, y },
        label: mach.name,
      });
    } else if (mach.logisticsRole === 'priority_merger') {
      addNode({
        id: genId('pmerger'),
        kind: 'priority_merger',
        position: { x, y },
        label: mach.name,
      });
    }
  };

  useEffect(() => {
    setVisibleLimit(120);
  }, [profile?.id, searchQuery, maxUnlockedTier, allowAlternates]);

  if (!leftPaneOpen) return null;

  if (!profile) {
    return (
      <aside
        className="absolute lg:static inset-y-0 left-0 z-40 w-76 max-w-[86vw] shrink-0 border-r p-4 text-xs text-[var(--theme-text-muted)] shadow-2xl lg:shadow-none"
        style={{ backgroundColor: 'var(--theme-surface)', borderColor: 'var(--theme-border)' }}
      >
        Loading profile catalog…
      </aside>
    );
  }

  const firstItemId = Object.keys(profile.items)[0] ?? 'unknown';

  const quickAddNode = (
    kind:
      | 'source'
      | 'sink'
      | 'splitter'
      | 'priority_splitter'
      | 'merger'
      | 'priority_merger'
      | 'subgraph'
      | 'note'
  ) => {
    const x = 160 + Math.round(Math.random() * 140);
    const y = 120 + Math.round(Math.random() * 140);
    if (kind === 'source') {
      addNode({
        id: genId('source'),
        kind: 'source',
        position: { x, y },
        itemId: firstItemId,
        ratePerMin: 120,
      });
    } else if (kind === 'sink') {
      addNode({
        id: genId('sink'),
        kind: 'sink',
        position: { x, y },
        label: 'Target / Storage',
        sinkMode: 'storage',
      });
    } else if (kind === 'splitter') {
      addNode({ id: genId('splitter'), kind: 'splitter', position: { x, y } });
    } else if (kind === 'priority_splitter') {
      addNode({
        id: genId('psplitter'),
        kind: 'priority_splitter',
        position: { x, y },
        label: 'Priority Splitter',
      });
    } else if (kind === 'merger') {
      addNode({ id: genId('merger'), kind: 'merger', position: { x, y } });
    } else if (kind === 'priority_merger') {
      addNode({
        id: genId('pmerger'),
        kind: 'priority_merger',
        position: { x, y },
        label: 'Priority Merger',
      });
    } else if (kind === 'note') {
      addNode({
        id: genId('note'),
        kind: 'note',
        position: { x, y },
        title: 'Factory Note',
        text: 'Add notes or ratios here…',
        color: 'amber',
      });
    } else {
      addNode({
        id: genId('outpost'),
        kind: 'subgraph',
        position: { x, y },
        label: 'New Outpost',
        nodes: [],
        edges: [],
        inputPorts: [],
        outputPorts: [],
      });
    }
  };

  return (
    <aside
      className="absolute lg:static inset-y-0 left-0 z-40 w-76 max-w-[86vw] shrink-0 flex flex-col border-r h-full overflow-hidden shadow-2xl lg:shadow-none"
      style={{
        backgroundColor: 'var(--theme-surface)',
        borderColor: 'var(--theme-border)',
        color: 'var(--theme-text)',
      }}
    >
      {/* Quick-Add Logistics & Outpost Primitives */}
      <div className="p-3 border-b border-[var(--theme-border)]">
        <div className="flex items-center justify-between mb-2">
          <div className="text-[10px] uppercase tracking-wider font-bold text-[var(--theme-text-muted)]">
            Add Logistics & Outpost
          </div>
          <button
            type="button"
            onClick={toggleLeftPane}
            className="p-1 -mr-1 rounded hover:bg-[var(--theme-surface-alt)] text-[var(--theme-text-muted)] hover:text-[var(--theme-text)] cursor-pointer"
            title="Collapse Left Pane ([)"
            aria-label="Collapse Left Pane"
          >
            <PanelLeftClose className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="grid grid-cols-4 gap-1">
          <button
            type="button"
            onClick={() => quickAddNode('source')}
            className="flex flex-col items-center justify-center gap-0.5 rounded-md border px-1 py-1.5 text-[10px] font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
            style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
          >
            <ArrowUpFromLine className="w-3.5 h-3.5 text-emerald-500" />
            Source
          </button>
          <button
            type="button"
            onClick={() => quickAddNode('sink')}
            className="flex flex-col items-center justify-center gap-0.5 rounded-md border px-1 py-1.5 text-[10px] font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
            style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
          >
            <ArrowDownToLine className="w-3.5 h-3.5 text-[var(--theme-accent)]" />
            Sink
          </button>
          <button
            type="button"
            onClick={() => quickAddNode('splitter')}
            className="flex flex-col items-center justify-center gap-0.5 rounded-md border px-1 py-1.5 text-[10px] font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
            style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
          >
            <GitFork className="w-3.5 h-3.5 text-[var(--theme-primary)]" />
            Split
          </button>
          <button
            type="button"
            onClick={() => quickAddNode('priority_splitter')}
            className="flex flex-col items-center justify-center gap-0.5 rounded-md border px-1 py-1.5 text-[10px] font-semibold hover:border-emerald-500 cursor-pointer"
            style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
          >
            <GitFork className="w-3.5 h-3.5 text-emerald-500" />
            Pri-Spl
          </button>
          <button
            type="button"
            onClick={() => quickAddNode('merger')}
            className="flex flex-col items-center justify-center gap-0.5 rounded-md border px-1 py-1.5 text-[10px] font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
            style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
          >
            <GitMerge className="w-3.5 h-3.5 text-[var(--theme-accent)]" />
            Merge
          </button>
          <button
            type="button"
            onClick={() => quickAddNode('priority_merger')}
            className="flex flex-col items-center justify-center gap-0.5 rounded-md border px-1 py-1.5 text-[10px] font-semibold hover:border-emerald-500 cursor-pointer"
            style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
          >
            <GitMerge className="w-3.5 h-3.5 text-emerald-500" />
            Pri-Mrg
          </button>
          <button
            type="button"
            onClick={() => quickAddNode('subgraph')}
            className="flex flex-col items-center justify-center gap-0.5 rounded-md border px-1 py-1.5 text-[10px] font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
            style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
          >
            <Layers className="w-3.5 h-3.5 text-[var(--theme-primary)]" />
            Outpost
          </button>
          <button
            type="button"
            onClick={() => quickAddNode('note')}
            className="flex flex-col items-center justify-center gap-0.5 rounded-md border px-1 py-1.5 text-[10px] font-semibold hover:border-amber-400 cursor-pointer"
            style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
          >
            <StickyNote className="w-3.5 h-3.5 text-amber-400" />
            Note
          </button>
        </div>
      </div>

      {/* Bilingual Search & Milestone / Tier Filter */}
      <div className="p-3 border-b border-[var(--theme-border)] space-y-2.5">
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--theme-text-muted)]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search recipes, items, or [aliases]…"
            className="w-full rounded-md border pl-8 pr-2.5 py-1.5 text-xs outline-none focus:border-[var(--theme-primary)]"
            style={{
              backgroundColor: 'var(--theme-bg)',
              borderColor: 'var(--theme-border)',
              color: 'var(--theme-text)',
            }}
          />
        </div>

        <div className="flex items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-1.5 font-medium text-[var(--theme-text-muted)]">
            <Filter className="w-3.5 h-3.5" />
            <span>Tier ≤ {Math.min(maxUnlockedTier, maxTier)}</span>
          </div>
          <input
            type="range"
            min={0}
            max={maxTier}
            value={Math.min(maxUnlockedTier, maxTier)}
            onChange={(e) => setMaxUnlockedTier(Number(e.target.value))}
            className="w-24 accent-[var(--theme-primary)]"
          />
          <label className="flex items-center gap-1 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={allowAlternates}
              onChange={(e) => setAllowAlternates(e.target.checked)}
              className="accent-[var(--theme-primary)]"
            />
            <span className="text-[11px]">Alts</span>
          </label>
        </div>
      </div>

      {/* Profile Logistics & Storage Buildings + Recipe Catalog */}
      <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
        {filteredLogisticsBuildings.length > 0 && (
          <div className="space-y-1 pb-2 border-b border-[var(--theme-border)]">
            <div className="px-1 text-[10px] font-semibold text-[var(--theme-text-muted)] flex justify-between">
              <span>LOGISTICS & STORAGE ({filteredLogisticsBuildings.length})</span>
              <span>Click to add</span>
            </div>
            {filteredLogisticsBuildings.map((mach) => {
              const alias = getDisplayAlias(mach.aliases);
              return (
                <button
                  key={mach.id}
                  type="button"
                  onClick={() => addLogisticsBuilding(mach)}
                  className="w-full text-left rounded-lg border px-2 py-1.5 transition-colors hover:border-[var(--theme-primary)] group cursor-pointer"
                  style={{
                    backgroundColor: 'var(--theme-surface-alt)',
                    borderColor: 'var(--theme-border)',
                  }}
                >
                  <div className="flex items-center gap-2">
                    {mach.icon && (
                      <img src={mach.icon} alt="" className="w-5 h-5 rounded object-contain shrink-0" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold truncate">{mach.name}</div>
                      <div className="text-[10px] text-[var(--theme-text-muted)] truncate">
                        {mach.logisticsRole === 'rate_splitter'
                          ? 'Rate-Limited 3-Way Splitter'
                          : mach.logisticsRole === 'sink_awesome'
                            ? `${mach.powerMW} MW • Sink Points`
                            : mach.powerMW > 0
                              ? `${mach.powerMW} MW • Storage Endpoint`
                              : 'Storage / Depot Endpoint'}
                        {alias ? ` • [${alias}]` : ''}
                      </div>
                    </div>
                    <Plus className="w-4 h-4 text-[var(--theme-text-muted)] group-hover:text-[var(--theme-primary)] shrink-0" />
                  </div>
                </button>
              );
            })}
          </div>
        )}

        <div className="px-1 text-[10px] font-semibold text-[var(--theme-text-muted)] flex justify-between">
          <span>RECIPES ({filteredRecipes.length})</span>
          <span>Click to add</span>
        </div>

        {filteredRecipes.slice(0, visibleLimit).map((recipe) => {
          const machine = profile.machines[recipe.machineId];
          const primaryOut = recipe.outputs[0];
          const primaryItem = primaryOut ? profile.items[primaryOut.itemId] : undefined;
          const alias = getDisplayAlias(recipe.aliases) ?? getDisplayAlias(primaryItem?.aliases);
          const outRate = primaryOut
            ? (primaryOut.amount / recipe.durationSec) * 60
            : 0;
          const hasPurity = machineSupportsPurity(machine);

          return (
            <div
              key={recipe.id}
              className="w-full rounded-lg border p-2 transition-colors hover:border-[var(--theme-primary)] group"
              style={{
                backgroundColor: 'var(--theme-surface-alt)',
                borderColor: 'var(--theme-border)',
              }}
            >
              <button
                type="button"
                onClick={() => addMachineByRecipe(recipe.id)}
                className="w-full text-left cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  {primaryItem?.icon || machine?.icon ? (
                    <img
                      src={primaryItem?.icon ?? machine?.icon}
                      alt=""
                      className="w-6 h-6 rounded object-contain shrink-0"
                    />
                  ) : null}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1">
                      <span className="text-xs font-semibold truncate">{recipe.name}</span>
                      {recipe.isAlternate && (
                        <span className="rounded px-1 text-[9px] font-bold bg-amber-500/20 text-amber-400 shrink-0">
                          ALT
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-[var(--theme-text-muted)] truncate">
                      {machine?.name} • T{recipe.tier}
                      {alias ? ` • [${alias}]` : ''}
                    </div>
                  </div>
                  <Plus className="w-4 h-4 text-[var(--theme-text-muted)] group-hover:text-[var(--theme-primary)] shrink-0" />
                </div>

                <div className="mt-1 flex items-center justify-between text-[10px] text-[var(--theme-text-muted)] font-mono">
                  <span className="truncate">
                    {recipe.inputs
                      .map(
                        (i) =>
                          `${snapRational((i.amount / recipe.durationSec) * 60).formatted} ${
                            profile.items[i.itemId]?.name ?? i.itemId
                          }`
                      )
                      .join(' + ') || 'No inputs'}
                  </span>
                  {primaryOut && (
                    <span className="text-[var(--theme-primary)] font-semibold shrink-0 ml-1">
                      → {snapRational(outRate).formatted}
                      {formatItemRateUnit(primaryItem)}
                    </span>
                  )}
                </div>
              </button>

              {hasPurity && primaryOut && (
                <div className="mt-1.5 pt-1.5 border-t border-[var(--theme-border)]/70 grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'impure' as ResourceNodePurity, label: 'Imp', mult: 0.5, cls: 'text-amber-600 dark:text-amber-400 hover:border-amber-500' },
                      { id: 'normal' as ResourceNodePurity, label: 'Nrm', mult: 1.0, cls: 'text-sky-600 dark:text-sky-400 hover:border-sky-500' },
                      { id: 'pure' as ResourceNodePurity, label: 'Pure', mult: 2.0, cls: 'text-emerald-600 dark:text-emerald-400 hover:border-emerald-500' },
                    ] as const
                  ).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => addMachineByRecipe(recipe.id, undefined, p.id)}
                      className={`rounded border px-1 py-0.5 text-[10px] font-mono font-bold cursor-pointer transition ${p.cls}`}
                      style={{
                        backgroundColor: 'var(--theme-bg)',
                        borderColor: 'var(--theme-border)',
                      }}
                      title={`Add ${recipe.name} on an ${p.id} node (${snapRational(outRate * p.mult).formatted}${formatItemRateUnit(primaryItem)} @ 100%)`}
                    >
                      {p.label} {snapRational(outRate * p.mult).formatted}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}

        {filteredRecipes.length > visibleLimit && (
          <div className="pt-1 pb-2 flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => setVisibleLimit((v) => v + 120)}
              className="rounded-md border px-3 py-1 text-[11px] font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
              style={{
                backgroundColor: 'var(--theme-surface-alt)',
                borderColor: 'var(--theme-border)',
              }}
            >
              Show More (+120 of {filteredRecipes.length - visibleLimit} remaining)
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
