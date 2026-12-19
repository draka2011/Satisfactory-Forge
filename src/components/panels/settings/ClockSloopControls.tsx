import { Sparkles } from 'lucide-react';

export interface OverclockControlProps {
  effOc: number;
  minPct: number;
  maxPct: number;
  clockLocked: boolean;
  onChangeOverclock: (overclock: number) => void;
}

export function OverclockControl({
  effOc,
  minPct,
  maxPct,
  clockLocked,
  onChangeOverclock,
}: OverclockControlProps) {
  return (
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
              onChangeOverclock(pct / 100);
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
        onChange={(e) => onChangeOverclock(Number(e.target.value) / 100)}
        className="w-full accent-[var(--theme-primary)] disabled:opacity-40"
      />
    </div>
  );
}

export interface SomersloopControlProps {
  somersloops: number;
  maxSloops: number;
  onChangeSomersloops: (somersloops: number) => void;
}

export function SomersloopControl({
  somersloops,
  maxSloops,
  onChangeSomersloops,
}: SomersloopControlProps) {
  if (maxSloops <= 0) return null;

  return (
    <label className="block space-y-1">
      <div className="flex justify-between text-[11px] text-[var(--theme-text-muted)]">
        <span className="inline-flex items-center gap-1">
          <Sparkles className="w-3 h-3 text-fuchsia-600 dark:text-fuchsia-400" /> Somersloops
        </span>
        <span className="font-mono font-semibold text-fuchsia-600 dark:text-fuchsia-400">
          {somersloops} / {maxSloops} ({(1 + somersloops / maxSloops).toFixed(2)}×)
        </span>
      </div>
      <input
        type="range"
        min={0}
        max={maxSloops}
        step={1}
        value={somersloops}
        onChange={(e) => onChangeSomersloops(Number(e.target.value))}
        className="w-full accent-fuchsia-500"
      />
    </label>
  );
}
