import { useMemo } from 'react';
import { Copy, Layers, Sliders, Trash2, X } from 'lucide-react';
import type {
  MachineNode,
  NoteNode,
  SinkNode,
  SourceNode,
  SubGraphNode,
} from '../../types/graph';
import {
  findNodeScopePath,
  getScopeAtPath,
  useFactoryStore,
} from '../../store/factoryStore';
import { MachineSettings } from './settings/MachineSettings';
import { LogisticsSettings, type LogisticsNode } from './settings/LogisticsSettings';
import { SourceSettings } from './settings/SourceSettings';
import { SinkSettings } from './settings/SinkSettings';
import { NoteSettings } from './settings/NoteSettings';
import { OutpostSettings } from './settings/OutpostSettings';
import { ExposePortsSection } from './settings/ExposePortsSection';

export interface BuildingSettingsContentProps {
  nodeId: string;
  /** Optional close handler (shown as an × button when rendered inside a floating popover). */
  onClose?: () => void;
  /** Render slightly tighter chrome without bottom border when inside a floating popover. */
  inPopover?: boolean;
}

export function BuildingSettingsContent({
  nodeId,
  onClose,
  inPopover = false,
}: BuildingSettingsContentProps) {
  const profile = useFactoryStore((s) => s.profile);
  const graph = useFactoryStore((s) => s.graph);
  const activePath = useFactoryStore((s) => s.activeSubGraphPath);

  const deleteNode = useFactoryStore((s) => s.deleteNode);
  const duplicateSelection = useFactoryStore((s) => s.duplicateSelection);
  const selectNode = useFactoryStore((s) => s.selectNode);
  const setActiveSubGraphPath = useFactoryStore((s) => s.setActiveSubGraphPath);

  const scope = useMemo(() => getScopeAtPath(graph, activePath), [graph, activePath]);
  const nodeLookup = useMemo(() => {
    const direct = scope.nodes.find((n) => n.id === nodeId);
    if (direct) {
      return {
        node: direct,
        path: activePath,
        outpostLabels: [] as string[],
        isOutsideActiveScope: false,
      };
    }
    const nested = findNodeScopePath(graph, nodeId);
    if (!nested) return null;
    return {
      node: nested.node,
      path: nested.path,
      outpostLabels: nested.outpostLabels,
      isOutsideActiveScope: true,
    };
  }, [scope.nodes, nodeId, activePath, graph]);

  const node = nodeLookup?.node ?? null;
  const nodeScope = useMemo(
    () =>
      nodeLookup && nodeLookup.isOutsideActiveScope
        ? getScopeAtPath(graph, nodeLookup.path)
        : scope,
    [graph, scope, nodeLookup]
  );

  if (!profile || !node) return null;

  const handleDuplicate = () => {
    selectNode(node.id);
    duplicateSelection();
  };

  const handleDelete = () => {
    deleteNode(node.id);
    onClose?.();
  };

  return (
    <section
      className={`p-3 space-y-2.5 ${inPopover ? '' : 'border-b border-[var(--theme-border)]'}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--theme-primary)]">
          <Sliders className="w-3.5 h-3.5" />
          <span>Building Settings</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleDuplicate}
            className="p-1 rounded hover:bg-[var(--theme-surface-alt)] text-[var(--theme-text-muted)] hover:text-[var(--theme-text)] cursor-pointer"
            title="Duplicate Building (Ctrl+D)"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleDelete}
            className="p-1 rounded hover:bg-red-500/20 text-red-400 cursor-pointer"
            title="Delete Building"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded hover:bg-[var(--theme-surface-alt)] text-[var(--theme-text-muted)] hover:text-[var(--theme-text)] cursor-pointer"
              title="Close (Esc)"
              aria-label="Close Building Settings"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {nodeLookup?.isOutsideActiveScope && (
        <div
          className="flex items-center justify-between gap-2 rounded border px-2 py-1 text-[10px]"
          style={{
            backgroundColor: 'var(--theme-surface-alt)',
            borderColor: 'var(--theme-border)',
          }}
        >
          <span className="inline-flex items-center gap-1 min-w-0 truncate text-[var(--theme-text-muted)]">
            <Layers className="w-3 h-3 shrink-0 text-[var(--theme-accent)]" />
            <span className="truncate">
              Outpost:{' '}
              <strong className="text-[var(--theme-text)]">
                {nodeLookup.outpostLabels.join(' › ')}
              </strong>
            </span>
          </span>
          <button
            type="button"
            onClick={() => {
              setActiveSubGraphPath(nodeLookup.path, true);
              onClose?.();
            }}
            className="shrink-0 font-bold text-[var(--theme-accent)] hover:underline cursor-pointer"
            title="Jump to containing Outpost scope"
          >
            Open
          </button>
        </div>
      )}

      {node.kind === 'machine' && (
        <MachineSettings node={node as MachineNode} profile={profile} nodeScope={nodeScope} />
      )}

      {(node.kind === 'splitter' ||
        node.kind === 'priority_splitter' ||
        node.kind === 'rate_splitter' ||
        node.kind === 'merger' ||
        node.kind === 'priority_merger') && (
        <LogisticsSettings node={node as LogisticsNode} profile={profile} />
      )}

      {node.kind === 'source' && (
        <SourceSettings node={node as SourceNode} profile={profile} nodeScope={nodeScope} />
      )}

      {node.kind === 'sink' && <SinkSettings node={node as SinkNode} profile={profile} />}

      {node.kind === 'note' && <NoteSettings node={node as NoteNode} />}

      {node.kind === 'subgraph' && (
        <OutpostSettings node={node as SubGraphNode} onClose={onClose} />
      )}

      {(nodeLookup?.path.length ?? 0) > 0 && node.kind === 'machine' && (
        <ExposePortsSection
          node={node as MachineNode}
          profile={profile}
          nodeScopePath={nodeLookup?.path ?? activePath}
        />
      )}
    </section>
  );
}
