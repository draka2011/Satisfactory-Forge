import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  GitFork,
  GitMerge,
  Search,
  X,
  Zap,
} from 'lucide-react';
import {
  getProfileAwesomeSinkName,
  profileSupportsRateSplitter,
  type ModProfile,
  type ProfileRecipe,
} from '../../types/profile';
import { formatItemRateUnit, getDisplayAlias, matchesBilingualQuery } from '../../utils/search';
import { snapRational } from '../../solver/rational';
import { useFactoryStore } from '../../store/factoryStore';

export interface QuickConnectContext {
  sourceNodeId: string;
  sourceHandleId?: string;
  /** 'source' = dragged out from an output handle (pick consumer); 'target' = dragged from an input handle (pick producer). */
  handleType: 'source' | 'target';
  itemId: string | null;
  referenceRatePerMin: number;
  flowPosition: { x: number; y: number };
  screenPosition: { x: number; y: number };
}

interface QuickConnectMenuProps {
  context: QuickConnectContext;
  profile: ModProfile;
  maxUnlockedTier: number;
  allowAlternates: boolean;
  onSelectRecipe: (recipe: ProfileRecipe, suggestedCount: number) => void;
  onSelectQuickNode: (
    kind:
      | 'source'
      | 'sink_storage'
      | 'sink_awesome'
      | 'splitter'
      | 'priority_splitter'
      | 'rate_splitter'
      | 'merger'
      | 'priority_merger'
  ) => void;
  onClose: () => void;
}

