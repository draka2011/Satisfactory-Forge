import React, { useEffect, useRef, useState } from 'react';
import {
  AlertOctagon,
  CornerDownRight,
  Download,
  Flame,
  Grid3x3,
  LayoutGrid,
  Moon,
  MoreHorizontal,
  Package,
  PanelLeft,
  PanelRight,
  Redo2,
  RotateCcw,
  Route,
  Settings,
  Smartphone,
  Sparkles,
  Spline,
  Sun,
  Trash2,
  Undo2,
  Upload,
  Workflow,
  Zap,
} from 'lucide-react';
import type { ModProfileId } from '../types/profile';
import type { SavedFactoryDocument } from '../types/graph';
import {
  PARTS_COST_PRESETS,
  POWER_COST_PRESETS,
  SPACE_PARTS_COST_PRESETS,
} from '../types/gameRules';
import { useFactoryStore, type ConnectionStyle } from '../store/factoryStore';
import {
  formatActiveGameRulesBadge,
  getProfileSpaceElevatorPhases,
  isDefaultGameRules,
} from '../utils/gameRules';
import { isSfmdDocument } from '../utils/sfmdImporter';
import { usePwaInstall } from '../utils/pwa';
import {
  formatPlannerConstraintsBadge,
  isDefaultPlannerConstraints,
} from '../types/plannerConstraints';

const GRID_PRESETS = [40, 80, 100, 160, 200] as const;

const CONNECTION_STYLE_OPTIONS: Array<{
  id: ConnectionStyle;
  label: string;
  desc: string;
  icon: typeof Spline;
}> = [
  { id: 'curved', label: 'Curved', desc: 'Smooth Bézier lines', icon: Spline },
  { id: 'angled', label: 'Angled', desc: '90° orthogonal elbows', icon: CornerDownRight },
  { id: 'avoidance', label: 'Auto-Avoid', desc: 'Routes around buildings', icon: Route },
];

const PROFILE_OPTIONS: Array<{ id: ModProfileId; label: string; dotColor: string }> = [
  { id: 'vanilla', label: 'Vanilla 1.2', dotColor: '#f97316' },
  { id: 'sf_plus', label: 'SF+', dotColor: '#14b8a6' },
  { id: 'pep', label: 'PEP', dotColor: '#0ea5e9' },
  { id: 'fantisfactory', label: 'FantisFactory', dotColor: '#b45309' },
];

