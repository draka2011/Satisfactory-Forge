import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpFromLine,
  ChevronRight,
  GitFork,
  GitMerge,
  Layers,
  Plus,
  Search,
  StickyNote,
  X,
  Zap,
} from 'lucide-react';
import {
  profileSupportsRateSplitter,
  type ModProfile,
  type ProfileItem,
  type ProfileRecipe,
} from '../../types/profile';
import { formatItemRateUnit, getDisplayAlias, matchesBilingualQuery, searchItems } from '../../utils/search';
import { snapRational } from '../../solver/rational';

export interface CanvasAddNodeContext {
  flowPosition: { x: number; y: number };
  screenPosition: { x: number; y: number };
}

export type CanvasQuickNodeKind =
  | 'sink_storage'
  | 'sink_awesome'
  | 'splitter'
  | 'priority_splitter'
  | 'rate_splitter'
  | 'merger'
  | 'priority_merger'
  | 'subgraph'
  | 'note';

interface CanvasAddNodeMenuProps {
  context: CanvasAddNodeContext;
  profile: ModProfile;
  maxUnlockedTier: number;
  allowAlternates: boolean;
  onSelectRecipe: (recipe: ProfileRecipe) => void;
  onSelectRawSource: (item: ProfileItem) => void;
  onSelectQuickNode: (kind: CanvasQuickNodeKind) => void;
  onClose: () => void;
}

