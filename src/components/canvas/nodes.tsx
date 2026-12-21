import React from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Box,
  Cpu,
  Flame,
  GitFork,
  GitMerge,
  Layers,
  Lock,
  MoreHorizontal,
  ShieldAlert,
  Sparkles,
  StickyNote,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  formatMixedPurityCompact,
  formatMixedPurityVerbose,
  getNodePurityMultiplier,
  isMixedPurityCluster,
  type FactoryNode,
  type MachineNode,
  type MergerNode,
  type NoteNode,
  type PriorityMergerNode,
  type PrioritySplitterNode,
  type RateSplitterNode,
  type SinkNode,
  type SourceNode,
  type SplitterNode,
  type SubGraphNode,
} from '../../types/graph';
import {
  getProfileAwesomeSinkName,
  machineSupportsPurity,
  profileSupportsRateSplitter,
  type ModProfile,
} from '../../types/profile';
import type { SolvedNodeState } from '../../types/solver';
import { formatItemRateUnit, getDisplayAlias } from '../../utils/search';
import { resolveEffectiveMachine } from '../../utils/effectiveMachine';
import type { PlannerConstraints } from '../../types/plannerConstraints';
import { snapRational } from '../../solver/rational';

export interface FactoryFlowNodeData extends Record<string, unknown> {
  factoryNode: FactoryNode;
  profile: ModProfile;
  solved?: SolvedNodeState;
  constraints?: PlannerConstraints;
  onEnterSubGraph?: (id: string) => void;
  onOpenNodeSettings?: (nodeId: string, clientX: number, clientY: number) => void;
}

export type FactoryFlowNode = Node<FactoryFlowNodeData>;

function SelectedNodeSettingsButton({
  selected,
  nodeId,
  onOpen,
}: {
  selected?: boolean;
  nodeId: string;
  onOpen?: (nodeId: string, clientX: number, clientY: number) => void;
}) {
  if (!selected || !onOpen) return null;
  return (
    <button
      type="button"
      data-testid="node-settings-btn"
      aria-label="Node Settings"
      title="Node Settings (also Right-Click or Long-Press)"
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        const rect = e.currentTarget.getBoundingClientRect();
        onOpen(nodeId, rect.right, rect.top);
      }}
      className="nodrag nopan absolute -top-2.5 -right-2.5 z-20 inline-flex items-center justify-center w-6 h-6 rounded-full border shadow-md transition hover:scale-105 active:scale-95 cursor-pointer"
      style={{
        backgroundColor: 'var(--theme-surface)',
        borderColor: 'var(--theme-primary)',
        color: 'var(--theme-primary)',
      }}
    >
      <MoreHorizontal className="w-3.5 h-3.5" />
    </button>
  );
}

function statusRingClass(status?: SolvedNodeState['status']): string {
  switch (status) {
    case 'deadlocked':
      return 'ring-2 ring-red-500 border-red-500';
    case 'backed_up':
      return 'ring-2 ring-rose-500 border-rose-500';
    case 'starved':
      return 'ring-1 ring-amber-400 border-amber-400';
    case 'ok':
      return 'border-[var(--theme-border)]';
    default:
      return 'border-[var(--theme-border)] opacity-90';
  }
}

