import type React from 'react';
import {
  AlertOctagon,
  Download,
  LayoutGrid,
  Moon,
  MoreHorizontal,
  Redo2,
  Smartphone,
  Sun,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import { useFactoryStore } from '../../store/factoryStore';
import { CanvasSettingsTab } from './CanvasSettingsTab';
import { GameRulesTab } from './GameRulesTab';
import { LayoutSettingsTab } from './LayoutSettingsTab';
import { PlannerConstraintsTab } from './PlannerConstraintsTab';

export interface MobileMenuProps {
  containerRef: React.RefObject<HTMLDivElement>;
  open: boolean;
  setOpen: React.Dispatch<React.SetStateAction<boolean>>;
  /** Closes the desktop Settings popover (used by the shared Canvas Layout Arrange actions). */
  onCloseSettings: () => void;
  onSave: () => void;
  onLoadClick: () => void;
  canInstall: boolean;
  promptInstall: () => Promise<void>;
  hasCustomRules: boolean;
  rulesBadge: string | null;
  showElevatorPhases: boolean;
  onToggleElevatorPhases: () => void;
}

const QUICK_ACTION_STYLE = {
  backgroundColor: 'var(--theme-surface-alt)',
  borderColor: 'var(--theme-border)',
} as const;

/** Tablet & Mobile Overflow Tools Menu (< lg). */
export function MobileMenu({
  containerRef,
  open,
  setOpen,
  onCloseSettings,
  onSave,
  onLoadClick,
  canInstall,
  promptInstall,
  hasCustomRules,
  rulesBadge,
  showElevatorPhases,
  onToggleElevatorPhases,
}: MobileMenuProps) {
  const profile = useFactoryStore((s) => s.profile);
  const selectedBeltTierId = useFactoryStore((s) => s.selectedBeltTierId);
  const selectedPipeTierId = useFactoryStore((s) => s.selectedPipeTierId);
  const setSelectedBeltTierId = useFactoryStore((s) => s.setSelectedBeltTierId);
  const setSelectedPipeTierId = useFactoryStore((s) => s.setSelectedPipeTierId);
  const pastLen = useFactoryStore((s) => s.past.length);
  const futureLen = useFactoryStore((s) => s.future.length);
  const undo = useFactoryStore((s) => s.undo);
  const redo = useFactoryStore((s) => s.redo);
  const tidyLayoutActiveScope = useFactoryStore((s) => s.tidyLayoutActiveScope);
  const loadDeadlockDemo = useFactoryStore((s) => s.loadDeadlockDemo);
  const colorMode = useFactoryStore((s) => s.colorMode);
  const toggleColorMode = useFactoryStore((s) => s.toggleColorMode);
  const clearCanvas = useFactoryStore((s) => s.clearCanvas);

  return (
    <div ref={containerRef} className="relative lg:hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="relative p-2 rounded-md border transition cursor-pointer"
        style={{
          backgroundColor: open
            ? 'var(--theme-surface-alt)'
            : hasCustomRules
              ? 'rgba(245, 158, 11, 0.14)'
              : 'transparent',
          borderColor: open
            ? 'var(--theme-primary)'
            : hasCustomRules
              ? 'rgba(245, 158, 11, 0.55)'
              : 'var(--theme-border)',
          color: open ? 'var(--theme-primary)' : hasCustomRules ? '#f59e0b' : 'var(--theme-text)',
        }}
        title={
          rulesBadge
            ? `Active Rules & Constraints: ${rulesBadge}`
            : 'More Tools, 1.2 Game Rules, Belt Tiers & Settings'
        }
        aria-label="More Tools and Settings"
      >
        <MoreHorizontal className="w-4 h-4" />
        {hasCustomRules && (
          <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-amber-400" />
        )}
      </button>

      {open && (
        <div
          className="absolute right-0 top-full mt-2 z-50 w-76 max-w-[92vw] max-h-[80dvh] overflow-y-auto rounded-xl border shadow-2xl p-3 space-y-3 text-xs"
          style={{
            backgroundColor: 'var(--theme-surface)',
            borderColor: 'var(--theme-border)',
            color: 'var(--theme-text)',
          }}
        >
          {/* Belt & Pipe Tier Pickers */}
          {profile && (
            <div className="space-y-2 pb-2.5 border-b border-[var(--theme-border)]">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
                Max Belt &amp; Pipe Tiers
              </div>
              <div className="grid grid-cols-1 gap-2">
                <label className="flex items-center justify-between gap-2">
                  <span className="text-[var(--theme-text-muted)]">Belt:</span>
                  <select
                    value={selectedBeltTierId}
                    onChange={(e) => setSelectedBeltTierId(e.target.value)}
                    className="flex-1 rounded-md border px-2 py-1.5 text-xs font-medium outline-none"
                    style={{
                      backgroundColor: 'var(--theme-surface-alt)',
                      borderColor: 'var(--theme-border)',
                      color: 'var(--theme-text)',
                    }}
                  >
                    {profile.logistics.belts.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.ratePerMin}/m)
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center justify-between gap-2">
                  <span className="text-[var(--theme-text-muted)]">Pipe:</span>
                  <select
                    value={selectedPipeTierId}
                    onChange={(e) => setSelectedPipeTierId(e.target.value)}
                    className="flex-1 rounded-md border px-2 py-1.5 text-xs font-medium outline-none"
                    style={{
                      backgroundColor: 'var(--theme-surface-alt)',
                      borderColor: 'var(--theme-border)',
                      color: 'var(--theme-text)',
                    }}
                  >
                    {profile.logistics.pipes.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.ratePerMin} m³/m)
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          )}

          {/* Quick Actions Grid */}
          <div className="grid grid-cols-2 gap-1.5 pb-2.5 border-b border-[var(--theme-border)]">
            <button
              type="button"
              disabled={pastLen === 0}
              onClick={() => {
                undo();
                setOpen(false);
              }}
              className="sm:hidden inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 font-semibold disabled:opacity-35 cursor-pointer"
              style={QUICK_ACTION_STYLE}
            >
              <Undo2 className="w-3.5 h-3.5" /> Undo
            </button>
            <button
              type="button"
              disabled={futureLen === 0}
              onClick={() => {
                redo();
                setOpen(false);
              }}
              className="sm:hidden inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 font-semibold disabled:opacity-35 cursor-pointer"
              style={QUICK_ACTION_STYLE}
            >
              <Redo2 className="w-3.5 h-3.5" /> Redo
            </button>

            <button
              type="button"
              onClick={() => {
                tidyLayoutActiveScope();
                setOpen(false);
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 font-semibold cursor-pointer"
              style={QUICK_ACTION_STYLE}
              title="Nudges buildings into clean rows/columns while keeping your arrangement"
            >
              <LayoutGrid className="w-3.5 h-3.5" /> Tidy Layout
            </button>
            <button
              type="button"
              onClick={() => {
                loadDeadlockDemo();
                setOpen(false);
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-500/40 text-red-400 px-2.5 py-2 font-semibold cursor-pointer"
            >
              <AlertOctagon className="w-3.5 h-3.5" /> Deadlock Demo
            </button>
            <button
              type="button"
              onClick={() => {
                onSave();
                setOpen(false);
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 font-semibold cursor-pointer"
              style={QUICK_ACTION_STYLE}
            >
              <Download className="w-3.5 h-3.5" /> Save JSON
            </button>
            <button
              type="button"
              onClick={() => {
                onLoadClick();
                setOpen(false);
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 font-semibold cursor-pointer"
              style={QUICK_ACTION_STYLE}
            >
              <Upload className="w-3.5 h-3.5" /> Load / .sfmd
            </button>
            <button
              type="button"
              onClick={toggleColorMode}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 font-semibold cursor-pointer"
              style={QUICK_ACTION_STYLE}
            >
              {colorMode === 'dark' ? (
                <>
                  <Sun className="w-3.5 h-3.5 text-amber-400" /> Light Mode
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5 text-indigo-500" /> Dark Mode
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                clearCanvas();
                setOpen(false);
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-500/30 text-red-400 px-2.5 py-2 font-semibold cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" /> Clear All
            </button>
            {canInstall && (
              <button
                type="button"
                onClick={() => {
                  void promptInstall();
                  setOpen(false);
                }}
                className="col-span-2 inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 font-bold text-white cursor-pointer shadow"
                style={{ backgroundColor: 'var(--theme-primary)' }}
              >
                <Smartphone className="w-3.5 h-3.5" /> Install App (Offline)
              </button>
            )}
          </div>

          {/* Satisfactory 1.2 Game Rules */}
          <div className="pb-2.5 border-b border-[var(--theme-border)]">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--theme-primary)] mb-2">
              Game Rules (1.2)
            </div>
            <GameRulesTab
              showElevatorPhases={showElevatorPhases}
              onToggleElevatorPhases={onToggleElevatorPhases}
            />
          </div>

          {/* Planner Constraints */}
          <div className="pb-2.5 border-b border-[var(--theme-border)]">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--theme-primary)] mb-2">
              Planner Constraints
            </div>
            <PlannerConstraintsTab />
          </div>

          {/* Canvas Settings */}
          <div className="pb-2.5 border-b border-[var(--theme-border)]">
            <CanvasSettingsTab onCloseSettings={onCloseSettings} />
          </div>

          {/* Schematic Layout Settings */}
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--theme-primary)] mb-2">
              Schematic Layout
            </div>
            <LayoutSettingsTab />
          </div>
        </div>
      )}
    </div>
  );
}
