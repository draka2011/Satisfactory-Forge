import type { SinkNode } from '../../../types/graph';
import { getProfileAwesomeSinkName, type ModProfile } from '../../../types/profile';
import { useFactoryStore } from '../../../store/factoryStore';

export interface SinkSettingsProps {
  node: SinkNode;
  profile: ModProfile;
}

export function SinkSettings({ node: skNode, profile }: SinkSettingsProps) {
  const updateNode = useFactoryStore((s) => s.updateNode);

  return (
    <div className="space-y-2 text-xs">
      <label className="block space-y-1">
        <span className="text-[11px] text-[var(--theme-text-muted)]">Label</span>
        <input
          type="text"
          value={skNode.label ?? ''}
          placeholder={
            skNode.sinkMode === 'awesome'
              ? getProfileAwesomeSinkName(profile)
              : 'Target / Storage'
          }
          onChange={(e) => updateNode(skNode.id, { label: e.target.value || undefined })}
          className="w-full rounded border px-2 py-1 text-xs"
          style={{
            backgroundColor: 'var(--theme-bg)',
            borderColor: 'var(--theme-border)',
          }}
        />
      </label>

      <label className="block space-y-1">
        <span className="text-[11px] text-[var(--theme-text-muted)]">Endpoint Mode</span>
        <select
          value={skNode.sinkMode ?? 'storage'}
          onChange={(e) =>
            updateNode(skNode.id, {
              sinkMode: e.target.value as 'storage' | 'awesome',
            })
          }
          className="w-full rounded border px-2 py-1 text-xs"
          style={{
            backgroundColor: 'var(--theme-bg)',
            borderColor: 'var(--theme-border)',
          }}
        >
          <option value="storage">Target Output / Fluid Drain (0 MW)</option>
          <option value="awesome">
            {getProfileAwesomeSinkName(profile)} (30 MW + Points)
          </option>
        </select>
      </label>

      <label className="flex items-center gap-2 cursor-pointer">
        <input
          type="checkbox"
          checked={Boolean(skNode.isOverflowSink)}
          onChange={(e) => updateNode(skNode.id, { isOverflowSink: e.target.checked })}
          className="accent-[var(--theme-primary)]"
        />
        <span>Overflow only (drains excess after consumers)</span>
      </label>
    </div>
  );
}
