import { ChevronRight, Home, Layers } from 'lucide-react';
import { getBreadcrumbLabels, useFactoryStore } from '../../store/factoryStore';

interface SubGraphBreadcrumbsProps {
  selectedNodeIds: string[];
  onGroupSelection: () => void;
}

export function SubGraphBreadcrumbs({
  selectedNodeIds,
  onGroupSelection,
}: SubGraphBreadcrumbsProps) {
  const graph = useFactoryStore((s) => s.graph);
  const path = useFactoryStore((s) => s.activeSubGraphPath);
  const navigateToBreadcrumb = useFactoryStore((s) => s.navigateToBreadcrumb);

  const crumbs = getBreadcrumbLabels(graph, path);
  const showBar = path.length > 0 || selectedNodeIds.length >= 2;
  if (!showBar) return null;

  return (
    <div
      className="absolute top-3 left-3 z-20 flex items-center gap-2 rounded-lg border px-3 py-1.5 shadow-lg backdrop-blur"
      style={{
        backgroundColor: 'var(--theme-surface)',
        borderColor: 'var(--theme-border)',
        color: 'var(--theme-text)',
      }}
    >
      <div className="flex items-center gap-1 text-xs font-medium">
        {crumbs.map((c, idx) => {
          const isLast = idx === crumbs.length - 1;
          return (
            <div key={c.id ?? 'root'} className="flex items-center gap-1">
              {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-[var(--theme-text-muted)]" />}
              <button
                type="button"
                onClick={() => navigateToBreadcrumb(idx)}
                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors cursor-pointer ${
                  isLast
                    ? 'font-bold text-[var(--theme-primary)]'
                    : 'hover:bg-[var(--theme-surface-alt)] text-[var(--theme-text-muted)] hover:text-[var(--theme-text)]'
                }`}
              >
                {idx === 0 && <Home className="w-3.5 h-3.5" />}
                <span>{c.label}</span>
              </button>
            </div>
          );
        })}
      </div>

      {selectedNodeIds.length >= 2 && (
        <button
          type="button"
          onClick={onGroupSelection}
          className="ml-2 inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold text-white cursor-pointer"
          style={{ backgroundColor: 'var(--theme-primary)' }}
        >
          <Layers className="w-3.5 h-3.5" />
          Wrap {selectedNodeIds.length} in Outpost
        </button>
      )}
    </div>
  );
}
