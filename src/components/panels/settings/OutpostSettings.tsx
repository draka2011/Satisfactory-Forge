import { Layers, X } from 'lucide-react';
import type { SubGraphNode } from '../../../types/graph';
import { useFactoryStore } from '../../../store/factoryStore';
import { COLOR_SWATCHES } from './colorSwatches';

export interface OutpostSettingsProps {
  node: SubGraphNode;
  onClose?: () => void;
}

export function OutpostSettings({ node: sgNode, onClose }: OutpostSettingsProps) {
  const updateNode = useFactoryStore((s) => s.updateNode);
  const enterSubGraph = useFactoryStore((s) => s.enterSubGraph);
  const removeSubGraphPort = useFactoryStore((s) => s.removeSubGraphPort);

  return (
    <div className="space-y-2 text-xs">
      <label className="block space-y-1">
        <span className="text-[11px] text-[var(--theme-text-muted)]">Outpost Name</span>
        <input
          type="text"
          value={sgNode.label}
          onChange={(e) => updateNode(sgNode.id, { label: e.target.value })}
          className="w-full rounded border px-2 py-1 text-xs"
          style={{
            backgroundColor: 'var(--theme-bg)',
            borderColor: 'var(--theme-border)',
          }}
        />
      </label>

      <div className="flex items-center gap-1.5">
        <span className="text-[11px] text-[var(--theme-text-muted)]">Color:</span>
        {COLOR_SWATCHES.map((c) => (
          <button
            key={c.id || 'default'}
            type="button"
            onClick={() => updateNode(sgNode.id, { color: c.id || undefined })}
            className={`w-5 h-5 rounded-full border-2 cursor-pointer ${
              (sgNode.color ?? '') === c.id
                ? 'border-[var(--theme-surface)] ring-2 ring-[var(--theme-text)] scale-110'
                : 'border-transparent'
            }`}
            style={{ backgroundColor: c.hex }}
            title={c.label}
          />
        ))}
      </div>

      {(sgNode.inputPorts.length > 0 || sgNode.outputPorts.length > 0) && (
        <div className="space-y-1 pt-1">
          <div className="text-[10px] font-bold uppercase text-[var(--theme-text-muted)]">
            Boundary Ports
          </div>
          {sgNode.inputPorts.map((p) => (
            <div
              key={p.id}
              className="flex items-center justify-between text-[11px] rounded border px-2 py-0.5 border-[var(--theme-border)]"
            >
              <span className="truncate">IN: {p.label}</span>
              <button
                type="button"
                onClick={() => removeSubGraphPort(sgNode.id, p.id)}
                className="p-0.5 text-red-400 hover:bg-red-500/20 rounded cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
          {sgNode.outputPorts.map((p) => (
            <div
              key={p.id}
              className="flex items-center justify-between text-[11px] rounded border px-2 py-0.5 border-[var(--theme-border)]"
            >
              <span className="truncate">OUT: {p.label}</span>
              <button
                type="button"
                onClick={() => removeSubGraphPort(sgNode.id, p.id)}
                className="p-0.5 text-red-400 hover:bg-red-500/20 rounded cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      <button
        type="button"
        onClick={() => {
          enterSubGraph(sgNode.id);
          onClose?.();
        }}
        className="w-full inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-bold text-white cursor-pointer"
        style={{ backgroundColor: 'var(--theme-primary)' }}
      >
        <Layers className="w-3.5 h-3.5" /> Open Outpost Sub-Graph
      </button>
    </div>
  );
}
