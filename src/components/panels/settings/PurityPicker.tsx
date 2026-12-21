import { Minus, Plus } from 'lucide-react';
import {
  getDominantPurity,
  PURITY_MULTIPLIER,
  sanitizePurityCounts,
  type PurityNodeCounts,
  type ResourceNodePurity,
} from '../../../types/graph';
import { snapRational } from '../../../solver/rational';

const PURITY_OPTIONS: Array<{
  id: ResourceNodePurity;
  label: string;
  mult: string;
  activeClass: string;
  badgeTextClass: string;
}> = [
  {
    id: 'impure',
    label: 'Impure',
    mult: '0.5×',
    activeClass: 'bg-amber-600 text-white border-amber-500',
    badgeTextClass: 'text-amber-600 dark:text-amber-400',
  },
  {
    id: 'normal',
    label: 'Normal',
    mult: '1×',
    activeClass: 'bg-sky-600 text-white border-sky-500',
    badgeTextClass: 'text-sky-600 dark:text-sky-400',
  },
  {
    id: 'pure',
    label: 'Pure',
    mult: '2×',
    activeClass: 'bg-emerald-600 text-white border-emerald-500',
    badgeTextClass: 'text-emerald-600 dark:text-emerald-400',
  },
];

export interface PurityPickerProps {
  purity: ResourceNodePurity;
  purityCounts?: PurityNodeCounts;
  /** Current node/machine count (used to pre-seed Mixed Cluster mode from Single Purity). */
  machineCount: number;
  /** Base output rate of 1 Normal machine at 100% clock (for live per-tier rate hints). */
  normalRateAt100?: number;
  /** Rate unit suffix e.g. '/min' or ' m³/min'. */
  rateUnit?: string;
  onChangeSingle: (purity: ResourceNodePurity) => void;
  onChangeMixed: (counts: PurityNodeCounts) => void;
}

