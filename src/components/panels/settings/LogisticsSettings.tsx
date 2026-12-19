import type {
  MergerNode,
  PriorityMergerNode,
  PrioritySplitterNode,
  RateSplitterNode,
  SplitterNode,
} from '../../../types/graph';
import { profileSupportsRateSplitter, type ModProfile } from '../../../types/profile';
import { useFactoryStore } from '../../../store/factoryStore';

export type LogisticsNode =
  | SplitterNode
  | PrioritySplitterNode
  | RateSplitterNode
  | MergerNode
  | PriorityMergerNode;

export interface LogisticsSettingsProps {
  node: LogisticsNode;
  profile: ModProfile;
}

export function LogisticsSettings({ node, profile }: LogisticsSettingsProps) {
  const updateNode = useFactoryStore((s) => s.updateNode);

  return (
    <div className="space-y-2 text-xs">
      <label className="block space-y-1">
        <span className="text-[11px] text-[var(--theme-text-muted)]">Label</span>
        <input
          type="text"
          value={node.label ?? ''}
          placeholder={node.kind.replace('_', ' ')}
          onChange={(e) => updateNode(node.id, { label: e.target.value || undefined })}
          className="w-full rounded border px-2 py-1 text-xs"
          style={{
            backgroundColor: 'var(--theme-bg)',
            borderColor: 'var(--theme-border)',
          }}
        />
      </label>

      {node.kind === 'rate_splitter' &&
        profileSupportsRateSplitter(profile) &&
        (() => {
          const rsNode = node as RateSplitterNode;
          const limits = rsNode.outputLimits ?? [null, null, null];
          const updateLimit = (idx: 0 | 1 | 2, raw: string) => {
            const next: [number | null, number | null, number | null] = [
              limits[0] ?? null,
              limits[1] ?? null,
              limits[2] ?? null,
            ];
            if (!raw.trim()) {
              next[idx] = null;
            } else {
              const num = Number(raw);
              if (Number.isFinite(num) && num >= 0) next[idx] = num;
            }
            updateNode(rsNode.id, { outputLimits: next });
          };
          return (
            <div
              className="rounded-lg border p-2 space-y-1.5"
              style={{
                backgroundColor: 'var(--theme-surface-alt)',
                borderColor: 'var(--theme-border)',
              }}
            >
              <div className="text-[10px] font-bold uppercase text-sky-600 dark:text-sky-400">
                Per-Output Rate Caps (/min, blank = Overflow)
              </div>
              {(['Left (Top)', 'Center (Mid)', 'Right (Bot)'] as const).map((lbl, i) => {
                const idx = i as 0 | 1 | 2;
                return (
                  <label
                    key={lbl}
                    className="flex items-center justify-between gap-2 text-[11px]"
                  >
                    <span className="text-[var(--theme-text-muted)]">{lbl}</span>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={limits[idx] !== null && limits[idx] !== undefined ? limits[idx] : ''}
                      onChange={(e) => updateLimit(idx, e.target.value)}
                      placeholder="∞ Overflow"
                      className="w-24 rounded border px-2 py-0.5 text-right font-mono text-xs"
                      style={{
                        backgroundColor: 'var(--theme-bg)',
                        borderColor: 'var(--theme-border)',
                      }}
                    />
                  </label>
                );
              })}
            </div>
          );
        })()}

      {node.kind === 'splitter' && (
        <div
          className={
            profileSupportsRateSplitter(profile) ? 'grid grid-cols-2 gap-1.5' : 'block'
          }
        >
          <button
            type="button"
            onClick={() =>
              updateNode(node.id, {
                kind: 'priority_splitter',
                label: 'Priority Splitter',
              })
            }
            className="w-full rounded-md border px-2 py-1.5 text-[11px] font-semibold hover:border-emerald-500 text-emerald-600 dark:text-emerald-400 cursor-pointer"
            style={{ borderColor: 'var(--theme-border)' }}
          >
            Priority Split
          </button>
          {profileSupportsRateSplitter(profile) && (
            <button
              type="button"
              onClick={() => {
                const rsMach = Object.values(profile.machines).find(
                  (m) => m.logisticsRole === 'rate_splitter'
                );
                if (!rsMach) return;
                updateNode(node.id, {
                  kind: 'rate_splitter',
                  machineId: rsMach.id,
                  label: rsMach.name,
                  outputLimits: [null, null, null],
                });
              }}
              className="w-full rounded-md border px-2 py-1.5 text-[11px] font-semibold hover:border-sky-500 text-sky-600 dark:text-sky-400 cursor-pointer"
              style={{ borderColor: 'var(--theme-border)' }}
            >
              Rate Splitter
            </button>
          )}
        </div>
      )}

      {(node.kind === 'priority_splitter' || node.kind === 'rate_splitter') && (
        <button
          type="button"
          onClick={() => updateNode(node.id, { kind: 'splitter', label: 'Splitter' })}
          className="w-full rounded-md border px-2.5 py-1.5 text-xs font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
          style={{ borderColor: 'var(--theme-border)' }}
        >
          Convert to Regular Splitter
        </button>
      )}

      {node.kind === 'merger' && (
        <button
          type="button"
          onClick={() =>
            updateNode(node.id, {
              kind: 'priority_merger',
              label: 'Priority Merger',
            })
          }
          className="w-full rounded-md border px-2.5 py-1.5 text-xs font-semibold hover:border-emerald-500 text-emerald-600 dark:text-emerald-400 cursor-pointer"
          style={{ borderColor: 'var(--theme-border)' }}
        >
          Upgrade to Priority Merger
        </button>
      )}

      {node.kind === 'priority_merger' && (
        <button
          type="button"
          onClick={() => updateNode(node.id, { kind: 'merger', label: 'Merger' })}
          className="w-full rounded-md border px-2.5 py-1.5 text-xs font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
          style={{ borderColor: 'var(--theme-border)' }}
        >
          Convert to Regular Merger
        </button>
      )}
    </div>
  );
}
