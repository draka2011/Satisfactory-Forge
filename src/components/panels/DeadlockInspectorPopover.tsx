import { useEffect, useState } from 'react';
import { AlertTriangle, Gauge, ShieldAlert, Trash2, Wrench, X } from 'lucide-react';
import { getScopeAtPath, useFactoryStore } from '../../store/factoryStore';
import { formatItemRateUnit } from '../../utils/search';

export function DeadlockInspectorPopover() {
  const profile = useFactoryStore((s) => s.profile);
  const graph = useFactoryStore((s) => s.graph);
  const activePath = useFactoryStore((s) => s.activeSubGraphPath);
  const selectedEdgeId = useFactoryStore((s) => s.selectedEdgeId);
  const solverResult = useFactoryStore((s) => s.solverResult);
  const selectEdge = useFactoryStore((s) => s.selectEdge);
  const updateEdge = useFactoryStore((s) => s.updateEdge);
  const deleteEdge = useFactoryStore((s) => s.deleteEdge);
  const applyDiagnosticFix = useFactoryStore((s) => s.applyDiagnosticFix);

  const scope = getScopeAtPath(graph, activePath);
  const rawEdge = selectedEdgeId ? scope.edges.find((e) => e.id === selectedEdgeId) : undefined;
  const [capDraft, setCapDraft] = useState('');

  useEffect(() => {
    setCapDraft(rawEdge?.rateLimitPerMin !== undefined ? String(rawEdge.rateLimitPerMin) : '');
  }, [rawEdge?.id, rawEdge?.rateLimitPerMin]);

  if (!profile || !selectedEdgeId || !solverResult) return null;

  const solvedEdge = solverResult.edges[selectedEdgeId];
  if (!solvedEdge) return null;

  const item = profile.items[solvedEdge.itemId];
  const diagnostics = solvedEdge.diagnostics;

  const applyCap = () => {
    if (!capDraft.trim()) {
      updateEdge(selectedEdgeId, { rateLimitPerMin: undefined });
      return;
    }
    const val = Number(capDraft);
    if (Number.isFinite(val) && val >= 0) {
      updateEdge(selectedEdgeId, { rateLimitPerMin: val });
    }
  };

  return (
    <div
      className="absolute top-3 right-3 z-30 w-88 rounded-xl border shadow-2xl overflow-hidden"
      style={{
        backgroundColor: 'var(--theme-surface)',
        borderColor:
          diagnostics.some((d) => d.severity === 'error')
            ? '#ef4444'
            : diagnostics.length > 0
              ? '#f59e0b'
              : 'var(--theme-border)',
        color: 'var(--theme-text)',
      }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between gap-2 px-3 py-2 border-b"
        style={{
          backgroundColor: 'var(--theme-surface-alt)',
          borderColor: 'var(--theme-border)',
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          {item?.icon && <img src={item.icon} alt="" className="w-5 h-5 rounded object-contain shrink-0" />}
          <div className="min-w-0">
            <div className="text-xs font-bold truncate">
              {diagnostics.length > 0 ? 'Why Is It Zero / Bottlenecked?' : 'Flow Connection'}
            </div>
            <div className="text-[10px] font-mono text-[var(--theme-text-muted)]">
              {item?.name ?? solvedEdge.itemId}: {solvedEdge.flowRational.formatted}
              {formatItemRateUnit(item)} (Tier Cap {solvedEdge.capacityPerMin})
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => deleteEdge(selectedEdgeId)}
            className="p-1 rounded hover:bg-red-500/20 text-red-400 cursor-pointer"
            title="Delete Edge"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => selectEdge(null)}
            className="p-1 rounded hover:bg-[var(--theme-surface)] cursor-pointer"
            title="Close Inspector"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="p-3 space-y-2.5 text-xs">
        {/* Valve / Throughput Limiter */}
        <div
          className="rounded-lg border p-2 space-y-1.5"
          style={{
            backgroundColor: 'var(--theme-surface-alt)',
            borderColor: 'var(--theme-border)',
          }}
        >
          <div className="flex items-center justify-between text-[11px] font-semibold">
            <span className="inline-flex items-center gap-1 text-[var(--theme-accent)]">
              <Gauge className="w-3.5 h-3.5" />
              Valve / Rate Limit
            </span>
            {rawEdge?.rateLimitPerMin !== undefined && (
              <button
                type="button"
                onClick={() => {
                  setCapDraft('');
                  updateEdge(selectedEdgeId, { rateLimitPerMin: undefined });
                }}
                className="text-[10px] underline text-[var(--theme-text-muted)] cursor-pointer"
              >
                Clear cap
              </button>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="number"
              min={0}
              step="any"
              value={capDraft}
              onChange={(e) => setCapDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') applyCap();
              }}
              placeholder="Unlimited"
              className="flex-1 min-w-0 rounded border px-2 py-1 text-xs font-mono"
              style={{
                backgroundColor: 'var(--theme-bg)',
                borderColor: 'var(--theme-border)',
              }}
            />
            <span className="text-[10px] text-[var(--theme-text-muted)]">
              {formatItemRateUnit(item)}
            </span>
            <button
              type="button"
              onClick={applyCap}
              className="rounded px-2.5 py-1 text-[10px] font-bold text-white cursor-pointer"
              style={{ backgroundColor: 'var(--theme-primary)' }}
            >
              Set
            </button>
          </div>
        </div>

        {diagnostics.length === 0 ? (
          <div className="text-[var(--theme-text-muted)]">
            Healthy steady-state flow at{' '}
            <span className="font-mono font-bold text-[var(--theme-text)]">
              {solvedEdge.flowRational.formatted}
              {formatItemRateUnit(item)}
            </span>{' '}
            ({solvedEdge.requiredLines}× logistics line).
          </div>
        ) : (
          diagnostics.map((diag, idx) => (
            <div
              key={`${diag.code}_${idx}`}
              className={`rounded-lg border p-2.5 space-y-2 ${
                diag.severity === 'error'
                  ? 'bg-red-500/10 border-red-500/40'
                  : 'bg-amber-500/10 border-amber-500/40'
              }`}
            >
              <div className="flex items-center gap-1.5 font-bold">
                {diag.severity === 'error' ? (
                  <ShieldAlert className="w-4 h-4 text-red-500 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                )}
                <span>{diag.message}</span>
              </div>
              <p className="text-[11px] leading-relaxed text-[var(--theme-text-muted)]">
                {diag.explanation}
              </p>

              {diag.suggestedFix && (
                <button
                  type="button"
                  onClick={() =>
                    applyDiagnosticFix(
                      diag.suggestedFix!.action,
                      diag.suggestedFix!.targetEdgeId,
                      diag.suggestedFix!.itemId,
                      diag.suggestedFix!.targetNodeId
                    )
                  }
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold text-white shadow hover:brightness-110 transition cursor-pointer"
                  style={{ backgroundColor: 'var(--theme-primary)' }}
                >
                  <Wrench className="w-3.5 h-3.5" />
                  <span>1-Click Fix: {diag.suggestedFix.label}</span>
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
