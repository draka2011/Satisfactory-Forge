import { RotateCcw } from 'lucide-react';
import { DEFAULT_LAYOUT_OPTIONS } from '../../layout/types';
import { useFactoryStore } from '../../store/factoryStore';

function isDefaultLayoutOptions(opts: typeof DEFAULT_LAYOUT_OPTIONS): boolean {
  return (
    opts.clockMode === DEFAULT_LAYOUT_OPTIONS.clockMode &&
    opts.distributionMode === DEFAULT_LAYOUT_OPTIONS.distributionMode &&
    opts.beltTierStrategy === DEFAULT_LAYOUT_OPTIONS.beltTierStrategy &&
    opts.scopeMode === DEFAULT_LAYOUT_OPTIONS.scopeMode &&
    opts.colorMode === DEFAULT_LAYOUT_OPTIONS.colorMode &&
    opts.showFoundations === DEFAULT_LAYOUT_OPTIONS.showFoundations &&
    opts.showConduits === DEFAULT_LAYOUT_OPTIONS.showConduits &&
    opts.showLogistics === DEFAULT_LAYOUT_OPTIONS.showLogistics &&
    opts.showLabels === DEFAULT_LAYOUT_OPTIONS.showLabels &&
    opts.megaFactoryCompact === DEFAULT_LAYOUT_OPTIONS.megaFactoryCompact
  );
}