export function QuickConnectMenu({
  context,
  profile,
  maxUnlockedTier,
  allowAlternates,
  onSelectRecipe,
  onSelectQuickNode,
  onClose,
}: QuickConnectMenuProps) {
  const [query, setQuery] = useState('');
  const [ignoreTierFilter, setIgnoreTierFilter] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const item = context.itemId ? profile.items[context.itemId] : undefined;
  const isPickingConsumer = context.handleType === 'source';

  const matchingRecipes = useMemo(() => {
    const all = Object.values(profile.recipes);
    return all
      .filter((r) => {
        if (!ignoreTierFilter) {
          if (r.tier > maxUnlockedTier) return false;
          if (!allowAlternates && r.isAlternate) return false;
        }
        if (context.itemId) {
          const matchesIo = isPickingConsumer
            ? r.inputs.some((i) => i.itemId === context.itemId)
            : r.outputs.some((o) => o.itemId === context.itemId);
          if (!matchesIo) return false;
        }
        if (!query.trim()) return true;
        if (matchesBilingualQuery(query, r.name, r.aliases)) return true;
        const m = profile.machines[r.machineId];
        if (m && matchesBilingualQuery(query, m.name, m.aliases)) return true;
        for (const io of [...r.inputs, ...r.outputs]) {
          const it = profile.items[io.itemId];
          if (it && matchesBilingualQuery(query, it.name, it.aliases)) return true;
        }
        return false;
      })
      .sort((a, b) => {
        if (a.isAlternate !== b.isAlternate) return a.isAlternate ? 1 : -1;
        if (a.tier !== b.tier) return a.tier - b.tier;
        return a.name.localeCompare(b.name);
      });
  }, [
    profile,
    context.itemId,
    isPickingConsumer,
    query,
    ignoreTierFilter,
    maxUnlockedTier,
    allowAlternates,
  ]);

  const computeSuggestedCount = (recipe: ProfileRecipe): number => {
    if (!context.itemId || context.referenceRatePerMin <= 0) return 1;
    const io = isPickingConsumer
      ? recipe.inputs.find((i) => i.itemId === context.itemId)
      : recipe.outputs.find((o) => o.itemId === context.itemId);
    if (!io || io.amount <= 0) return 1;
    const perMachineRate = (io.amount / recipe.durationSec) * 60;
    if (perMachineRate <= 0) return 1;
    const exact = context.referenceRatePerMin / perMachineRate;
    if (useFactoryStore.getState().plannerConstraints.noUnderclocking) {
      return Math.max(1, Math.ceil(exact - 1e-5));
    }
    return Math.max(0.1, Math.round(exact * 100) / 100);
  };

  return (
    <div
      className="absolute z-40 w-84 rounded-xl border shadow-2xl overflow-hidden flex flex-col max-h-[430px]"
      style={{
        left: context.screenPosition.x,
        top: context.screenPosition.y,
        backgroundColor: 'var(--theme-surface)',
        borderColor: 'var(--theme-primary)',
        color: 'var(--theme-text)',
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between gap-2 px-3 py-2 border-b"
        style={{
          backgroundColor: 'var(--theme-surface-alt)',
          borderColor: 'var(--theme-border)',
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          {item?.icon && (
            <img src={item.icon} alt="" className="w-5 h-5 rounded object-contain shrink-0" />
          )}
          <div className="min-w-0">
            <div className="text-xs font-bold truncate">
              {isPickingConsumer
                ? `Consume ${item?.name ?? 'Item'} with…`
                : `Supply ${item?.name ?? 'Item'} from…`}
            </div>
            {context.referenceRatePerMin > 0 && (
              <div className="text-[10px] font-mono text-[var(--theme-text-muted)]">
                Matching {snapRational(context.referenceRatePerMin).formatted}
                {formatItemRateUnit(item)}
              </div>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded hover:bg-[var(--theme-surface)] cursor-pointer"
          title="Close (Esc)"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Search & Filter */}
      <div className="p-2 border-b border-[var(--theme-border)] space-y-1.5">
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--theme-text-muted)]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && matchingRecipes.length > 0) {
                const top = matchingRecipes[0];
                onSelectRecipe(top, computeSuggestedCount(top));
              }
            }}
            placeholder="Search recipes or machines…"
            className="w-full rounded-md border pl-8 pr-2.5 py-1 text-xs outline-none focus:border-[var(--theme-primary)]"
            style={{
              backgroundColor: 'var(--theme-bg)',
              borderColor: 'var(--theme-border)',
            }}
          />
        </div>

        {/* Quick Logistics / Source / Sink Actions */}
        <div className="flex flex-wrap gap-1">
          {isPickingConsumer ? (
            <>
              <button
                type="button"
                onClick={() => onSelectQuickNode('sink_storage')}
                className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
                style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
              >
                <ArrowDownToLine className="w-3 h-3 text-[var(--theme-accent)]" />
                Target / Storage
              </button>
              <button
                type="button"
                onClick={() => onSelectQuickNode('sink_awesome')}
                className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
                style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
              >
                <Zap className="w-3 h-3 text-[var(--theme-primary)]" />
                {getProfileAwesomeSinkName(profile)}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => onSelectQuickNode('source')}
              className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold hover:border-emerald-500 cursor-pointer"
              style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
            >
              <ArrowUpFromLine className="w-3 h-3 text-emerald-500" />
              Raw Source ({snapRational(context.referenceRatePerMin || 60).formatted}
              {formatItemRateUnit(item)})
            </button>
          )}
          <button
            type="button"
            onClick={() => onSelectQuickNode('splitter')}
            className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
            style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
          >
            <GitFork className="w-3 h-3 text-[var(--theme-primary)]" />
            Splitter
          </button>
          <button
            type="button"
            onClick={() => onSelectQuickNode('priority_splitter')}
            className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold hover:border-emerald-500 cursor-pointer"
            style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
          >
            <GitFork className="w-3 h-3 text-emerald-500" />
            Pri-Split
          </button>
          {profileSupportsRateSplitter(profile) && (
            <button
              type="button"
              onClick={() => onSelectQuickNode('rate_splitter')}
              className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold hover:border-sky-400 cursor-pointer"
              style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
            >
              <GitFork className="w-3 h-3 text-sky-400" />
              Rate Split
            </button>
          )}
          <button
            type="button"
            onClick={() => onSelectQuickNode('merger')}
            className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
            style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
          >
            <GitMerge className="w-3 h-3 text-[var(--theme-accent)]" />
            Merger
          </button>
          <button
            type="button"
            onClick={() => onSelectQuickNode('priority_merger')}
            className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold hover:border-emerald-500 cursor-pointer"
            style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
          >
            <GitMerge className="w-3 h-3 text-emerald-500" />
            Pri-Merger
          </button>
        </div>

        <label className="flex items-center gap-1.5 text-[10px] text-[var(--theme-text-muted)] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={ignoreTierFilter}
            onChange={(e) => setIgnoreTierFilter(e.target.checked)}
            className="accent-[var(--theme-primary)]"
          />
          <span>Show all tiers & alternates ({matchingRecipes.length} recipes)</span>
        </label>
      </div>

      {/* Matching Recipe List */}
      <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
        {matchingRecipes.length === 0 ? (
          <div className="text-center py-4 text-[11px] text-[var(--theme-text-muted)]">
            No matching recipes for {item?.name ?? 'this item'} at Tier ≤ {maxUnlockedTier}.
            {!ignoreTierFilter && (
              <button
                type="button"
                onClick={() => setIgnoreTierFilter(true)}
                className="block mx-auto mt-1 underline text-[var(--theme-primary)] cursor-pointer"
              >
                Show all tiers & alternates
              </button>
            )}
          </div>
        ) : (
          matchingRecipes.slice(0, 60).map((recipe) => {
            const machine = profile.machines[recipe.machineId];
            const suggested = computeSuggestedCount(recipe);
            const alias = getDisplayAlias(recipe.aliases);
            return (
              <button
                key={recipe.id}
                type="button"
                onClick={() => onSelectRecipe(recipe, suggested)}
                className="w-full text-left rounded-lg border px-2 py-1.5 hover:border-[var(--theme-primary)] transition-colors cursor-pointer"
                style={{
                  backgroundColor: 'var(--theme-surface-alt)',
                  borderColor: 'var(--theme-border)',
                }}
              >
                <div className="flex items-center gap-2">
                  {machine?.icon && (
                    <img
                      src={machine.icon}
                      alt=""
                      className="w-5 h-5 rounded object-contain shrink-0"
                    />
                  )}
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
                  <span className="font-mono text-[11px] font-bold text-[var(--theme-primary)] shrink-0">
                    {snapRational(suggested).formatted}×
                  </span>
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
