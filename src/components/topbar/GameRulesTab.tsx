import { Flame, Package, RotateCcw, Zap } from 'lucide-react';
import {
  PARTS_COST_PRESETS,
  POWER_COST_PRESETS,
  SPACE_PARTS_COST_PRESETS,
} from '../../types/gameRules';
import { useFactoryStore } from '../../store/factoryStore';
import { getProfileSpaceElevatorPhases, isDefaultGameRules } from '../../utils/gameRules';

export interface GameRulesTabProps {
  showElevatorPhases: boolean;
  onToggleElevatorPhases: () => void;
}

export function GameRulesTab({
  showElevatorPhases,
  onToggleElevatorPhases,
}: GameRulesTabProps) {
  const profile = useFactoryStore((s) => s.profile);
  const gameRules = useFactoryStore((s) => s.gameRules);
  const updateGameRules = useFactoryStore((s) => s.updateGameRules);
  const resetGameRules = useFactoryStore((s) => s.resetGameRules);

  return (
    <div className="space-y-3">
      {/* Recipe Parts Cost Multiplier (FG.GameMode.PartsCostMultiplier) */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
            <Package className="w-3.5 h-3.5 text-[var(--theme-primary)]" />
            Recipe Parts Cost
          </span>
          <label className="inline-flex items-center gap-1">
            <input
              type="number"
              min={0.1}
              max={10}
              step={0.25}
              value={gameRules.partsCostMultiplier}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v >= 0.1) updateGameRules({ partsCostMultiplier: v });
              }}
              className="w-16 rounded border px-1.5 py-0.5 text-right font-mono text-[11px] font-bold outline-none"
              style={{
                backgroundColor: 'var(--theme-surface-alt)',
                borderColor: 'var(--theme-border)',
                color: 'var(--theme-text)',
              }}
            />
            <span className="text-[11px] font-mono text-[var(--theme-text-muted)]">×</span>
          </label>
        </div>
        <div className="grid grid-cols-4 gap-1">
          {PARTS_COST_PRESETS.map((m) => {
            const active = Math.abs(gameRules.partsCostMultiplier - m) < 1e-4;
            return (
              <button
                key={m}
                type="button"
                onClick={() => updateGameRules({ partsCostMultiplier: m })}
                className={`rounded-md border py-1 text-[11px] font-mono font-semibold cursor-pointer ${
                  active ? 'text-white' : 'hover:border-[var(--theme-primary)]'
                }`}
                style={{
                  backgroundColor: active ? 'var(--theme-primary)' : 'var(--theme-surface-alt)',
                  borderColor: active ? 'var(--theme-primary)' : 'var(--theme-border)',
                }}
              >
                {m}×
              </button>
            );
          })}
        </div>
        <div className="text-[10px] text-[var(--theme-text-muted)] leading-snug">
          Scales recipe inputs with Satisfactory 1.2 integer rounding (1 mL for fluids).
        </div>
      </div>

      {/* Power Consumption Multiplier (FG.GameMode.EnergyCostMultiplier) */}
      <div
        className={`space-y-1.5 pt-2 border-t border-[var(--theme-border)] ${
          gameRules.noPower ? 'opacity-50' : ''
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
            <Zap className="w-3.5 h-3.5 text-amber-400" />
            Power Consumption
          </span>
          <label className="inline-flex items-center gap-1">
            <input
              type="number"
              min={0.05}
              max={20}
              step={0.25}
              disabled={gameRules.noPower}
              value={gameRules.powerCostMultiplier}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v >= 0.05) updateGameRules({ powerCostMultiplier: v });
              }}
              className="w-16 rounded border px-1.5 py-0.5 text-right font-mono text-[11px] font-bold outline-none disabled:opacity-50"
              style={{
                backgroundColor: 'var(--theme-surface-alt)',
                borderColor: 'var(--theme-border)',
                color: 'var(--theme-text)',
              }}
            />
            <span className="text-[11px] font-mono text-[var(--theme-text-muted)]">×</span>
          </label>
        </div>
        <div className="grid grid-cols-6 gap-1">
          {POWER_COST_PRESETS.map((m) => {
            const active =
              !gameRules.noPower && Math.abs(gameRules.powerCostMultiplier - m) < 1e-4;
            return (
              <button
                key={m}
                type="button"
                disabled={gameRules.noPower}
                onClick={() => updateGameRules({ powerCostMultiplier: m })}
                className={`rounded-md border py-1 text-[10px] font-mono font-semibold cursor-pointer disabled:cursor-not-allowed ${
                  active ? 'text-white' : 'hover:border-[var(--theme-primary)]'
                }`}
                style={{
                  backgroundColor: active ? 'var(--theme-primary)' : 'var(--theme-surface-alt)',
                  borderColor: active ? 'var(--theme-primary)' : 'var(--theme-border)',
                }}
              >
                {m}×
              </button>
            );
          })}
        </div>
      </div>

      {/* Space Elevator Deliverables Cost Multiplier (FG.GameMode.SpacePartsCostMultiplier) */}
      <div className="space-y-1.5 pt-2 border-t border-[var(--theme-border)]">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
            <Flame className="w-3.5 h-3.5 text-sky-400" />
            Space Elevator Cost
          </span>
          <select
            value={gameRules.spacePartsCostMultiplier}
            onChange={(e) =>
              updateGameRules({ spacePartsCostMultiplier: Number(e.target.value) })
            }
            className="rounded-md border px-2 py-0.5 font-mono text-[11px] font-bold outline-none cursor-pointer"
            style={{
              backgroundColor: 'var(--theme-surface-alt)',
              borderColor: 'var(--theme-border)',
              color: 'var(--theme-text)',
            }}
          >
            {SPACE_PARTS_COST_PRESETS.map((m) => (
              <option key={m} value={m}>
                {m}×
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          onClick={onToggleElevatorPhases}
          className="text-[10px] underline text-[var(--theme-text-muted)] hover:text-[var(--theme-text)] cursor-pointer"
        >
          {showElevatorPhases ? 'Hide' : 'Preview'} scaled Phase 1–5 quotas
        </button>
        {showElevatorPhases && (
          <div
            className="rounded-lg border p-2 space-y-1.5 max-h-36 overflow-y-auto text-[10px]"
            style={{
              backgroundColor: 'var(--theme-bg)',
              borderColor: 'var(--theme-border)',
            }}
          >
            {getProfileSpaceElevatorPhases(profile).map((ph) => (
              <div key={ph.phase}>
                <div className="font-bold text-[var(--theme-primary)]">{ph.label}</div>
                {ph.parts.map((pt) => (
                  <div
                    key={pt.canonicalName}
                    className="flex items-center justify-between gap-1.5 text-[var(--theme-text-muted)]"
                  >
                    <span className="inline-flex items-center gap-1 min-w-0 truncate">
                      {pt.icon && (
                        <img
                          src={pt.icon}
                          alt=""
                          className="w-3.5 h-3.5 object-contain shrink-0"
                        />
                      )}
                      <span className="truncate">{pt.name}</span>
                    </span>
                    <span className="font-mono font-semibold text-[var(--theme-text)] shrink-0">
                      {Math.max(
                        1,
                        Math.round(pt.amount * gameRules.spacePartsCostMultiplier)
                      ).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Creative Mode Rules (FG.GameRules.*) */}
      <div className="space-y-1.5 pt-2 border-t border-[var(--theme-border)]">
        <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
          Creative Rules
        </div>
        <div className="grid grid-cols-1 gap-1.5 text-[11px]">
          <label className="flex items-center justify-between cursor-pointer select-none">
            <span>No Power (0 MW consumption)</span>
            <input
              type="checkbox"
              checked={gameRules.noPower}
              onChange={(e) => updateGameRules({ noPower: e.target.checked })}
              className="accent-[var(--theme-primary)]"
            />
          </label>
          <label className="flex items-center justify-between cursor-pointer select-none">
            <span>No Fuel Cost (free generator power)</span>
            <input
              type="checkbox"
              checked={gameRules.noFuelCost}
              onChange={(e) => updateGameRules({ noFuelCost: e.target.checked })}
              className="accent-[var(--theme-primary)]"
            />
          </label>
          <label className="flex items-center justify-between cursor-pointer select-none">
            <span>No Build Cost (0 BOM materials)</span>
            <input
              type="checkbox"
              checked={gameRules.noBuildCost}
              onChange={(e) => updateGameRules({ noBuildCost: e.target.checked })}
              className="accent-[var(--theme-primary)]"
            />
          </label>
        </div>
      </div>

      {!isDefaultGameRules(gameRules) && (
        <button
          type="button"
          onClick={resetGameRules}
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
          style={{
            backgroundColor: 'var(--theme-surface-alt)',
            borderColor: 'var(--theme-border)',
          }}
        >
          <RotateCcw className="w-3 h-3" />
          <span>Reset All to Standard (1×)</span>
        </button>
      )}
    </div>
  );
}