export function PurityPicker({
  purity,
  purityCounts,
  machineCount,
  normalRateAt100,
  rateUnit = '/min',
  onChangeSingle,
  onChangeMixed,
}: PurityPickerProps) {
  const cleanMixed = sanitizePurityCounts(purityCounts);
  const isMixed = Boolean(cleanMixed);

  const switchToMixed = () => {
    const seedCount = Math.max(1, Math.round(machineCount || 1));
    onChangeMixed({
      impure: purity === 'impure' ? seedCount : 0,
      normal: purity === 'normal' ? seedCount : 0,
      pure: purity === 'pure' ? seedCount : 0,
    });
  };

  const switchToSingle = () => {
    onChangeSingle(cleanMixed ? getDominantPurity(cleanMixed) : purity);
  };

  const adjustTier = (tier: ResourceNodePurity, delta: number) => {
    const base: PurityNodeCounts = cleanMixed ?? { impure: 0, normal: 1, pure: 0 };
    const nextVal = Math.max(0, base[tier] + delta);
    const next: PurityNodeCounts = { ...base, [tier]: nextVal };
    if (next.impure + next.normal + next.pure <= 0) return;
    onChangeMixed(next);
  };

  const setTier = (tier: ResourceNodePurity, value: number) => {
    const base: PurityNodeCounts = cleanMixed ?? { impure: 0, normal: 1, pure: 0 };
    const nextVal = Math.max(0, Math.min(999, Math.floor(Number.isFinite(value) ? value : 0)));
    const next: PurityNodeCounts = { ...base, [tier]: nextVal };
    if (next.impure + next.normal + next.pure <= 0) return;
    onChangeMixed(next);
  };

  const totalNodes = cleanMixed
    ? cleanMixed.impure + cleanMixed.normal + cleanMixed.pure
    : Math.max(0, machineCount || 0);
  const weightedEquiv = cleanMixed
    ? cleanMixed.impure * PURITY_MULTIPLIER.impure +
      cleanMixed.normal * PURITY_MULTIPLIER.normal +
      cleanMixed.pure * PURITY_MULTIPLIER.pure
    : totalNodes * PURITY_MULTIPLIER[purity];

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--theme-text-muted)]">
        <span>Resource Node Purity</span>
        <div
          className="inline-flex items-center rounded-md border p-0.5 text-[10px]"
          style={{
            backgroundColor: 'var(--theme-bg)',
            borderColor: 'var(--theme-border)',
          }}
        >
          <button
            type="button"
            onClick={switchToSingle}
            className={`px-1.5 py-0.5 rounded font-semibold cursor-pointer transition ${
              !isMixed ? 'text-white' : 'text-[var(--theme-text-muted)] hover:opacity-80'
            }`}
            style={!isMixed ? { backgroundColor: 'var(--theme-primary)' } : undefined}
            title="All miners in this box share one node purity"
          >
            Single
          </button>
          <button
            type="button"
            onClick={switchToMixed}
            data-testid="purity-mode-mixed"
            className={`px-1.5 py-0.5 rounded font-semibold cursor-pointer transition ${
              isMixed ? 'text-white' : 'text-[var(--theme-text-muted)] hover:opacity-80'
            }`}
            style={isMixed ? { backgroundColor: 'var(--theme-primary)' } : undefined}
            title="Combine multiple nodes of different purities (e.g. 1 Pure + 2 Normal) on the same miner tier"
          >
            Mixed
          </button>
        </div>
      </div>

      {!isMixed ? (
        <div className="grid grid-cols-3 gap-1">
          {PURITY_OPTIONS.map((opt) => {
            const isAct = purity === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeSingle(opt.id)}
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
      ) : (
        <div
          className="rounded-lg border p-2 space-y-1.5"
          data-testid="mixed-purity-cluster"
          style={{
            backgroundColor: 'var(--theme-surface-alt)',
            borderColor: 'var(--theme-border)',
          }}
        >
          {PURITY_OPTIONS.map((opt) => {
            const cnt = cleanMixed![opt.id];
            const tierRate =
              normalRateAt100 !== undefined
                ? normalRateAt100 * PURITY_MULTIPLIER[opt.id] * cnt
                : null;
            const canDec = cnt > 0 && totalNodes > 1;
            return (
              <div
                key={opt.id}
                className="flex items-center justify-between gap-1.5 text-[11px]"
              >
                <div className="min-w-0 flex-1 flex items-center gap-1.5">
                  <span className={`font-bold ${opt.badgeTextClass}`}>{opt.label}</span>
                  <span className="text-[10px] text-[var(--theme-text-muted)]">({opt.mult})</span>
                  {tierRate !== null && cnt > 0 && (
                    <span className="font-mono text-[10px] text-[var(--theme-text-muted)] truncate">
                      {snapRational(tierRate).formatted}
                      {rateUnit}
                    </span>
                  )}
                </div>
                <div className="inline-flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={!canDec}
                    onClick={() => adjustTier(opt.id, -1)}
                    aria-label={`Decrease ${opt.label} nodes`}
                    className="w-5 h-5 inline-flex items-center justify-center rounded border hover:border-[var(--theme-primary)] disabled:opacity-35 cursor-pointer"
                    style={{
                      backgroundColor: 'var(--theme-bg)',
                      borderColor: 'var(--theme-border)',
                    }}
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <input
                    type="number"
                    min={0}
                    max={999}
                    step={1}
                    aria-label={`${opt.label} node count`}
                    value={cnt}
                    onChange={(e) => setTier(opt.id, Number(e.target.value))}
                    className="w-11 text-center rounded border px-1 py-0.5 text-[11px] font-mono font-bold"
                    style={{
                      backgroundColor: 'var(--theme-bg)',
                      borderColor: 'var(--theme-border)',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => adjustTier(opt.id, 1)}
                    aria-label={`Increase ${opt.label} nodes`}
                    className="w-5 h-5 inline-flex items-center justify-center rounded border hover:border-[var(--theme-primary)] cursor-pointer"
                    style={{
                      backgroundColor: 'var(--theme-bg)',
                      borderColor: 'var(--theme-border)',
                    }}
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>
              </div>
            );
          })}
          <div
            className="flex items-center justify-between pt-1.5 border-t text-[10px]"
            style={{ borderColor: 'var(--theme-border)' }}
          >
            <span className="font-semibold text-[var(--theme-text)]">
              {totalNodes} {totalNodes === 1 ? 'Node / Miner' : 'Nodes / Miners'}
            </span>
            <span className="font-mono text-[var(--theme-text-muted)]">
              {normalRateAt100 !== undefined
                ? `${snapRational(normalRateAt100 * weightedEquiv).formatted}${rateUnit} @ 100%`
                : `${snapRational(weightedEquiv).formatted}× norm equiv`}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
