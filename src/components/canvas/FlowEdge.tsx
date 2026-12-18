import React from 'react';
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  getSmoothStepPath,
  type Edge,
  type EdgeProps,
} from '@xyflow/react';
import { AlertTriangle, ShieldAlert } from 'lucide-react';
import type { ProfileItem } from '../../types/profile';
import type { SolvedEdgeState } from '../../types/solver';
import type { ConnectionStyle } from '../../store/factoryStore';
import { computeObstacleAvoidingPath, type ObstacleRect } from '../../utils/edgeRouting';
import { formatItemRateUnit } from '../../utils/search';

export interface FlowEdgeData extends Record<string, unknown> {
  item?: ProfileItem;
  solved?: SolvedEdgeState;
  priority?: 'primary' | 'secondary';
  rateLimitPerMin?: number;
  connectionStyle?: ConnectionStyle;
  obstacles?: ObstacleRect[];
  onInspectEdge?: (edgeId: string) => void;
}

export type FlowEdgeType = Edge<FlowEdgeData>;

export const FlowEdge = React.memo(function FlowEdge({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
}: EdgeProps<FlowEdgeType>) {
  const style = data?.connectionStyle ?? 'curved';

  let edgePath: string;
  let labelX: number;
  let labelY: number;

  if (style === 'avoidance' && data?.obstacles) {
    [edgePath, labelX, labelY] = computeObstacleAvoidingPath({
      sourceX,
      sourceY,
      targetX,
      targetY,
      sourceId: source,
      targetId: target,
      obstacles: data.obstacles,
    });
  } else if (style === 'angled') {
    [edgePath, labelX, labelY] = getSmoothStepPath({
      sourceX,
      sourceY,
      sourcePosition,
      targetX,
      targetY,
      targetPosition,
      borderRadius: 10,
      offset: 24,
    });
  } else {
    [edgePath, labelX, labelY] = getBezierPath({
      sourceX,
      sourceY,
      sourcePosition,
      targetX,
      targetY,
      targetPosition,
    });
  }

  const solved = data?.solved;
  const item = data?.item;
  const diagnostics = solved?.diagnostics ?? [];
  const hasError = diagnostics.some((d) => d.severity === 'error');
  const hasWarning = diagnostics.some((d) => d.severity === 'warning');
  const exceedsLogistics = solved?.exceedsLogistics ?? false;

  let strokeColor = item && item.form !== 'solid' ? 'var(--theme-accent)' : 'var(--theme-primary)';
  if (hasError) strokeColor = '#ef4444';
  else if (hasWarning) strokeColor = '#f59e0b';
  else if (data?.priority === 'primary') strokeColor = '#10b981';

  const strokeWidth = selected ? 3.5 : hasError ? 3 : 2.2;
  const rateText = solved
    ? `${solved.flowRational.formatted}${formatItemRateUnit(item)}`
    : '—';

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        className={hasError ? 'edge-deadlock-pulse' : undefined}
        style={{
          stroke: strokeColor,
          strokeWidth,
          strokeDasharray: hasError ? '6 4' : undefined,
        }}
      />
      <EdgeLabelRenderer>
        <div
          style={{
            position: 'absolute',
            transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
            pointerEvents: 'all',
          }}
          className="nodrag nopan"
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              data?.onInspectEdge?.(id);
            }}
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-mono font-semibold border shadow transition-transform hover:scale-105 cursor-pointer ${
              hasError
                ? 'bg-red-600 text-white border-red-300'
                : hasWarning
                  ? 'bg-amber-500 text-slate-950 border-amber-300'
                  : selected
                    ? 'ring-2 ring-[var(--theme-primary)]'
                    : ''
            }`}
            style={
              !hasError && !hasWarning
                ? {
                    backgroundColor: 'var(--theme-surface)',
                    color: 'var(--theme-text)',
                    borderColor: 'var(--theme-border)',
                  }
                : undefined
            }
            title={
              diagnostics.length > 0
                ? diagnostics.map((d) => d.message).join(' | ')
                : `${item?.name ?? 'Item'}: ${rateText}`
            }
          >
            {hasError && <ShieldAlert className="w-3 h-3 shrink-0" />}
            {!hasError && hasWarning && <AlertTriangle className="w-3 h-3 shrink-0" />}
            {item?.icon && (
              <img src={item.icon} alt="" className="w-3.5 h-3.5 rounded-sm object-contain shrink-0" />
            )}
            <span>{rateText}</span>
            {data?.rateLimitPerMin !== undefined && (
              <span className="ml-0.5 rounded bg-sky-500/20 text-sky-700 dark:text-sky-300 px-1 text-[9px] font-bold">
                ≤{data.rateLimitPerMin}
              </span>
            )}
            {exceedsLogistics && solved && (
              <span className="ml-0.5 rounded bg-black/15 dark:bg-black/25 px-1 text-[9px] font-bold">
                {solved.requiredLines}×
              </span>
            )}
          </button>
        </div>
      </EdgeLabelRenderer>
    </>
  );
});

export const factoryEdgeTypes = {
  flow: FlowEdge,
};