export function CanvasAddNodeMenu({
  context,
  profile,
  maxUnlockedTier,
  allowAlternates,
  onSelectRecipe,
  onSelectRawSource,
  onSelectQuickNode,
  onClose,
}: CanvasAddNodeMenuProps) {
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [itemQuery, setItemQuery] = useState('');
  const [recipeQuery, setRecipeQuery] = useState('');
  const [ignoreTierFilter, setIgnoreTierFilter] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    searchInputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    setHighlightIdx(0);
    searchInputRef.current?.focus();
  }, [selectedItemId]);

  // Pre-index recipe counts producing each item
  const producersByItem = useMemo(() => {
    const map = new Map<string, ProfileRecipe[]>();
    for (const r of Object.values(profile.recipes)) {
      for (const o of r.outputs) {
        let arr = map.get(o.itemId);
        if (!arr) {
          arr = [];
          map.set(o.itemId, arr);
        }
        arr.push(r);
      }
    }
    return map;
  }, [profile]);

  // Step 1: Matching items
  const matchingItems = useMemo(() => {
    const list = searchItems(profile, itemQuery);
    const q = itemQuery.trim().toLowerCase();
    if (!q) {
      // Put items that have recipes first, then raw-only items, alphabetically
      return [...list].sort((a, b) => {
        const aHas = (producersByItem.get(a.id)?.length ?? 0) > 0 ? 0 : 1;
        const bHas = (producersByItem.get(b.id)?.length ?? 0) > 0 ? 0 : 1;
        if (aHas !== bHas) return aHas - bHas;
        return a.name.localeCompare(b.name);
      });
    }
    // Prioritize exact/prefix matches on name or alias when searching
    return [...list].sort((a, b) => {
      const aName = a.name.toLowerCase();
      const bName = b.name.toLowerCase();
      const aExact = aName === q ? 0 : aName.startsWith(q) ? 1 : 2;
      const bExact = bName === q ? 0 : bName.startsWith(q) ? 1 : 2;
      if (aExact !== bExact) return aExact - bExact;
      return a.name.localeCompare(b.name);
    });
  }, [profile, itemQuery, producersByItem]);

  const selectedItem = selectedItemId ? profile.items[selectedItemId] ?? null : null;

  // Step 2: Recipes producing the selected item
  const matchingRecipes = useMemo(() => {
    if (!selectedItemId) return [];
    const allForItem = producersByItem.get(selectedItemId) ?? [];
    return allForItem
      .filter((r) => {
        if (!ignoreTierFilter) {
          if (r.tier > maxUnlockedTier) return false;
          if (!allowAlternates && r.isAlternate) return false;
        }
        if (!recipeQuery.trim()) return true;
        if (matchesBilingualQuery(recipeQuery, r.name, r.aliases)) return true;
        const m = profile.machines[r.machineId];
        if (m && matchesBilingualQuery(recipeQuery, m.name, m.aliases)) return true;
        for (const io of [...r.inputs, ...r.outputs]) {
          const it = profile.items[io.itemId];
          if (it && matchesBilingualQuery(recipeQuery, it.name, it.aliases)) return true;
        }
        return false;
      })
      .sort((a, b) => {
        if (a.isAlternate !== b.isAlternate) return a.isAlternate ? 1 : -1;
        if (a.tier !== b.tier) return a.tier - b.tier;
        return a.name.localeCompare(b.name);
      });
  }, [
    selectedItemId,
    producersByItem,
    ignoreTierFilter,
    maxUnlockedTier,
    allowAlternates,
    recipeQuery,
    profile,
  ]);

  const totalItemRecipes = selectedItemId ? (producersByItem.get(selectedItemId)?.length ?? 0) : 0;

  const visibleItems = matchingItems.slice(0, 80);
  const visibleRecipes = matchingRecipes.slice(0, 60);

  const handleStep1KeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((i) => Math.min(Math.max(0, visibleItems.length - 1), i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && visibleItems.length > 0) {
      e.preventDefault();
      const chosen = visibleItems[Math.min(highlightIdx, visibleItems.length - 1)];
      if (chosen) {
        setSelectedItemId(chosen.id);
        setRecipeQuery('');
      }
    }
  };

  const handleStep2KeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && recipeQuery === '') {
      e.preventDefault();
      setSelectedItemId(null);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((i) => Math.min(Math.max(0, visibleRecipes.length - 1), i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (visibleRecipes.length > 0) {
        const chosen = visibleRecipes[Math.min(highlightIdx, visibleRecipes.length - 1)];
        if (chosen) onSelectRecipe(chosen);
      } else if (selectedItem) {
        onSelectRawSource(selectedItem);
      }
    }
  };

  const hasRateSplitter = profileSupportsRateSplitter(profile);

  return (
    <div
      className="absolute z-40 w-88 max-w-[calc(100vw-24px)] rounded-xl border shadow-2xl overflow-hidden flex flex-col max-h-[min(460px,calc(100dvh-120px))]"
      style={{
        left: context.screenPosition.x,
        top: context.screenPosition.y,
        backgroundColor: 'var(--theme-surface)',
        borderColor: 'var(--theme-primary)',
        color: 'var(--theme-text)',
      }}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between gap-2 px-3 py-2 border-b"
        style={{
          backgroundColor: 'var(--theme-surface-alt)',
          borderColor: 'var(--theme-border)',
        }}
      >
        {selectedItem ? (
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => {
                setSelectedItemId(null);
                setRecipeQuery('');
              }}
              className="p-1 -ml-1 rounded hover:bg-[var(--theme-surface)] text-[var(--theme-text-muted)] hover:text-[var(--theme-text)] cursor-pointer shrink-0"
              title="Back to Items (Backspace)"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
            {selectedItem.icon && (
              <img
                src={selectedItem.icon}
                alt=""
                className="w-5 h-5 rounded object-contain shrink-0"
              />
            )}
            <div className="min-w-0">
              <div className="text-xs font-bold truncate">Make {selectedItem.name}</div>
              <div className="text-[10px] text-[var(--theme-text-muted)] truncate">
                Select recipe or add as raw source
              </div>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2 min-w-0">
            <Plus className="w-4 h-4 text-[var(--theme-primary)] shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-bold truncate">Add Node</div>
              <div className="text-[10px] text-[var(--theme-text-muted)] truncate">
                Pick an item to choose a recipe, or quick-add logistics
              </div>
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded hover:bg-[var(--theme-surface)] cursor-pointer shrink-0"
          title="Close (Esc)"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Step 1: Select Item + Quick Logistics */}
      {!selectedItem ? (
        <>
          <div className="p-2 border-b border-[var(--theme-border)] space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--theme-text-muted)]" />
              <input
                ref={searchInputRef}
                type="text"
                value={itemQuery}
                onChange={(e) => {
                  setItemQuery(e.target.value);
                  setHighlightIdx(0);
                }}
                onKeyDown={handleStep1KeyDown}
                placeholder="Type an item name (e.g. Iron Plate, Water)…"
                className="w-full rounded-md border pl-8 pr-2.5 py-1.5 text-xs outline-none focus:border-[var(--theme-primary)]"
                style={{
                  backgroundColor: 'var(--theme-bg)',
                  borderColor: 'var(--theme-border)',
                }}
              />
            </div>

            {/* Quick Logistics & Utility Strip */}
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => onSelectQuickNode('splitter')}
                className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
                style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
              >
                <GitFork className="w-3 h-3 text-[var(--theme-primary)]" />
                Splitter
              </button>
              <button
                type="button"
                onClick={() => onSelectQuickNode('priority_splitter')}
                className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold hover:border-emerald-500 cursor-pointer"
                style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
              >
                <GitFork className="w-3 h-3 text-emerald-500" />
                Pri-Split
              </button>
              {hasRateSplitter && (
                <button
                  type="button"
                  onClick={() => onSelectQuickNode('rate_splitter')}
                  className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold hover:border-sky-500 cursor-pointer"
                  style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
                >
                  <GitFork className="w-3 h-3 text-sky-500" />
                  Rate Split
                </button>
              )}
              <button
                type="button"
                onClick={() => onSelectQuickNode('merger')}
                className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
                style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
              >
                <GitMerge className="w-3 h-3 text-[var(--theme-accent)]" />
                Merger
              </button>
              <button
                type="button"
                onClick={() => onSelectQuickNode('priority_merger')}
                className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold hover:border-emerald-500 cursor-pointer"
                style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
              >
                <GitMerge className="w-3 h-3 text-emerald-500" />
                Pri-Merge
              </button>
              <button
                type="button"
                onClick={() => onSelectQuickNode('sink_storage')}
                className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
                style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
              >
                <ArrowDownToLine className="w-3 h-3 text-[var(--theme-accent)]" />
                Storage
              </button>
              <button
                type="button"
                onClick={() => onSelectQuickNode('sink_awesome')}
                className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
                style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
              >
                <Zap className="w-3 h-3 text-[var(--theme-primary)]" />
                Sink
              </button>
              <button
                type="button"
                onClick={() => onSelectQuickNode('subgraph')}
                className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
                style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
              >
                <Layers className="w-3 h-3 text-violet-500" />
                Outpost
              </button>
              <button
                type="button"
                onClick={() => onSelectQuickNode('note')}
                className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold hover:border-amber-500 cursor-pointer"
                style={{ backgroundColor: 'var(--theme-surface-alt)', borderColor: 'var(--theme-border)' }}
              >
                <StickyNote className="w-3 h-3 text-amber-500" />
                Note
              </button>
            </div>
          </div>

          {/* Item Results List */}
          <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
            {visibleItems.length === 0 ? (
              <div className="text-center py-6 text-[11px] text-[var(--theme-text-muted)]">
                No items matching “{itemQuery}”.
              </div>
            ) : (
              visibleItems.map((it, idx) => {
                const alias = getDisplayAlias(it.aliases);
                const recCount = producersByItem.get(it.id)?.length ?? 0;
                const isHighlighted = idx === highlightIdx;
                return (
                  <button
                    key={it.id}
                    type="button"
                    onMouseEnter={() => setHighlightIdx(idx)}
                    onClick={() => {
                      setSelectedItemId(it.id);
                      setRecipeQuery('');
                    }}
                    className={`w-full text-left rounded-lg border px-2 py-1.5 transition-colors cursor-pointer flex items-center gap-2 ${
                      isHighlighted
                        ? 'border-[var(--theme-primary)]'
                        : 'hover:border-[var(--theme-primary)]'
                    }`}
                    style={{
                      backgroundColor: 'var(--theme-surface-alt)',
                      borderColor: isHighlighted ? 'var(--theme-primary)' : 'var(--theme-border)',
                    }}
                  >
                    {it.icon && (
                      <img src={it.icon} alt="" className="w-5 h-5 rounded object-contain shrink-0" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold truncate">{it.name}</div>
                      {alias && (
                        <div className="text-[10px] text-[var(--theme-text-muted)] truncate">
                          [{alias}]
                        </div>
                      )}
                    </div>
                    <span className="text-[10px] font-mono text-[var(--theme-text-muted)] shrink-0">
                      {recCount > 0 ? `${recCount} rec` : 'Raw'}
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 text-[var(--theme-text-muted)] shrink-0" />
                  </button>
                );
              })
            )}
          </div>
        </>
      ) : (
        /* Step 2: Pick Recipe for Selected Item (or Add as Raw Source) */
        <>
          <div className="p-2 border-b border-[var(--theme-border)] space-y-1.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--theme-text-muted)]" />
              <input
                ref={searchInputRef}
                type="text"
                value={recipeQuery}
                onChange={(e) => {
                  setRecipeQuery(e.target.value);
                  setHighlightIdx(0);
                }}
                onKeyDown={handleStep2KeyDown}
                placeholder={`Filter recipes for ${selectedItem.name}…`}
                className="w-full rounded-md border pl-8 pr-2.5 py-1.5 text-xs outline-none focus:border-[var(--theme-primary)]"
                style={{
                  backgroundColor: 'var(--theme-bg)',
                  borderColor: 'var(--theme-border)',
                }}
              />
            </div>

            <button
              type="button"
              onClick={() => onSelectRawSource(selectedItem)}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px] font-semibold hover:border-emerald-500 text-emerald-600 dark:text-emerald-400 cursor-pointer"
              style={{
                backgroundColor: 'var(--theme-surface-alt)',
                borderColor: 'var(--theme-border)',
              }}
            >
              <ArrowUpFromLine className="w-3.5 h-3.5" />
              <span>Add {selectedItem.name} as Raw Source</span>
            </button>

            {totalItemRecipes > 0 && (
              <label className="flex items-center gap-1.5 text-[10px] text-[var(--theme-text-muted)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={ignoreTierFilter}
                  onChange={(e) => setIgnoreTierFilter(e.target.checked)}
                  className="accent-[var(--theme-primary)]"
                />
                <span>
                  Show all tiers & alternates ({matchingRecipes.length}/{totalItemRecipes} recipes)
                </span>
              </label>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
            {visibleRecipes.length === 0 ? (
              <div className="text-center py-5 text-[11px] text-[var(--theme-text-muted)] space-y-1.5">
                {totalItemRecipes === 0 ? (
                  <div>
                    <strong>{selectedItem.name}</strong> has no crafting recipes — click above (or
                    press Enter) to place a Raw Source.
                  </div>
                ) : (
                  <>
                    <div>
                      No recipes for <strong>{selectedItem.name}</strong> at Tier ≤{' '}
                      {maxUnlockedTier}
                      {!allowAlternates ? ' (alternates hidden)' : ''}.
                    </div>
                    {!ignoreTierFilter && (
                      <button
                        type="button"
                        onClick={() => setIgnoreTierFilter(true)}
                        className="underline text-[var(--theme-primary)] font-semibold cursor-pointer"
                      >
                        Show all {totalItemRecipes} recipes
                      </button>
                    )}
                  </>
                )}
              </div>
            ) : (
              visibleRecipes.map((recipe, idx) => {
                const machine = profile.machines[recipe.machineId];
                const alias = getDisplayAlias(recipe.aliases);
                const isHighlighted = idx === highlightIdx;
                return (
                  <button
                    key={recipe.id}
                    type="button"
                    onMouseEnter={() => setHighlightIdx(idx)}
                    onClick={() => onSelectRecipe(recipe)}
                    className="w-full text-left rounded-lg border px-2.5 py-1.5 transition-colors cursor-pointer space-y-1"
                    style={{
                      backgroundColor: 'var(--theme-surface-alt)',
                      borderColor: isHighlighted ? 'var(--theme-primary)' : 'var(--theme-border)',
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
                            <span className="rounded px-1 text-[9px] font-bold bg-amber-500/20 text-amber-700 dark:text-amber-400 shrink-0">
                              ALT
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-[var(--theme-text-muted)] truncate">
                          {machine?.name} • T{recipe.tier}
                          {alias ? ` • [${alias}]` : ''}
                        </div>
                      </div>
                    </div>

                    {/* Compact per-machine I/O preview */}
                    <div className="text-[10px] font-mono text-[var(--theme-text-muted)] leading-snug">
                      {recipe.inputs.length > 0 ? (
                        <span>
                          {recipe.inputs
                            .map((inp) => {
                              const it = profile.items[inp.itemId];
                              const rate = (inp.amount / recipe.durationSec) * 60;
                              return `${snapRational(rate).formatted}${formatItemRateUnit(it)} ${it?.name ?? inp.itemId}`;
                            })
                            .join(' + ')}
                        </span>
                      ) : (
                        <span>Natural Extraction</span>
                      )}
                      <span className="mx-1 text-[var(--theme-primary)] font-bold">→</span>
                      <span className="text-[var(--theme-text)] font-semibold">
                        {recipe.outputs
                          .map((out) => {
                            const it = profile.items[out.itemId];
                            const rate = (out.amount / recipe.durationSec) * 60;
                            return `${snapRational(rate).formatted}${formatItemRateUnit(it)} ${it?.name ?? out.itemId}`;
                          })
                          .join(' + ')}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </>
      )}
    </div>
  );
}
