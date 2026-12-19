import type { NoteNode } from '../../../types/graph';
import { useFactoryStore } from '../../../store/factoryStore';
import { COLOR_SWATCHES } from './colorSwatches';

export interface NoteSettingsProps {
  node: NoteNode;
}

export function NoteSettings({ node: nNode }: NoteSettingsProps) {
  const updateNode = useFactoryStore((s) => s.updateNode);

  return (
    <div className="space-y-2 text-xs">
      <label className="block space-y-1">
        <span className="text-[11px] text-[var(--theme-text-muted)]">Note Title</span>
        <input
          type="text"
          value={nNode.title ?? ''}
          onChange={(e) => updateNode(nNode.id, { title: e.target.value })}
          className="w-full rounded border px-2 py-1 text-xs"
          style={{
            backgroundColor: 'var(--theme-bg)',
            borderColor: 'var(--theme-border)',
          }}
        />
      </label>
      <label className="block space-y-1">
        <span className="text-[11px] text-[var(--theme-text-muted)]">Note Body</span>
        <textarea
          rows={4}
          value={nNode.text}
          onChange={(e) => updateNode(nNode.id, { text: e.target.value })}
          className="w-full rounded border px-2 py-1 text-xs resize-y"
          style={{
            backgroundColor: 'var(--theme-bg)',
            borderColor: 'var(--theme-border)',
          }}
        />
      </label>
      <div className="flex items-center gap-1.5">
        <span className="text-[11px] text-[var(--theme-text-muted)]">Color:</span>
        {COLOR_SWATCHES.filter((c) => c.id).map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => updateNode(nNode.id, { color: c.id })}
            className={`w-5 h-5 rounded-full border-2 cursor-pointer ${
              nNode.color === c.id
                ? 'border-[var(--theme-surface)] ring-2 ring-[var(--theme-text)] scale-110'
                : 'border-transparent'
            }`}
            style={{ backgroundColor: c.hex }}
            title={c.label}
          />
        ))}
      </div>
    </div>
  );
}