/** Unified Schematic Layout settings (distribution, clocks, belt tiering, coloring, scope & layers). */
export function LayoutSettingsTab() {
  const layoutOptions = useFactoryStore((s) => s.layoutOptions);
  const updateLayoutOptions = useFactoryStore((s) => s.updateLayoutOptions);
  const hasCustomLayout = !isDefaultLayoutOptions(layoutOptions);

  const segBtn = (active: boolean) =>
    `flex-1 py-1 rounded text-[11px] font-semibold cursor-pointer transition ${
      active ? 'text-white shadow-sm' : 'bg-[var(--theme-surface-alt)] text-[var(--theme-text-muted)] hover:opacity-80'
    }`;

  return (
    <div className="space-y-3">
      <div className="text-[10px] text-[var(--theme-text-muted)] leading-snug">
        Controls how Schematic Layout compiles your factory into stage columns on an 8m × 8m
        foundation grid.
      </div>

      {/* Distribution Mode */}
      <div className="space-y-1">
        <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
          Distribution Mode
        </div>
        <div className="flex gap-1">
          {(['manifold', 'load_balanced'] as const).map((dm) => (
            <button
              key={dm}
              type="button"
              onClick={() => updateLayoutOptions({ distributionMode: dm })}
              className={segBtn(layoutOptions.distributionMode === dm)}
              style={
                layoutOptions.distributionMode === dm
                  ? { backgroundColor: 'var(--theme-primary)' }
                  : undefined
              }
            >
              {dm === 'manifold' ? 'Manifold' : 'Load-Balanced'}
            </button>
          ))}
        </div>
      </div>

      {/* Fractional Clocks */}
      <div className="space-y-1">
        <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
          Fractional Clocks
        </div>
        <div className="flex gap-1">
          {(['underclock_last', 'balanced_even'] as const).map((cm) => (
            <button
              key={cm}
              type="button"
              onClick={() => updateLayoutOptions({ clockMode: cm })}
              className={segBtn(layoutOptions.clockMode === cm)}
              style={
                layoutOptions.clockMode === cm
                  ? { backgroundColor: 'var(--theme-primary)' }
                  : undefined
              }
            >
              {cm === 'underclock_last' ? 'Underclock Last' : 'Even Clocks'}
            </button>
          ))}
        </div>
      </div>

      {/* Belt Tier Strategy */}
      <div className="space-y-1">
        <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
          Belt Tiering
        </div>
        <div className="flex gap-1">
          {(['optimize_per_segment', 'uniform_max'] as const).map((bs) => (
            <button
              key={bs}
              type="button"
              onClick={() => updateLayoutOptions({ beltTierStrategy: bs })}
              className={segBtn(layoutOptions.beltTierStrategy === bs)}
              style={
                layoutOptions.beltTierStrategy === bs
                  ? { backgroundColor: 'var(--theme-primary)' }
                  : undefined
              }
            >
              {bs === 'optimize_per_segment' ? 'Opt. per Segment' : 'All Max Tier'}
            </button>
          ))}
        </div>
      </div>

      {/* Color Mode & Scope */}
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
            Conduit Color
          </div>
          <div className="flex gap-1">
            {(['by_item', 'by_tier'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => updateLayoutOptions({ colorMode: m })}
                className={segBtn(layoutOptions.colorMode === m)}
                style={
                  layoutOptions.colorMode === m
                    ? { backgroundColor: 'var(--theme-primary)' }
                    : undefined
                }
              >
                {m === 'by_item' ? 'Item' : 'Tier'}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
            Scope
          </div>
          <div className="flex gap-1">
            {(['flattened', 'active'] as const).map((sc) => (
              <button
                key={sc}
                type="button"
                onClick={() => updateLayoutOptions({ scopeMode: sc })}
                className={segBtn(layoutOptions.scopeMode === sc)}
                style={
                  layoutOptions.scopeMode === sc
                    ? { backgroundColor: 'var(--theme-primary)' }
                    : undefined
                }
              >
                {sc === 'flattened' ? 'Full' : 'Active'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Visibility Layers */}
      <div
        className="pt-2 border-t space-y-1.5 text-[11px]"
        style={{ borderColor: 'var(--theme-border)' }}
      >
        <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
          Layers &amp; Summarization
        </div>
        <label className="flex items-center justify-between cursor-pointer select-none">
          <span>Foundation Grid (8m × 8m)</span>
          <input
            type="checkbox"
            checked={layoutOptions.showFoundations}
            onChange={(e) => updateLayoutOptions({ showFoundations: e.target.checked })}
            className="accent-[var(--theme-primary)]"
          />
        </label>
        <label className="flex items-center justify-between cursor-pointer select-none">
          <span>Belts &amp; Pipes</span>
          <input
            type="checkbox"
            checked={layoutOptions.showConduits}
            onChange={(e) => updateLayoutOptions({ showConduits: e.target.checked })}
            className="accent-[var(--theme-primary)]"
          />
        </label>
        <label className="flex items-center justify-between cursor-pointer select-none">
          <span>Splitters &amp; Mergers</span>
          <input
            type="checkbox"
            checked={layoutOptions.showLogistics}
            onChange={(e) => updateLayoutOptions({ showLogistics: e.target.checked })}
            className="accent-[var(--theme-primary)]"
          />
        </label>
        <label className="flex items-center justify-between cursor-pointer select-none">
          <span>Rate &amp; Tier Labels</span>
          <input
            type="checkbox"
            checked={layoutOptions.showLabels}
            onChange={(e) => updateLayoutOptions({ showLabels: e.target.checked })}
            className="accent-[var(--theme-primary)]"
          />
        </label>
        <label
          className="flex items-center justify-between cursor-pointer select-none pt-1 border-t"
          style={{ borderColor: 'var(--theme-border)' }}
          title="Summarize giant machine banks (> 4 lanes or > 64 units) into representative lanes while preserving exact 1:1 BOM counts"
        >
          <span>Mega-Factory Compact</span>
          <input
            type="checkbox"
            checked={layoutOptions.megaFactoryCompact}
            onChange={(e) => updateLayoutOptions({ megaFactoryCompact: e.target.checked })}
            className="accent-[var(--theme-primary)]"
          />
        </label>
      </div>

      {hasCustomLayout && (
        <button
          type="button"
          onClick={() => updateLayoutOptions({ ...DEFAULT_LAYOUT_OPTIONS })}
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
          style={{
            backgroundColor: 'var(--theme-surface-alt)',
            borderColor: 'var(--theme-border)',
          }}
        >
          <RotateCcw className="w-3 h-3" />
          <span>Reset Layout Defaults</span>
        </button>
      )}
    </div>
  );
}