export function TopBar() {
  const profileId = useFactoryStore((s) => s.profileId);
  const profile = useFactoryStore((s) => s.profile);
  const profileLoading = useFactoryStore((s) => s.profileLoading);
  const selectedBeltTierId = useFactoryStore((s) => s.selectedBeltTierId);
  const selectedPipeTierId = useFactoryStore((s) => s.selectedPipeTierId);
  const pastLen = useFactoryStore((s) => s.past.length);
  const futureLen = useFactoryStore((s) => s.future.length);
  const solverResult = useFactoryStore((s) => s.solverResult);
  const solving = useFactoryStore((s) => s.solving);
  const selectedNodeIdsCount = useFactoryStore((s) => s.selectedNodeIds.length);

  const loadProfile = useFactoryStore((s) => s.loadProfile);
  const setSelectedBeltTierId = useFactoryStore((s) => s.setSelectedBeltTierId);
  const setSelectedPipeTierId = useFactoryStore((s) => s.setSelectedPipeTierId);
  const undo = useFactoryStore((s) => s.undo);
  const redo = useFactoryStore((s) => s.redo);
  const setWizardOpen = useFactoryStore((s) => s.setWizardOpen);
  const exportDocument = useFactoryStore((s) => s.exportDocument);
  const importDocument = useFactoryStore((s) => s.importDocument);
  const importSfmdDocument = useFactoryStore((s) => s.importSfmdDocument);
  const clearCanvas = useFactoryStore((s) => s.clearCanvas);
  const loadDeadlockDemo = useFactoryStore((s) => s.loadDeadlockDemo);
  const tidyLayoutActiveScope = useFactoryStore((s) => s.tidyLayoutActiveScope);
  const autoLayoutActiveScope = useFactoryStore((s) => s.autoLayoutActiveScope);
  const colorMode = useFactoryStore((s) => s.colorMode);
  const toggleColorMode = useFactoryStore((s) => s.toggleColorMode);
  const leftPaneOpen = useFactoryStore((s) => s.leftPaneOpen);
  const toggleLeftPane = useFactoryStore((s) => s.toggleLeftPane);
  const rightPaneOpen = useFactoryStore((s) => s.rightPaneOpen);
  const toggleRightPane = useFactoryStore((s) => s.toggleRightPane);
  const canvasSettings = useFactoryStore((s) => s.canvasSettings);
  const updateCanvasSettings = useFactoryStore((s) => s.updateCanvasSettings);
  const gameRules = useFactoryStore((s) => s.gameRules);
  const updateGameRules = useFactoryStore((s) => s.updateGameRules);
  const resetGameRules = useFactoryStore((s) => s.resetGameRules);
  const plannerConstraints = useFactoryStore((s) => s.plannerConstraints);
  const updatePlannerConstraints = useFactoryStore((s) => s.updatePlannerConstraints);
  const resetPlannerConstraints = useFactoryStore((s) => s.resetPlannerConstraints);
  const activeView = useFactoryStore((s) => s.activeView);
  const setActiveView = useFactoryStore((s) => s.setActiveView);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const settingsRef = useRef<HTMLDivElement | null>(null);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'rules' | 'planner' | 'canvas'>('rules');
  const [showElevatorPhases, setShowElevatorPhases] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { canInstall, promptInstall } = usePwaInstall();

  const gameRulesBadge = formatActiveGameRulesBadge(gameRules);
  const constraintsBadge = formatPlannerConstraintsBadge(plannerConstraints);
  const rulesBadge =
    [gameRulesBadge, constraintsBadge].filter((b): b is string => Boolean(b)).join(' · ') || null;
  const hasCustomConstraints = !isDefaultPlannerConstraints(plannerConstraints);
  const hasCustomRules = !isDefaultGameRules(gameRules) || hasCustomConstraints;

  useEffect(() => {
    if (!settingsOpen && !mobileMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (settingsOpen && settingsRef.current && !settingsRef.current.contains(e.target as Node)) {
        setSettingsOpen(false);
      }
      if (
        mobileMenuOpen &&
        mobileMenuRef.current &&
        !mobileMenuRef.current.contains(e.target as Node)
      ) {
        setMobileMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSettingsOpen(false);
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [settingsOpen, mobileMenuOpen]);

  const handleSave = () => {
    const doc = exportDocument();
    const blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `satisfactory_forge_${doc.profileId}_${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleLoadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      if (isSfmdDocument(parsed)) {
        const res = importSfmdDocument(parsed, file.name);
        if (res.warnings.length > 0) {
          alert(
            `Imported ${res.importedNodeCount} nodes & ${res.importedEdgeCount} connections from Satisfactory Modeler (.sfmd).\n\nNotes:\n• ${res.warnings.join('\n• ')}`
          );
        }
      } else {
        await importDocument(parsed as SavedFactoryDocument);
      }
    } catch (err) {
      alert(`Failed to load factory file: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const renderGameRulesControls = () => (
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
            const active = !gameRules.noPower && Math.abs(gameRules.powerCostMultiplier - m) < 1e-4;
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
            onChange={(e) => updateGameRules({ spacePartsCostMultiplier: Number(e.target.value) })}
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
          onClick={() => setShowElevatorPhases((v) => !v)}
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
                        <img src={pt.icon} alt="" className="w-3.5 h-3.5 object-contain shrink-0" />
                      )}
                      <span className="truncate">{pt.name}</span>
                    </span>
                    <span className="font-mono font-semibold text-[var(--theme-text)] shrink-0">
                      {Math.max(1, Math.round(pt.amount * gameRules.spacePartsCostMultiplier)).toLocaleString()}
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

  const renderPlannerControls = () => (
    <div className="space-y-3">
      <div className="text-[10px] text-[var(--theme-text-muted)] leading-snug">
        Planning preferences applied by the solver, Layout, Wizard, Quick-Connect, Target Output,
        Round and Bake. They never change recipes or game data, and stored node values come back
        when a constraint is turned off.
      </div>
      {/* Planner Constraints (planning preferences, not game rules) */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
          Auto-Setup Constraints
        </div>
        <div className="grid grid-cols-1 gap-1.5 text-[11px]">
          <label
            className="flex items-center justify-between cursor-pointer select-none"
            title="Keep all auto-setup, Wizard, Quick-Connect, Round, and Layout machines at >= 100% clock (whole machines instead of underclocking)"
          >
            <span>No Underclocking (min 100%, whole machines)</span>
            <input
              type="checkbox"
              checked={plannerConstraints.noUnderclocking}
              onChange={(e) => updatePlannerConstraints({ noUnderclocking: e.target.checked })}
              className="accent-[var(--theme-primary)]"
            />
          </label>
          <label
            className="flex items-center justify-between cursor-pointer select-none"
            title="Prevent overclocking above 100%; Target Output and auto-setup add machines instead of Power Shards"
          >
            <span>No Overclocking (max 100%, 0 shards)</span>
            <input
              type="checkbox"
              checked={plannerConstraints.noOverclocking}
              onChange={(e) => updatePlannerConstraints({ noOverclocking: e.target.checked })}
              className="accent-[var(--theme-primary)]"
            />
          </label>
          <label
            className="flex items-center justify-between cursor-pointer select-none"
            title="Disable Somersloop slots across solver, layout, and building settings"
          >
            <span>No Somersloops (disable sloop slots)</span>
            <input
              type="checkbox"
              checked={plannerConstraints.noSomersloops}
              onChange={(e) => updatePlannerConstraints({ noSomersloops: e.target.checked })}
              className="accent-[var(--theme-primary)]"
            />
          </label>
        </div>
      </div>

      {hasCustomConstraints && (
        <button
          type="button"
          onClick={resetPlannerConstraints}
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
          style={{
            backgroundColor: 'var(--theme-surface-alt)',
            borderColor: 'var(--theme-border)',
          }}
        >
          <RotateCcw className="w-3 h-3" />
          <span>Clear Planner Constraints</span>
        </button>
      )}
    </div>
  );

  const renderCanvasSettingsControls = () => (
    <>
      {/* Grid Settings */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
            <Grid3x3 className="w-3.5 h-3.5 text-[var(--theme-primary)]" />
            Grid Size
          </span>
          <span className="font-mono font-bold text-[11px]">{canvasSettings.gridSize} px</span>
        </div>

        <div className="grid grid-cols-5 gap-1">
          {GRID_PRESETS.map((sz) => {
            const active = canvasSettings.gridSize === sz;
            return (
              <button
                key={sz}
                type="button"
                onClick={() => updateCanvasSettings({ gridSize: sz })}
                className={`rounded-md border py-1 text-[11px] font-mono font-semibold cursor-pointer ${
                  active ? 'text-white' : 'hover:border-[var(--theme-primary)]'
                }`}
                style={{
                  backgroundColor: active ? 'var(--theme-primary)' : 'var(--theme-surface-alt)',
                  borderColor: active ? 'var(--theme-primary)' : 'var(--theme-border)',
                }}
              >
                {sz}
              </button>
            );
          })}
        </div>

        <input
          type="range"
          min={20}
          max={320}
          step={10}
          value={canvasSettings.gridSize}
          onChange={(e) => updateCanvasSettings({ gridSize: Number(e.target.value) })}
          className="w-full accent-[var(--theme-primary)]"
        />

        <div className="grid grid-cols-2 gap-1 pt-0.5">
          {(['lines', 'dots'] as const).map((st) => {
            const active = canvasSettings.gridStyle === st;
            return (
              <button
                key={st}
                type="button"
                onClick={() => updateCanvasSettings({ gridStyle: st })}
                className={`rounded-md border py-1 text-[11px] font-semibold cursor-pointer ${
                  active ? 'text-white' : 'hover:border-[var(--theme-primary)]'
                }`}
                style={{
                  backgroundColor: active ? 'var(--theme-primary)' : 'var(--theme-surface-alt)',
                  borderColor: active ? 'var(--theme-primary)' : 'var(--theme-border)',
                }}
              >
                {st === 'lines' ? 'Grid Lines' : 'Grid Dots'}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-2 gap-x-2 gap-y-1 pt-0.5 text-[11px]">
          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={canvasSettings.snapToGrid}
              onChange={(e) => updateCanvasSettings({ snapToGrid: e.target.checked })}
              className="accent-[var(--theme-primary)]"
            />
            <span>Snap to grid</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={canvasSettings.showGrid}
              onChange={(e) => updateCanvasSettings({ showGrid: e.target.checked })}
              className="accent-[var(--theme-primary)]"
            />
            <span>Show grid</span>
          </label>
          <label className="col-span-2 inline-flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={canvasSettings.showAlignmentGuides}
              onChange={(e) => updateCanvasSettings({ showAlignmentGuides: e.target.checked })}
              className="accent-[var(--theme-primary)]"
            />
            <span>Live alignment guides while dragging</span>
          </label>
        </div>
      </div>

      {/* Layout Actions */}
      <div className="space-y-1.5 pt-2 border-t border-[var(--theme-border)]">
        <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
          Layout Arrange
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => {
              tidyLayoutActiveScope();
              setSettingsOpen(false);
            }}
            className="rounded-md border px-2 py-1.5 text-[11px] font-bold text-white cursor-pointer"
            style={{
              backgroundColor: 'var(--theme-primary)',
              borderColor: 'var(--theme-primary)',
            }}
            title="Gently nudges buildings into clean rows/columns & resolves overlaps while keeping your arrangement"
          >
            Tidy (Keep Layout)
          </button>
          <button
            type="button"
            onClick={() => {
              autoLayoutActiveScope();
              setSettingsOpen(false);
            }}
            className="rounded-md border px-2 py-1.5 text-[11px] font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
            style={{
              backgroundColor: 'var(--theme-surface-alt)',
              borderColor: 'var(--theme-border)',
            }}
            title="Rebuilds the entire canvas from scratch into a fresh Left-to-Right Dagre tree"
          >
            Rebuild LR (Reset)
          </button>
        </div>
      </div>

      {/* Connection Style */}
      <div className="space-y-1.5 pt-2 border-t border-[var(--theme-border)]">
        <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
          Connection Style
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {CONNECTION_STYLE_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = canvasSettings.connectionStyle === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => updateCanvasSettings({ connectionStyle: opt.id })}
                className={`flex flex-col items-center justify-center gap-1 rounded-lg border px-1.5 py-2 text-center transition cursor-pointer ${
                  active ? 'text-white shadow-sm' : 'hover:border-[var(--theme-primary)]'
                }`}
                style={{
                  backgroundColor: active ? 'var(--theme-primary)' : 'var(--theme-surface-alt)',
                  borderColor: active ? 'var(--theme-primary)' : 'var(--theme-border)',
                }}
                title={opt.desc}
              >
                <Icon className="w-4 h-4" />
                <span className="text-[11px] font-bold leading-none">{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </>
  );

  return (
    <header
      className="min-h-13 shrink-0 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 px-2 sm:px-3 lg:px-4 py-1.5 border-b select-none relative z-30"
      style={{
        backgroundColor: 'var(--theme-surface)',
        borderColor: 'var(--theme-border)',
        color: 'var(--theme-text)',
      }}
    >
      {/* Left: Catalog Toggle, Brand, Profile Switcher, and ALWAYS-VISIBLE Flow | Layout Switcher */}
      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 shrink-0">
        <button
          type="button"
          onClick={toggleLeftPane}
          className="p-2 lg:p-1.5 rounded-md border transition cursor-pointer shrink-0"
          style={{
            backgroundColor: leftPaneOpen ? 'var(--theme-surface-alt)' : 'transparent',
            borderColor: leftPaneOpen ? 'var(--theme-border)' : 'transparent',
            color: leftPaneOpen ? 'var(--theme-primary)' : 'var(--theme-text-muted)',
          }}
          title={leftPaneOpen ? 'Collapse Left Catalog Pane ([)' : 'Expand Left Catalog Pane ([)'}
          aria-label="Toggle Left Catalog Pane"
        >
          <PanelLeft className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-2 shrink-0">
          <div
            className="w-7 h-7 rounded-lg flex items-center justify-center font-black text-white text-sm shadow"
            style={{ backgroundColor: 'var(--theme-primary)' }}
          >
            SF
          </div>
          <div className="leading-tight hidden 2xl:block">
            <div className="text-sm font-bold font-display tracking-tight">Satisfactory Forge</div>
            <div className="text-[10px] text-[var(--theme-text-muted)]">
              {solving
                ? 'Solving…'
                : solverResult
                  ? `HiGHS ${solverResult.solveTimeMs.toFixed(1)} ms`
                  : 'Ready'}
            </div>
          </div>
        </div>

        {/* Profile Selector: Compact <select> on phones/tablets/laptops (< 2xl), full pills on 2xl+ */}
        <select
          aria-label="Mod Profile"
          disabled={profileLoading}
          value={profileId}
          onChange={(e) => loadProfile(e.target.value as ModProfileId, true)}
          className="2xl:hidden rounded-lg border px-2 py-1.5 text-xs font-semibold outline-none max-w-[116px] sm:max-w-[132px] shrink-0 cursor-pointer"
          style={{
            backgroundColor: 'var(--theme-bg)',
            borderColor: 'var(--theme-border)',
            color: 'var(--theme-text)',
          }}
        >
          {PROFILE_OPTIONS.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.label}
            </option>
          ))}
        </select>

        <div
          className="hidden 2xl:flex items-center rounded-lg p-0.5 border shrink-0"
          style={{
            backgroundColor: 'var(--theme-bg)',
            borderColor: 'var(--theme-border)',
          }}
        >
          {PROFILE_OPTIONS.map((opt) => {
            const active = profileId === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                disabled={profileLoading}
                onClick={() => loadProfile(opt.id, true)}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-all cursor-pointer ${
                  active ? 'text-white shadow-sm' : 'text-[var(--theme-text-muted)] hover:opacity-80'
                }`}
                style={active ? { backgroundColor: 'var(--theme-primary)' } : undefined}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: active ? '#ffffff' : opt.dotColor }}
                />
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>

        {/* View Switcher: ALWAYS visible on mobile, tablet, and desktop! */}
        <div
          className="flex items-center rounded-lg p-0.5 border shrink-0"
          style={{
            backgroundColor: 'var(--theme-bg)',
            borderColor: 'var(--theme-border)',
          }}
          role="tablist"
          aria-label="Workspace View"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeView === 'flow'}
            onClick={() => setActiveView('flow')}
            className={`inline-flex items-center gap-1 rounded-md px-2 sm:px-2.5 py-1.5 sm:py-1 text-xs font-bold transition-all cursor-pointer ${
              activeView === 'flow'
                ? 'text-white shadow-sm'
                : 'text-[var(--theme-text-muted)] hover:opacity-80'
            }`}
            style={activeView === 'flow' ? { backgroundColor: 'var(--theme-primary)' } : undefined}
            title="Flow Graph View (Recipe & Rate Simulator)"
          >
            <Workflow className="w-3.5 h-3.5" />
            <span>Flow</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeView === 'layout'}
            onClick={() => setActiveView('layout')}
            className={`inline-flex items-center gap-1 rounded-md px-2 sm:px-2.5 py-1.5 sm:py-1 text-xs font-bold transition-all cursor-pointer ${
              activeView === 'layout'
                ? 'text-white shadow-sm'
                : 'text-[var(--theme-text-muted)] hover:opacity-80'
            }`}
            style={activeView === 'layout' ? { backgroundColor: 'var(--theme-primary)' } : undefined}
            title="Physical Factory Layout View (8m Foundations, Manifolds, Splitters & Mergers)"
          >
            <Grid3x3 className="w-3.5 h-3.5" />
            <span>Layout</span>
          </button>
        </div>
      </div>

      {/* Center: Logistics Tier Selectors (visible on xl+; also in Settings popover on lg, Layout toolbar, and tablet More menu) */}
      {profile && (
        <div className="hidden xl:flex items-center gap-2 text-xs shrink-0">
          <label className="flex items-center gap-1">
            <span className="text-[var(--theme-text-muted)] font-medium">Belt:</span>
            <select
              value={selectedBeltTierId}
              onChange={(e) => setSelectedBeltTierId(e.target.value)}
              className="rounded-md border px-2 py-1 text-xs font-medium outline-none max-w-[135px] 2xl:max-w-[165px]"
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

          <label className="flex items-center gap-1">
            <span className="text-[var(--theme-text-muted)] font-medium">Pipe:</span>
            <select
              value={selectedPipeTierId}
              onChange={(e) => setSelectedPipeTierId(e.target.value)}
              className="rounded-md border px-2 py-1 text-xs font-medium outline-none max-w-[125px] 2xl:max-w-[155px]"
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
      )}

      {/* Right: Primary Action + Desktop Tools / Tablet-Mobile Overflow Menu + Right Inspector Toggle */}
      <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => setWizardOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-md px-2.5 sm:px-3 py-1.5 text-xs font-bold text-white shadow hover:brightness-110 transition cursor-pointer"
          style={{ backgroundColor: 'var(--theme-primary)' }}
          title="Auto-Expand Production Chain Wizard"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Auto-Expand</span>
        </button>

        {/* Undo / Redo on sm+ */}
        <button
          type="button"
          disabled={pastLen === 0}
          onClick={undo}
          className="hidden sm:inline-flex p-2 lg:p-1.5 rounded-md border border-transparent hover:border-[var(--theme-border)] disabled:opacity-35 cursor-pointer"
          title="Undo"
          aria-label="Undo"
        >
          <Undo2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          disabled={futureLen === 0}
          onClick={redo}
          className="hidden sm:inline-flex p-2 lg:p-1.5 rounded-md border border-transparent hover:border-[var(--theme-border)] disabled:opacity-35 cursor-pointer"
          title="Redo"
          aria-label="Redo"
        >
          <Redo2 className="w-4 h-4" />
        </button>

        {/* Desktop-only Inline Tools (lg+) */}
        <div className="hidden lg:flex items-center gap-1">
          <button
            type="button"
            onClick={loadDeadlockDemo}
            className="inline-flex items-center gap-1 rounded-md border px-2 py-1.5 text-xs font-semibold hover:bg-red-500/15 text-red-400 border-red-500/40 cursor-pointer"
            title="Load a cyclic loopback deadlock sample for the active profile"
          >
            <AlertOctagon className="w-3.5 h-3.5" />
            <span className="hidden 2xl:inline">Deadlock Demo</span>
          </button>

          <button
            type="button"
            onClick={() => tidyLayoutActiveScope()}
            className="p-1.5 rounded-md border border-transparent hover:border-[var(--theme-border)] cursor-pointer"
            title="Tidy Layout (nudges your buildings into aligned rows/columns & resolves overlaps while preserving your arrangement; tidies selection if 2+ selected)"
          >
            <LayoutGrid className="w-4 h-4" />
          </button>

          <div className="h-5 w-px bg-[var(--theme-border)] mx-0.5" />

          <button
            type="button"
            onClick={handleSave}
            className="p-1.5 rounded-md border border-transparent hover:border-[var(--theme-border)] cursor-pointer"
            title="Save Factory JSON"
          >
            <Download className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="p-1.5 rounded-md border border-transparent hover:border-[var(--theme-border)] cursor-pointer"
            title="Load Factory (.json or Satisfactory Modeler .sfmd)"
          >
            <Upload className="w-4 h-4" />
          </button>

          {/* Desktop Settings Popover (1.2 Game Rules + Canvas Settings) */}
          <div ref={settingsRef} className="relative">
            <button
              type="button"
              onClick={() => setSettingsOpen((o) => !o)}
              className="relative inline-flex items-center gap-1 rounded-md border px-2 py-1.5 text-xs font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
              style={{
                backgroundColor: settingsOpen
                  ? 'var(--theme-surface-alt)'
                  : hasCustomRules
                    ? 'rgba(245, 158, 11, 0.14)'
                    : 'transparent',
                borderColor: settingsOpen
                  ? 'var(--theme-primary)'
                  : hasCustomRules
                    ? 'rgba(245, 158, 11, 0.55)'
                    : 'var(--theme-border)',
                color: settingsOpen
                  ? 'var(--theme-primary)'
                  : hasCustomRules
                    ? '#f59e0b'
                    : 'var(--theme-text)',
              }}
              title={
                rulesBadge
                  ? `Active Rules & Constraints: ${rulesBadge} (click to edit)`
                  : 'Settings (1.2 Game Rules, Planner Constraints & Canvas)'
              }
              aria-label="Settings"
            >
              <Settings className="w-3.5 h-3.5" />
              <span className="hidden 2xl:inline">
                {rulesBadge ? rulesBadge : 'Settings'}
              </span>
              {hasCustomRules && (
                <span className="2xl:hidden w-2 h-2 rounded-full bg-amber-400 shrink-0" />
              )}
            </button>

            {settingsOpen && (
              <div
                className="absolute right-0 top-full mt-2 z-50 w-80 max-h-[82dvh] overflow-y-auto rounded-xl border shadow-2xl p-3 space-y-3 text-xs"
                style={{
                  backgroundColor: 'var(--theme-surface)',
                  borderColor: 'var(--theme-border)',
                  color: 'var(--theme-text)',
                }}
              >
                <div
                  className="flex items-center rounded-lg p-0.5 border"
                  style={{
                    backgroundColor: 'var(--theme-bg)',
                    borderColor: 'var(--theme-border)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setSettingsTab('rules')}
                    className={`flex-1 rounded-md py-1 text-[11px] font-bold transition cursor-pointer ${
                      settingsTab === 'rules'
                        ? 'text-white shadow-sm'
                        : 'text-[var(--theme-text-muted)] hover:opacity-80'
                    }`}
                    style={
                      settingsTab === 'rules'
                        ? { backgroundColor: 'var(--theme-primary)' }
                        : undefined
                    }
                  >
                    Game Rules
                  </button>
                  <button
                    type="button"
                    onClick={() => setSettingsTab('planner')}
                    className={`flex-1 rounded-md py-1 text-[11px] font-bold transition cursor-pointer ${
                      settingsTab === 'planner'
                        ? 'text-white shadow-sm'
                        : 'text-[var(--theme-text-muted)] hover:opacity-80'
                    }`}
                    style={
                      settingsTab === 'planner'
                        ? { backgroundColor: 'var(--theme-primary)' }
                        : undefined
                    }
                  >
                    Planner
                  </button>
                  <button
                    type="button"
                    onClick={() => setSettingsTab('canvas')}
                    className={`flex-1 rounded-md py-1 text-[11px] font-bold transition cursor-pointer ${
                      settingsTab === 'canvas'
                        ? 'text-white shadow-sm'
                        : 'text-[var(--theme-text-muted)] hover:opacity-80'
                    }`}
                    style={
                      settingsTab === 'canvas'
                        ? { backgroundColor: 'var(--theme-primary)' }
                        : undefined
                    }
                  >
                    Canvas
                  </button>
                </div>

                {settingsTab === 'rules' ? (
                  renderGameRulesControls()
                ) : settingsTab === 'planner' ? (
                  renderPlannerControls()
                ) : (
                  <>
                    {profile && (
                      <div className="xl:hidden space-y-2 pb-2 border-b border-[var(--theme-border)]">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
                          Max Belt &amp; Pipe Tiers
                        </div>
                        <label className="flex items-center justify-between gap-2">
                          <span className="text-[var(--theme-text-muted)]">Belt:</span>
                          <select
                            value={selectedBeltTierId}
                            onChange={(e) => setSelectedBeltTierId(e.target.value)}
                            className="flex-1 rounded-md border px-2 py-1 text-xs font-medium outline-none"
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
                            className="flex-1 rounded-md border px-2 py-1 text-xs font-medium outline-none"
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
                    )}
                    {renderCanvasSettingsControls()}
                  </>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={toggleColorMode}
            className="inline-flex items-center gap-1 rounded-md border px-2 py-1.5 text-xs font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
            style={{
              backgroundColor: 'var(--theme-surface-alt)',
              borderColor: 'var(--theme-border)',
            }}
            title={colorMode === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          >
            {colorMode === 'dark' ? (
              <>
                <Sun className="w-3.5 h-3.5 text-amber-400" />
                <span className="hidden 2xl:inline">Light</span>
              </>
            ) : (
              <>
                <Moon className="w-3.5 h-3.5 text-indigo-500" />
                <span className="hidden 2xl:inline">Dark</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={clearCanvas}
            className="p-1.5 rounded-md border border-transparent hover:border-red-500/40 hover:text-red-400 cursor-pointer"
            title="Clear Canvas"
          >
            <Trash2 className="w-4 h-4" />
          </button>

          {canInstall && (
            <button
              type="button"
              onClick={() => void promptInstall()}
              className="inline-flex items-center gap-1 rounded-md border px-2 py-1.5 text-xs font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
              style={{
                backgroundColor: 'var(--theme-surface-alt)',
                borderColor: 'var(--theme-border)',
                color: 'var(--theme-primary)',
              }}
              title="Install Satisfactory Forge as an offline app"
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span className="hidden 2xl:inline">Install App</span>
            </button>
          )}
        </div>

        {/* Tablet & Mobile Overflow Tools Menu (< lg) */}
        <div ref={mobileMenuRef} className="relative lg:hidden">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="relative p-2 rounded-md border transition cursor-pointer"
            style={{
              backgroundColor: mobileMenuOpen
                ? 'var(--theme-surface-alt)'
                : hasCustomRules
                  ? 'rgba(245, 158, 11, 0.14)'
                  : 'transparent',
              borderColor: mobileMenuOpen
                ? 'var(--theme-primary)'
                : hasCustomRules
                  ? 'rgba(245, 158, 11, 0.55)'
                  : 'var(--theme-border)',
              color: mobileMenuOpen
                ? 'var(--theme-primary)'
                : hasCustomRules
                  ? '#f59e0b'
                  : 'var(--theme-text)',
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

          {mobileMenuOpen && (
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
                    setMobileMenuOpen(false);
                  }}
                  className="sm:hidden inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 font-semibold disabled:opacity-35 cursor-pointer"
                  style={{
                    backgroundColor: 'var(--theme-surface-alt)',
                    borderColor: 'var(--theme-border)',
                  }}
                >
                  <Undo2 className="w-3.5 h-3.5" /> Undo
                </button>
                <button
                  type="button"
                  disabled={futureLen === 0}
                  onClick={() => {
                    redo();
                    setMobileMenuOpen(false);
                  }}
                  className="sm:hidden inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 font-semibold disabled:opacity-35 cursor-pointer"
                  style={{
                    backgroundColor: 'var(--theme-surface-alt)',
                    borderColor: 'var(--theme-border)',
                  }}
                >
                  <Redo2 className="w-3.5 h-3.5" /> Redo
                </button>

                <button
                  type="button"
                  onClick={() => {
                    tidyLayoutActiveScope();
                    setMobileMenuOpen(false);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 font-semibold cursor-pointer"
                  style={{
                    backgroundColor: 'var(--theme-surface-alt)',
                    borderColor: 'var(--theme-border)',
                  }}
                  title="Nudges buildings into clean rows/columns while keeping your arrangement"
                >
                  <LayoutGrid className="w-3.5 h-3.5" /> Tidy Layout
                </button>
                <button
                  type="button"
                  onClick={() => {
                    loadDeadlockDemo();
                    setMobileMenuOpen(false);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-500/40 text-red-400 px-2.5 py-2 font-semibold cursor-pointer"
                >
                  <AlertOctagon className="w-3.5 h-3.5" /> Deadlock Demo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleSave();
                    setMobileMenuOpen(false);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 font-semibold cursor-pointer"
                  style={{
                    backgroundColor: 'var(--theme-surface-alt)',
                    borderColor: 'var(--theme-border)',
                  }}
                >
                  <Download className="w-3.5 h-3.5" /> Save JSON
                </button>
                <button
                  type="button"
                  onClick={() => {
                    fileInputRef.current?.click();
                    setMobileMenuOpen(false);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 font-semibold cursor-pointer"
                  style={{
                    backgroundColor: 'var(--theme-surface-alt)',
                    borderColor: 'var(--theme-border)',
                  }}
                >
                  <Upload className="w-3.5 h-3.5" /> Load / .sfmd
                </button>
                <button
                  type="button"
                  onClick={toggleColorMode}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 font-semibold cursor-pointer"
                  style={{
                    backgroundColor: 'var(--theme-surface-alt)',
                    borderColor: 'var(--theme-border)',
                  }}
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
                    setMobileMenuOpen(false);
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
                      setMobileMenuOpen(false);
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
                {renderGameRulesControls()}
              </div>

              {/* Planner Constraints */}
              <div className="pb-2.5 border-b border-[var(--theme-border)]">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--theme-primary)] mb-2">
                  Planner Constraints
                </div>
                {renderPlannerControls()}
              </div>

              {/* Canvas Settings */}
              {renderCanvasSettingsControls()}
            </div>
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,.sfmd,application/json,text/plain"
          onChange={handleLoadFile}
          className="hidden"
        />

        <button
          type="button"
          onClick={toggleRightPane}
          className="relative p-2 lg:p-1.5 rounded-md border transition cursor-pointer shrink-0"
          style={{
            backgroundColor: rightPaneOpen ? 'var(--theme-surface-alt)' : 'transparent',
            borderColor: rightPaneOpen ? 'var(--theme-border)' : 'transparent',
            color: rightPaneOpen ? 'var(--theme-primary)' : 'var(--theme-text-muted)',
          }}
          title={rightPaneOpen ? 'Collapse Right Inspector Pane (])' : 'Expand Right Inspector Pane (])'}
          aria-label="Toggle Right Inspector Pane"
        >
          <PanelRight className="w-4 h-4" />
          {!rightPaneOpen && selectedNodeIdsCount > 0 && (
            <span
              className="absolute top-1 right-1 w-2 h-2 rounded-full"
              style={{ backgroundColor: 'var(--theme-primary)' }}
            />
          )}
        </button>
      </div>
    </header>
  );
}