function StatusBadge({ status, utilPct }: { status?: SolvedNodeState['status']; utilPct?: number }) {
  if (status === 'deadlocked') {
    return (
      <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold bg-red-600 text-white">
        <ShieldAlert className="w-3 h-3" /> DEADLOCK
      </span>
    );
  }
  if (status === 'backed_up') {
    return (
      <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold bg-rose-600 text-white">
        <AlertTriangle className="w-3 h-3" /> BACKED UP
      </span>
    );
  }
  if (status === 'starved') {
    return (
      <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold bg-amber-500 text-slate-950">
        {utilPct !== undefined ? `${utilPct}%` : 'STARVED'}
      </span>
    );
  }
  if (status === 'ok') {
    return (
      <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold bg-emerald-600/90 text-white">
        {utilPct !== undefined ? `${utilPct}%` : 'OK'}
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold border text-[var(--theme-text-muted)]"
      style={{
        backgroundColor: 'var(--theme-surface)',
        borderColor: 'var(--theme-border)',
      }}
    >
      IDLE
    </span>
  );
}

export const MachineNodeView = React.memo(function MachineNodeView({
  data,
  selected,
}: NodeProps<FactoryFlowNode>) {
  const node = data.factoryNode as MachineNode;
  const { profile, solved } = data;
  const recipe = profile.recipes[node.recipeId];
  const machine = recipe ? profile.machines[recipe.machineId] : undefined;
  const utilPct = Math.round((solved?.utilization ?? 0) * 100);
  const alias = recipe ? getDisplayAlias(recipe.aliases) : null;
  const eff = resolveEffectiveMachine(node, profile, data.constraints);
  const sloopOut = eff?.sloopOutputMult ?? solved?.somersloopOutputMultiplier ?? 1;
  const effOc = eff?.clock ?? 1;
  const effSloops = eff?.somersloops ?? 0;
  const purityMult = eff?.purityMult ?? getNodePurityMultiplier(node, machine);
  const activePurity = node.purity ?? 'normal';
  const mixedCluster = isMixedPurityCluster(node, machine);

  const isPowerOrBoiler = machine?.category === 'power' || machine?.category === 'boiler';
  const displayMachineCount =
    node.autoScale && solved?.computedMachineCount !== undefined
      ? solved.computedMachineCount
      : eff?.machineCount ?? node.machineCount;

  return (
    <div
      className={`relative min-w-[235px] max-w-[270px] rounded-lg border shadow-lg transition-shadow ${statusRingClass(
        solved?.status
      )} ${selected ? 'ring-2 ring-[var(--theme-primary)] shadow-xl' : ''}`}
      style={{
        backgroundColor: 'var(--theme-surface)',
        color: 'var(--theme-text)',
      }}
    >
      <SelectedNodeSettingsButton
        selected={selected}
        nodeId={node.id}
        onOpen={data.onOpenNodeSettings}
      />
      {/* Header */}
      <div
        className="flex items-center gap-2 px-2.5 py-1.5 rounded-t-lg border-b"
        style={{
          backgroundColor: 'var(--theme-surface-alt)',
          borderColor: 'var(--theme-border)',
        }}
      >
        {machine?.icon ? (
          <img src={machine.icon} alt="" className="w-6 h-6 rounded object-contain shrink-0" />
        ) : (
          <Cpu className="w-4 h-4 shrink-0 text-[var(--theme-primary)]" />
        )}
        <div className="min-w-0 flex-1">
          <div className="text-xs font-bold truncate font-display leading-tight">
            {node.label || recipe?.name || 'Unknown Recipe'}
          </div>
          <div className="text-[10px] truncate text-[var(--theme-text-muted)]">
            {machine?.name ?? 'Machine'}
            {alias ? ` • [${alias}]` : ''}
          </div>
        </div>
        <StatusBadge status={solved?.status} utilPct={utilPct} />
      </div>

      {/* Metrics Bar */}
      <div className="flex items-center justify-between gap-2 px-2.5 py-1 text-[10px] border-b border-[var(--theme-border)]/60">
        <span className="font-semibold">
          {node.autoScale && solved?.computedMachineCount !== undefined ? (
            <>
              <span className="text-[var(--theme-accent)] font-bold">
                {snapRational(solved.computedMachineCount).formatted}× AUTO
              </span>{' '}
              @ {Math.round(effOc * 100)}%
            </>
          ) : (
            <>
              {snapRational(displayMachineCount).formatted}× @ {Math.round(effOc * 100)}%
            </>
          )}
        </span>
        <div className="flex items-center gap-1.5">
          {machineSupportsPurity(machine) && (
            <span
              className={`rounded px-1 py-0.5 text-[9px] font-bold uppercase ${
                mixedCluster
                  ? 'bg-violet-500/20 text-violet-600 dark:text-violet-300'
                  : activePurity === 'impure'
                    ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400'
                    : activePurity === 'pure'
                      ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400'
                      : 'bg-sky-500/15 text-sky-600 dark:text-sky-400'
              }`}
              title={
                mixedCluster
                  ? `Mixed Resource Nodes: ${formatMixedPurityVerbose(node.purityCounts)} (avg ${snapRational(purityMult).formatted}× across ${displayMachineCount} miners)`
                  : `Resource Node Purity: ${activePurity} (${purityMult}×)`
              }
            >
              {mixedCluster ? formatMixedPurityCompact(node.purityCounts) : activePurity}
            </span>
          )}
          {effSloops > 0 && (
            <span className="inline-flex items-center gap-0.5 text-fuchsia-600 dark:text-fuchsia-400 font-semibold">
              <Sparkles className="w-3 h-3" /> {effSloops} ({sloopOut.toFixed(1)}×)
            </span>
          )}
          {solved && solved.powerGeneratedMW > 0 ? (
            <span className="inline-flex items-center gap-0.5 text-emerald-500 font-semibold">
              {machine?.category === 'boiler' ? (
                <Flame className="w-3 h-3" />
              ) : (
                <Zap className="w-3 h-3" />
              )}
              +{solved.powerGeneratedMW.toFixed(1)} MW
            </span>
          ) : (
            <span className="inline-flex items-center gap-0.5 text-[var(--theme-text-muted)]">
              <Zap className="w-3 h-3 text-[var(--theme-primary)]" />
              {(solved?.powerConsumedMW.avg ?? 0).toFixed(1)} MW
            </span>
          )}
        </div>
      </div>

      {/* Inputs & Outputs with Typed Handles */}
      <div className="px-2.5 py-2 space-y-2 text-[11px]">
        {recipe && recipe.inputs.length > 0 && (
          <div className="space-y-1.5">
            {recipe.inputs.map((inp) => {
              const item = profile.items[inp.itemId];
              const reqRate = (inp.amount / recipe.durationSec) * 60 * displayMachineCount * effOc;
              const actual = solved?.inputRates[inp.itemId] ?? 0;
              return (
                <div key={`in-${inp.itemId}`} className="relative flex items-center gap-1.5 pl-1.5">
                  <Handle
                    type="target"
                    position={Position.Left}
                    id={`in-${inp.itemId}`}
                    style={{
                      left: -18,
                      background:
                        item?.form === 'solid'
                          ? 'var(--theme-primary)'
                          : 'var(--theme-accent)',
                    }}
                  />
                  {item?.icon && (
                    <img src={item.icon} alt="" className="w-4 h-4 rounded object-contain shrink-0" />
                  )}
                  <span className="truncate flex-1">{item?.name ?? inp.itemId}</span>
                  <span className="font-mono text-[10px] text-[var(--theme-text-muted)] shrink-0">
                    {snapRational(actual).formatted}/{snapRational(reqRate).formatted}
                    {formatItemRateUnit(item)}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {recipe && recipe.outputs.length > 0 && (
          <div className="space-y-1.5 pt-1.5 border-t border-[var(--theme-border)]/40">
            {recipe.outputs.map((out) => {
              const item = profile.items[out.itemId];
              const maxRate =
                (out.amount / recipe.durationSec) *
                60 *
                displayMachineCount *
                effOc *
                sloopOut *
                purityMult;
              const actual = solved?.outputRates[out.itemId] ?? 0;
              return (
                <div key={`out-${out.itemId}`} className="relative flex items-center gap-1.5 pr-1.5">
                  <span className="font-mono text-[10px] text-[var(--theme-primary)] font-semibold shrink-0">
                    {snapRational(actual).formatted}/{snapRational(maxRate).formatted}
                    {formatItemRateUnit(item)}
                  </span>
                  <span className="truncate flex-1 text-right">{item?.name ?? out.itemId}</span>
                  {item?.icon && (
                    <img src={item.icon} alt="" className="w-4 h-4 rounded object-contain shrink-0" />
                  )}
                  <Handle
                    type="source"
                    position={Position.Right}
                    id={`out-${out.itemId}`}
                    style={{
                      right: -18,
                      background:
                        item?.form === 'solid'
                          ? 'var(--theme-primary)'
                          : 'var(--theme-accent)',
                    }}
                  />
                </div>
              );
            })}
          </div>
        )}

        {isPowerOrBoiler && recipe && recipe.outputs.length === 0 && (
          <div className="text-[10px] text-emerald-500 font-medium text-center pt-0.5">
            Power Generation Output
          </div>
        )}
      </div>

      {/* Utilization bar */}
      <div className="h-1 w-full bg-black/10 dark:bg-black/25 rounded-b-lg overflow-hidden">
        <div
          className="h-full transition-all duration-200"
          style={{
            width: `${Math.min(100, Math.max(0, utilPct))}%`,
            backgroundColor:
              solved?.status === 'deadlocked' || solved?.status === 'backed_up'
                ? '#ef4444'
                : solved?.status === 'starved'
                  ? '#f59e0b'
                  : 'var(--theme-primary)',
          }}
        />
      </div>
    </div>
  );
});

export const SourceNodeView = React.memo(function SourceNodeView({
  data,
  selected,
}: NodeProps<FactoryFlowNode>) {
  const node = data.factoryNode as SourceNode;
  const item = data.profile.items[node.itemId];
  const outRate = data.solved?.outputRates[node.itemId] ?? 0;
  const isUnlimitedAuto = Boolean(node.autoSupply && !node.locked);

  return (
    <div
      className={`relative min-w-[175px] rounded-lg border shadow-md px-3 py-2 ${
        selected ? 'ring-2 ring-[var(--theme-primary)]' : 'border-[var(--theme-border)]'
      }`}
      style={{ backgroundColor: 'var(--theme-surface)', color: 'var(--theme-text)' }}
    >
      <SelectedNodeSettingsButton
        selected={selected}
        nodeId={node.id}
        onOpen={data.onOpenNodeSettings}
      />
      <div className="flex items-center gap-2">
        <ArrowUpFromLine className="w-4 h-4 text-emerald-500 shrink-0" />
        {item?.icon && <img src={item.icon} alt="" className="w-5 h-5 rounded object-contain shrink-0" />}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <span className="text-xs font-bold truncate">{node.label || item?.name || 'Source'}</span>
            {node.locked && (
              <span title="Locked to set supply limit">
                <Lock className="w-3 h-3 text-amber-500 shrink-0" />
              </span>
            )}
          </div>
          <div className="text-[10px] font-mono text-[var(--theme-text-muted)]">
            {isUnlimitedAuto ? (
              <>
                {snapRational(outRate).formatted}
                {formatItemRateUnit(item)}{' '}
                <span className="text-[var(--theme-accent)] font-bold">AUTO</span>
              </>
            ) : (
              <>
                {snapRational(outRate).formatted} / {snapRational(node.ratePerMin).formatted}
                {formatItemRateUnit(item)}
              </>
            )}
          </div>
        </div>
      </div>
      <Handle
        type="source"
        position={Position.Right}
        id="out-source"
        style={{ background: '#10b981' }}
      />
    </div>
  );
});

export const SinkNodeView = React.memo(function SinkNodeView({
  data,
  selected,
}: NodeProps<FactoryFlowNode>) {
  const node = data.factoryNode as SinkNode;
  const item = node.itemId ? data.profile.items[node.itemId] : undefined;
  const totalIn = Object.values(data.solved?.inputRates ?? {}).reduce((a, b) => a + b, 0);

  return (
    <div
      className={`relative min-w-[175px] rounded-lg border shadow-md px-3 py-2 ${
        selected ? 'ring-2 ring-[var(--theme-primary)]' : 'border-[var(--theme-border)]'
      }`}
      style={{ backgroundColor: 'var(--theme-surface)', color: 'var(--theme-text)' }}
    >
      <SelectedNodeSettingsButton
        selected={selected}
        nodeId={node.id}
        onOpen={data.onOpenNodeSettings}
      />
      <Handle
        type="target"
        position={Position.Left}
        id="in-sink"
        style={{
          background:
            node.sinkMode === 'awesome'
              ? 'var(--theme-primary)'
              : node.isOverflowSink
                ? '#f59e0b'
                : 'var(--theme-accent)',
        }}
      />
      <div className="flex items-center gap-2">
        {node.isOverflowSink ? (
          <Trash2 className="w-4 h-4 text-amber-500 shrink-0" />
        ) : node.sinkMode === 'awesome' ? (
          <Zap className="w-4 h-4 text-[var(--theme-primary)] shrink-0" />
        ) : (
          <ArrowDownToLine className="w-4 h-4 text-[var(--theme-accent)] shrink-0" />
        )}
        {item?.icon && <img src={item.icon} alt="" className="w-5 h-5 rounded object-contain shrink-0" />}
        <div className="min-w-0 flex-1">
          <div className="text-xs font-bold truncate">
            {node.label ||
              (node.sinkMode === 'awesome'
                ? getProfileAwesomeSinkName(data.profile)
                : node.isOverflowSink
                  ? 'Overflow Drain'
                  : 'Target / Storage')}
          </div>
          <div className="text-[10px] font-mono text-[var(--theme-text-muted)]">
            {snapRational(totalIn).formatted}
            {formatItemRateUnit(item)}
            {node.sinkMode === 'awesome' ? ' • 30 MW' : ''}
          </div>
        </div>
      </div>
    </div>
  );
});

export const LogisticsNodeView = React.memo(function LogisticsNodeView({
  data,
  selected,
}: NodeProps<FactoryFlowNode>) {
  const node = data.factoryNode as
    | SplitterNode
    | PrioritySplitterNode
    | RateSplitterNode
    | MergerNode
    | PriorityMergerNode;
  const totalFlow = Object.values(data.solved?.inputRates ?? {}).reduce((a, b) => a + b, 0);
  const isSplitter = node.kind === 'splitter';
  const isPrioritySplitter = node.kind === 'priority_splitter';
  const isRateSplitter =
    node.kind === 'rate_splitter' && profileSupportsRateSplitter(data.profile);
  const isPriorityMerger = node.kind === 'priority_merger';

  return (
    <div
      className={`relative min-w-[168px] min-h-[78px] flex flex-col justify-center rounded-lg border shadow-md px-3 py-2 ${statusRingClass(
        data.solved?.status
      )} ${selected ? 'ring-2 ring-[var(--theme-primary)]' : ''}`}
      style={{ backgroundColor: 'var(--theme-surface)', color: 'var(--theme-text)' }}
    >
      <SelectedNodeSettingsButton
        selected={selected}
        nodeId={node.id}
        onOpen={data.onOpenNodeSettings}
      />
      {isSplitter || isRateSplitter ? (
        <>
          <Handle type="target" position={Position.Left} id="in-0" style={{ background: 'var(--theme-primary)' }} />
          <Handle
            type="source"
            position={Position.Right}
            id="out-0"
            style={{ top: '19%', background: isRateSplitter ? '#38bdf8' : 'var(--theme-primary)' }}
          />
          <Handle
            type="source"
            position={Position.Right}
            id="out-1"
            style={{ top: '50%', background: isRateSplitter ? '#38bdf8' : 'var(--theme-primary)' }}
          />
          <Handle
            type="source"
            position={Position.Right}
            id="out-2"
            style={{ top: '81%', background: isRateSplitter ? '#f59e0b' : 'var(--theme-primary)' }}
          />
        </>
      ) : isPrioritySplitter ? (
        <>
          <Handle type="target" position={Position.Left} id="in-0" style={{ background: 'var(--theme-primary)' }} />
          <Handle
            type="source"
            position={Position.Right}
            id="out-priority"
            style={{ top: '28%', background: '#10b981' }}
          />
          <Handle
            type="source"
            position={Position.Right}
            id="out-overflow"
            style={{ top: '72%', background: '#f59e0b' }}
          />
        </>
      ) : isPriorityMerger ? (
        <>
          <Handle
            type="target"
            position={Position.Left}
            id="in-priority"
            style={{ top: '28%', background: '#10b981' }}
          />
          <Handle
            type="target"
            position={Position.Left}
            id="in-secondary"
            style={{ top: '72%', background: '#94a3b8' }}
          />
          <Handle type="source" position={Position.Right} id="out-0" style={{ background: 'var(--theme-primary)' }} />
        </>
      ) : (
        <>
          <Handle type="target" position={Position.Left} id="in-0" style={{ top: '19%', background: 'var(--theme-primary)' }} />
          <Handle type="target" position={Position.Left} id="in-1" style={{ top: '50%', background: 'var(--theme-primary)' }} />
          <Handle type="target" position={Position.Left} id="in-2" style={{ top: '81%', background: 'var(--theme-primary)' }} />
          <Handle type="source" position={Position.Right} id="out-0" style={{ background: 'var(--theme-primary)' }} />
        </>
      )}

      <div className="flex items-center gap-2">
        {isSplitter || isPrioritySplitter || isRateSplitter ? (
          <GitFork
            className={`w-4 h-4 shrink-0 ${
              isPrioritySplitter
                ? 'text-emerald-500'
                : isRateSplitter
                  ? 'text-sky-400'
                  : 'text-[var(--theme-primary)]'
            }`}
          />
        ) : (
          <GitMerge
            className={`w-4 h-4 shrink-0 ${
              isPriorityMerger ? 'text-emerald-500' : 'text-[var(--theme-accent)]'
            }`}
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="text-[11px] font-bold truncate">
            {node.label ||
              (isSplitter
                ? 'Splitter'
                : isRateSplitter
                  ? 'Rate Splitter'
                  : isPrioritySplitter
                    ? 'Priority Splitter'
                    : isPriorityMerger
                      ? 'Priority Merger'
                      : 'Merger')}
          </div>
          <div className="text-[10px] font-mono text-[var(--theme-text-muted)]">
            {snapRational(totalFlow).formatted}/min
          </div>
        </div>
      </div>

      {isRateSplitter && (
        <div className="mt-1 flex items-center justify-between gap-1 text-[9px] font-mono">
          {(['L', 'C', 'R'] as const).map((lbl, idx) => {
            const lim = (node as RateSplitterNode).outputLimits?.[idx];
            return (
              <span
                key={lbl}
                className="rounded px-1 text-[var(--theme-text-muted)]"
                style={{ backgroundColor: 'var(--theme-surface-alt)' }}
              >
                {lbl}:{lim !== null && lim !== undefined ? lim : '∞'}
              </span>
            );
          })}
        </div>
      )}

      {isPriorityMerger && (
        <div className="mt-1 flex justify-between text-[9px] font-semibold">
          <span className="text-emerald-500">PRI ↑</span>
          <span className="text-[var(--theme-text-muted)]">SEC ↓</span>
        </div>
      )}
      {isPrioritySplitter && (
        <div className="mt-1 flex justify-between text-[9px] font-semibold">
          <span className="text-emerald-500">PRI ↑</span>
          <span className="text-amber-500">OVF ↓</span>
        </div>
      )}
    </div>
  );
});

const OUTPOST_COLOR_MAP: Record<string, string> = {
  emerald: '#10b981',
  sky: '#0ea5e9',
  amber: '#f59e0b',
  violet: '#8b5cf6',
  rose: '#f43f5e',
};

export const SubGraphNodeView = React.memo(function SubGraphNodeView({
  data,
  selected,
}: NodeProps<FactoryFlowNode>) {
  const node = data.factoryNode as SubGraphNode;
  const { profile, solved, onEnterSubGraph } = data;
  const accentColor = (node.color && OUTPOST_COLOR_MAP[node.color]) || 'var(--theme-primary)';

  return (
    <div
      onDoubleClick={() => onEnterSubGraph?.(node.id)}
      className={`relative min-w-[250px] rounded-xl border-2 border-dashed shadow-lg cursor-pointer ${statusRingClass(
        solved?.status
      )} ${selected ? 'ring-2 ring-[var(--theme-primary)]' : ''}`}
      style={{
        backgroundColor: 'var(--theme-surface-alt)',
        color: 'var(--theme-text)',
        borderColor: node.color && OUTPOST_COLOR_MAP[node.color] ? accentColor : undefined,
      }}
    >
      <SelectedNodeSettingsButton
        selected={selected}
        nodeId={node.id}
        onOpen={data.onOpenNodeSettings}
      />
      {/* Header */}
      <div
        className="flex items-center gap-2 px-3 py-2 rounded-t-xl border-b"
        style={{
          backgroundColor: 'var(--theme-surface)',
          borderColor: 'var(--theme-border)',
          borderTop: `3px solid ${accentColor}`,
        }}
      >
        <Layers className="w-4 h-4 shrink-0" style={{ color: accentColor }} />
        <div className="min-w-0 flex-1">
          <div className="text-xs font-bold font-display truncate">{node.label}</div>
          <div className="text-[10px] text-[var(--theme-text-muted)]">
            Outpost • {node.nodes.length} nodes (double-click to enter)
          </div>
        </div>
        <StatusBadge status={solved?.status} />
      </div>

      {/* Aggregate Power */}
      <div className="flex items-center justify-between px-3 py-1.5 text-[10px] border-b border-[var(--theme-border)]/50">
        <span className="inline-flex items-center gap-1">
          <Zap className="w-3 h-3 text-[var(--theme-primary)]" />
          {(solved?.nestedPowerConsumedMW?.avg ?? 0).toFixed(1)} MW
        </span>
        {(solved?.nestedPowerGeneratedMW ?? 0) > 0 && (
          <span className="text-emerald-500 font-semibold">
            +{(solved?.nestedPowerGeneratedMW ?? 0).toFixed(1)} MW Gen
          </span>
        )}
      </div>

      {/* Exposed Boundary Ports */}
      <div className="px-3 py-2 space-y-1.5 text-[11px]">
        {node.inputPorts.length === 0 && node.outputPorts.length === 0 && (
          <div className="flex items-center justify-center gap-1 text-[10px] text-[var(--theme-text-muted)] py-1">
            <Box className="w-3.5 h-3.5" /> Self-contained Sub-Graph
          </div>
        )}

        {node.inputPorts.map((port) => {
          const item = profile.items[port.itemId];
          const rate = solved?.inputRates[port.itemId] ?? 0;
          return (
            <div key={port.id} className="relative flex items-center gap-1.5">
              <Handle
                type="target"
                position={Position.Left}
                id={port.id}
                style={{ left: -18, background: 'var(--theme-accent)' }}
              />
              <span className="truncate flex-1">{port.label}</span>
              <span className="font-mono text-[10px] text-[var(--theme-text-muted)]">
                {snapRational(rate).formatted}
                {formatItemRateUnit(item)}
              </span>
            </div>
          );
        })}

        {node.outputPorts.map((port) => {
          const item = profile.items[port.itemId];
          const rate = solved?.outputRates[port.itemId] ?? 0;
          return (
            <div key={port.id} className="relative flex items-center gap-1.5">
              <span className="font-mono text-[10px] text-[var(--theme-primary)] font-semibold">
                {snapRational(rate).formatted}
                {formatItemRateUnit(item)}
              </span>
              <span className="truncate flex-1 text-right">{port.label}</span>
              <Handle
                type="source"
                position={Position.Right}
                id={port.id}
                style={{ right: -18, background: 'var(--theme-primary)' }}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
});

export const NoteNodeView = React.memo(function NoteNodeView({
  data,
  selected,
}: NodeProps<FactoryFlowNode>) {
  const node = data.factoryNode as NoteNode;
  const accentColor = (node.color && OUTPOST_COLOR_MAP[node.color]) || '#f59e0b';

  return (
    <div
      className={`relative min-w-[180px] max-w-[280px] rounded-lg border shadow-md p-2.5 ${
        selected ? 'ring-2 ring-[var(--theme-primary)]' : ''
      }`}
      style={{
        backgroundColor: 'var(--theme-surface)',
        borderColor: accentColor,
        borderLeftWidth: 4,
        color: 'var(--theme-text)',
      }}
    >
      <SelectedNodeSettingsButton
        selected={selected}
        nodeId={node.id}
        onOpen={data.onOpenNodeSettings}
      />
      <div className="flex items-center gap-1.5 mb-1">
        <StickyNote className="w-3.5 h-3.5 shrink-0" style={{ color: accentColor }} />
        <span className="text-xs font-bold truncate">{node.title || 'Factory Note'}</span>
      </div>
      <div className="text-[11px] whitespace-pre-wrap leading-snug text-[var(--theme-text-muted)]">
        {node.text || 'Click to edit note…'}
      </div>
    </div>
  );
});

export const factoryNodeTypes = {
  machine: MachineNodeView,
  source: SourceNodeView,
  sink: SinkNodeView,
  splitter: LogisticsNodeView,
  priority_splitter: LogisticsNodeView,
  rate_splitter: LogisticsNodeView,
  merger: LogisticsNodeView,
  priority_merger: LogisticsNodeView,
  subgraph: SubGraphNodeView,
  note: NoteNodeView,
};
