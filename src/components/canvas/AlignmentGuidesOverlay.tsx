import { useStore } from '@xyflow/react';
import type { AlignmentGuide } from '../../utils/alignment';

interface AlignmentGuidesOverlayProps {
  guides: AlignmentGuide[];
}

/**
 * Full-viewport laser alignment guide overlay rendered inside ReactFlow.
 * Shows crisp full-screen sightlines whenever a dragged building aligns (edge or center)
 * with any other building in the active factory scope, even thousands of pixels away.
 */
export function AlignmentGuidesOverlay({ guides }: AlignmentGuidesOverlayProps) {
  const transform = useStore((s) => s.transform);

  if (guides.length === 0) return null;

  const [tx, ty, zoom] = transform;

  return (
    <svg
      className="pointer-events-none absolute inset-0 z-10 h-full w-full overflow-visible"
      aria-hidden="true"
    >
      {guides.map((g, idx) => {
        const isCenter = g.alignType === 'center';
        const stroke = isCenter ? '#f97316' : '#38bdf8';
        const labelText =
          g.orientation === 'horizontal'
            ? g.alignType === 'start'
              ? 'TOP'
              : g.alignType === 'center'
                ? 'MID'
                : 'BOT'
            : g.alignType === 'start'
              ? 'LEFT'
              : g.alignType === 'center'
                ? 'CTR'
                : 'RIGHT';

        if (g.orientation === 'horizontal') {
          const sy = g.coord * zoom + ty;
          const sx1 = g.spanStart * zoom + tx;
          const sx2 = g.spanEnd * zoom + tx;
          const pillX = Math.max(40, (sx1 + sx2) / 2);

          return (
            <g key={`h-${idx}`}>
              {/* Full-viewport subtle sightline so far-apart alignment is unmistakable */}
              <line
                x1="0"
                y1={sy}
                x2="100%"
                y2={sy}
                stroke={stroke}
                strokeOpacity={0.38}
                strokeWidth={1}
                strokeDasharray="6 4"
              />
              {/* Bright solid beam directly linking the dragged box and matched boxes */}
              <line
                x1={sx1}
                y1={sy}
                x2={sx2}
                y2={sy}
                stroke={stroke}
                strokeOpacity={0.95}
                strokeWidth={1.75}
              />
              {g.matchedAnchors.map((pt, aIdx) => {
                const ax = pt.x * zoom + tx;
                return (
                  <polygon
                    key={aIdx}
                    points={`${ax},${sy - 4.5} ${ax + 4.5},${sy} ${ax},${sy + 4.5} ${ax - 4.5},${sy}`}
                    fill={stroke}
                  />
                );
              })}
              <rect
                x={pillX - 16}
                y={sy - 16}
                width={32}
                height={13}
                rx={3}
                fill={stroke}
              />
              <text
                x={pillX}
                y={sy - 6.5}
                textAnchor="middle"
                fontSize={8.5}
                fontWeight={800}
                fontFamily="ui-monospace, SFMono-Regular, monospace"
                fill="#ffffff"
              >
                {labelText}
              </text>
            </g>
          );
        }

        const sx = g.coord * zoom + tx;
        const sy1 = g.spanStart * zoom + ty;
        const sy2 = g.spanEnd * zoom + ty;
        const pillY = Math.max(40, (sy1 + sy2) / 2);

        return (
          <g key={`v-${idx}`}>
            <line
              x1={sx}
              y1="0"
              x2={sx}
              y2="100%"
              stroke={stroke}
              strokeOpacity={0.38}
              strokeWidth={1}
              strokeDasharray="6 4"
            />
            <line
              x1={sx}
              y1={sy1}
              x2={sx}
              y2={sy2}
              stroke={stroke}
              strokeOpacity={0.95}
              strokeWidth={1.75}
            />
            {g.matchedAnchors.map((pt, aIdx) => {
              const ay = pt.y * zoom + ty;
              return (
                <polygon
                  key={aIdx}
                  points={`${sx},${ay - 4.5} ${sx + 4.5},${ay} ${sx},${ay + 4.5} ${sx - 4.5},${ay}`}
                  fill={stroke}
                />
              );
            })}
            <rect
              x={sx + 5}
              y={pillY - 6.5}
              width={34}
              height={13}
              rx={3}
              fill={stroke}
            />
            <text
              x={sx + 22}
              y={pillY + 3}
              textAnchor="middle"
              fontSize={8.5}
              fontWeight={800}
              fontFamily="ui-monospace, SFMono-Regular, monospace"
              fill="#ffffff"
            >
              {labelText}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
