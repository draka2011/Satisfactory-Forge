import { CornerDownRight, Grid3x3, Route, Spline } from 'lucide-react';
import { useFactoryStore, type ConnectionStyle } from '../../store/factoryStore';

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

export interface CanvasSettingsTabProps {
  onCloseSettings: () => void;
}

export function CanvasSettingsTab({ onCloseSettings }: CanvasSettingsTabProps) {
  const canvasSettings = useFactoryStore((s) => s.canvasSettings);
  const updateCanvasSettings = useFactoryStore((s) => s.updateCanvasSettings);
  const tidyLayoutActiveScope = useFactoryStore((s) => s.tidyLayoutActiveScope);
  const autoLayoutActiveScope = useFactoryStore((s) => s.autoLayoutActiveScope);

  return (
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
              onCloseSettings();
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
              onCloseSettings();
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
}
