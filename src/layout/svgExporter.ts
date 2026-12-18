import { snapRational } from '../solver/rational';
import {
  PX_PER_M,
  RULER_PAD,
  columnLabel,
  getConduitStroke,
  logisticsVisual,
  truncateText,
} from './palette';
import type { LayoutOptions, PhysicalFactoryLayout } from './types';

function esc(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Pure standalone vector SVG serializer for Export SVG.
 * Uses a single SVG <pattern> for the foundation grid so even large factories export cleanly.
 */
export function serializeLayoutToSvg(
  layout: PhysicalFactoryLayout,
  options: LayoutOptions,
  isDark: boolean,
  primaryColor: string
): string {
  const worldW = layout.widthM * PX_PER_M;
  const worldH = layout.heightM * PX_PER_M;
  const fullW = worldW + RULER_PAD * 2;
  const fullH = worldH + RULER_PAD * 2;

  const blueprintBg = isDark ? '#0b1018' : '#f1f5f9';
  const floorBg = isDark ? '#0f1724' : '#ffffff';
  const gridStrokeMajor = isDark ? '#1e293b' : '#cbd5e1';
  const rulerText = isDark ? '#64748b' : '#475569';
  const machineFill = isDark ? '#161f2e' : '#ffffff';
  const machineHeaderFill = isDark ? '#1e293b' : '#f1f5f9';
  const machineStroke = isDark ? '#334155' : '#94a3b8';

  const fPx = layout.foundationSizeM * PX_PER_M;
  const parts: string[] = [];

  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fullW}" height="${fullH}" viewBox="${-RULER_PAD} ${-RULER_PAD} ${fullW} ${fullH}">`
  );
  parts.push(
    `<defs><pattern id="sf-grid" width="${fPx}" height="${fPx}" patternUnits="userSpaceOnUse"><path d="M ${fPx} 0 L 0 0 0 ${fPx}" fill="none" stroke="${gridStrokeMajor}" stroke-width="1.2"/></pattern></defs>`
  );
  parts.push(
    `<rect x="${-RULER_PAD}" y="${-RULER_PAD}" width="${fullW}" height="${fullH}" fill="${blueprintBg}"/>`
  );

  // 1. Foundations & Rulers
  if (options.showFoundations) {
    parts.push(`<rect x="0" y="0" width="${worldW}" height="${worldH}" fill="${floorBg}"/>`);
    parts.push(
      `<rect x="0" y="0" width="${worldW}" height="${worldH}" fill="url(#sf-grid)" stroke="${gridStrokeMajor}" stroke-width="2"/>`
    );
    for (let i = 0; i < layout.bom.foundationsX; i++) {
      parts.push(
        `<text x="${(i + 0.5) * fPx}" y="-8" text-anchor="middle" font-size="11" font-weight="600" font-family="ui-monospace, monospace" fill="${rulerText}">${columnLabel(i)}</text>`
      );
    }
    for (let j = 0; j < layout.bom.foundationsY; j++) {
      parts.push(
        `<text x="-10" y="${(j + 0.5) * fPx + 4}" text-anchor="end" font-size="11" font-weight="600" font-family="ui-monospace, monospace" fill="${rulerText}">${j + 1}</text>`
      );
    }
  }

  // 2. Bank Repeat Banners
  for (const b of layout.bankBanners) {
    const bx = b.x * PX_PER_M;
    const by = b.y * PX_PER_M;
    const bw = b.widthM * PX_PER_M;
    const bh = b.heightM * PX_PER_M;
    parts.push(
      `<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="8" fill="${isDark ? '#1e1b4b' : '#eef2ff'}" stroke="#6366f1" stroke-width="1.8" stroke-dasharray="6 3"/>`
    );
    parts.push(
      `<text x="${bx + 12}" y="${by + bh * 0.44}" font-size="12" font-weight="800" font-family="Inter, system-ui, sans-serif" fill="${isDark ? '#c7d2fe' : '#312e81'}">×${b.repeatCount.toLocaleString()} Parallel Lanes · ${b.totalUnits.toLocaleString()} ${esc(b.machineName)}s</text>`
    );
    parts.push(
      `<text x="${bx + 12}" y="${by + bh * 0.78}" font-size="10" font-weight="600" font-family="Inter, system-ui, sans-serif" fill="${isDark ? '#a5b4fc' : '#4338ca'}">${esc(b.recipeName)} (${b.unitsPerLane}/lane)</text>`
    );
  }

  // 3. Conduits
  if (options.showConduits) {
    for (const c of layout.conduits) {
      if (c.points.length < 2) continue;
      const stroke = getConduitStroke(c, options.colorMode);
      const isFluid = c.form !== 'solid';
      const ptsAttr = c.points.map((p) => `${p.x * PX_PER_M},${p.y * PX_PER_M}`).join(' ');
      const dash = c.exceedsMaxTier
        ? ' stroke-dasharray="6 4"'
        : c.isLoopback
          ? ' stroke-dasharray="10 5"'
          : isFluid
            ? ' stroke-dasharray="8 3"'
            : '';

      if (c.isLoopback) {
        parts.push(
          `<polyline points="${ptsAttr}" fill="none" stroke="#a855f7" stroke-opacity="0.35" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>`
        );
      }
      if (isFluid) {
        parts.push(
          `<polyline points="${ptsAttr}" fill="none" stroke="${isDark ? '#0f172a' : '#e2e8f0'}" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>`
        );
      }
      parts.push(
        `<polyline points="${ptsAttr}" fill="none" stroke="${stroke}" stroke-width="${isFluid ? 4.5 : 4}"${dash} stroke-linecap="round" stroke-linejoin="round"/>`
      );

      // Directional flow chevron & trunk rate pill on longest conduit segment (parity with canvasRenderer.ts)
      let bestSegIdx = 0;
      let bestSegLen = 0;
      for (let k = 0; k < c.points.length - 1; k++) {
        const segLen = Math.hypot(
          c.points[k + 1].x - c.points[k].x,
          c.points[k + 1].y - c.points[k].y
        );
        if (segLen > bestSegLen) {
          bestSegLen = segLen;
          bestSegIdx = k;
        }
      }
      const pA = c.points[bestSegIdx];
      const pB = c.points[bestSegIdx + 1] ?? pA;
      const midX = ((pA.x + pB.x) / 2) * PX_PER_M;
      const midY = ((pA.y + pB.y) / 2) * PX_PER_M;

      if (bestSegLen >= 3.2) {
        const angleDeg = (Math.atan2(pB.y - pA.y, pB.x - pA.x) * 180) / Math.PI;
        parts.push(
          `<polygon points="-5,-4 5,0 -5,4 -2.5,0" transform="translate(${midX},${midY}) rotate(${angleDeg.toFixed(2)})" fill="${stroke}" stroke="${isDark ? '#0b1018' : '#ffffff'}" stroke-width="0.8"/>`
        );
      }

      if (options.showLabels && bestSegLen >= 10 && c.ratePerMin > 0.01) {
        const rateTxt = `${snapRational(c.ratePerMin).formatted}${isFluid ? 'm³' : '/m'}`;
        parts.push(
          `<rect x="${midX - 36}" y="${midY - 17}" width="72" height="15" rx="4" fill="${isDark ? '#0f172a' : '#ffffff'}" fill-opacity="0.92" stroke="${stroke}" stroke-width="1"/>`
        );
        parts.push(
          `<text x="${midX}" y="${midY - 6}" text-anchor="middle" font-size="8.5" font-weight="700" font-family="ui-monospace, monospace" fill="${isDark ? '#f1f5f9' : '#0f172a'}">${esc(rateTxt)}</text>`
        );
      }
    }
  }

  // 4. Machines
  for (const m of layout.machines) {
    const x = m.x * PX_PER_M;
    const y = m.y * PX_PER_M;
    const w = m.widthM * PX_PER_M;
    const h = m.heightM * PX_PER_M;
    const statusColor =
      m.status === 'deadlocked' || m.status === 'backed_up'
        ? '#ef4444'
        : m.status === 'starved'
          ? '#f59e0b'
          : m.status === 'idle'
            ? '#64748b'
            : primaryColor;
    const clockPct = Math.round(m.clockSpeed * 1000) / 10;
    const clockColor =
      m.clockSpeed > 1.001
        ? '#10b981'
        : m.clockSpeed < 0.999
          ? '#f59e0b'
          : isDark
            ? '#94a3b8'
            : '#475569';

    parts.push(
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${machineFill}" stroke="${machineStroke}" stroke-width="1.5"/>`
    );
    parts.push(
      `<rect x="${x + 1}" y="${y + 1}" width="${w - 2}" height="${Math.min(18, h * 0.28)}" rx="5" fill="${machineHeaderFill}"/>`
    );
    parts.push(
      `<line x1="${x + 3}" y1="${y + 1.5}" x2="${x + w - 3}" y2="${y + 1.5}" stroke="${statusColor}" stroke-width="2.5" stroke-linecap="round"/>`
    );

    const hasMachineIcon = Boolean(m.icon && h >= 44 && w >= 60);
    if (hasMachineIcon && m.icon) {
      const iconSize = Math.min(34, h * 0.45);
      parts.push(
        `<image href="${esc(m.icon)}" x="${x + 6}" y="${y + Math.min(20, h * 0.3) + 2}" width="${iconSize}" height="${iconSize}" preserveAspectRatio="xMidYMid meet"/>`
      );
    }

    if (options.showLabels) {
      const textLeft = x + (hasMachineIcon ? Math.min(44, h * 0.45 + 12) : 6);
      parts.push(
        `<text x="${x + 6}" y="${y + 13}" font-size="9.5" font-weight="700" font-family="Inter, system-ui, sans-serif" fill="${isDark ? '#e2e8f0' : '#0f172a'}">${esc(truncateText(m.machineName, 16))} #${m.instanceIndex}</text>`
      );
      if (m.laneCount > 1) {
        const laneTxt =
          m.representedLanes && m.representedLanes > 1
            ? `×${m.representedLanes} Lanes`
            : `L${m.laneIndex + 1}/${m.laneCount}`;
        parts.push(
          `<text x="${x + w - 6}" y="${y + 13}" text-anchor="end" font-size="8.5" font-weight="700" font-family="Inter, system-ui, sans-serif" fill="#38bdf8">${laneTxt}</text>`
        );
      }
      if (h >= 48) {
        parts.push(
          `<text x="${textLeft}" y="${y + Math.min(20, h * 0.3) + 15}" font-size="9" font-weight="600" font-family="Inter, system-ui, sans-serif" fill="${isDark ? '#cbd5e1' : '#334155'}">${esc(truncateText(m.recipeName, hasMachineIcon ? 16 : 18))}</text>`
        );
      }
      const clockLabel = `${clockPct}%${m.somersloops > 0 ? ` · 🟣×${m.somersloops}` : ''}`;
      parts.push(
        `<text x="${textLeft}" y="${y + h - 7}" font-size="9.5" font-weight="700" font-family="ui-monospace, monospace" fill="${clockColor}">${esc(clockLabel)}</text>`
      );
    }

    for (const p of m.ports) {
      const px = p.x * PX_PER_M;
      const py = p.y * PX_PER_M;
      if (p.form !== 'solid') {
        parts.push(
          `<circle cx="${px}" cy="${py}" r="4.2" fill="#06b6d4" stroke="${isDark ? '#0f172a' : '#ffffff'}" stroke-width="1.5"/>`
        );
      } else {
        parts.push(
          `<rect x="${px - 3.5}" y="${py - 3.5}" width="7" height="7" rx="1.5" fill="${p.direction === 'in' ? '#f59e0b' : '#22c55e'}" stroke="${isDark ? '#0f172a' : '#ffffff'}" stroke-width="1.2"/>`
        );
      }
    }
  }

  // 5. Logistics
  if (options.showLogistics) {
    for (const l of layout.logistics) {
      const x = l.x * PX_PER_M;
      const y = l.y * PX_PER_M;
      const w = l.widthM * PX_PER_M;
      const h = l.heightM * PX_PER_M;
      const vis = logisticsVisual(l.kind);
      const fill = isDark ? vis.fillDark : vis.fillLight;

      if (l.kind === 'pipe_junction') {
        parts.push(
          `<circle cx="${x + w / 2}" cy="${y + h / 2}" r="${w / 2}" fill="${fill}" stroke="${vis.stroke}" stroke-width="1.8"/>`
        );
        parts.push(
          `<line x1="${x + 4}" y1="${y + h / 2}" x2="${x + w - 4}" y2="${y + h / 2}" stroke="${vis.stroke}" stroke-width="2"/>`
        );
        parts.push(
          `<line x1="${x + w / 2}" y1="${y + 4}" x2="${x + w / 2}" y2="${y + h - 4}" stroke="${vis.stroke}" stroke-width="2"/>`
        );
      } else {
        parts.push(
          `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="5" fill="${fill}" stroke="${vis.stroke}" stroke-width="1.6"/>`
        );
        const hasLogisticsIcon = Boolean(l.icon && w >= 60 && h >= 50);
        if (hasLogisticsIcon && l.icon) {
          const iconSz = Math.min(32, h - 14);
          parts.push(
            `<image href="${esc(l.icon)}" x="${x + 6}" y="${y + 6}" width="${iconSz}" height="${iconSz}" preserveAspectRatio="xMidYMid meet"/>`
          );
        }
        if (w >= 60 && h >= 50 && options.showLabels) {
          const tx = x + (hasLogisticsIcon ? Math.min(42, h - 8) : 8);
          parts.push(
            `<text x="${tx}" y="${y + 19}" font-size="9.5" font-weight="700" font-family="Inter, system-ui, sans-serif" fill="${isDark ? '#f8fafc' : '#0f172a'}">${esc(truncateText(l.label, 14))}</text>`
          );
          parts.push(
            `<text x="${tx}" y="${y + 33}" font-size="9" font-weight="700" font-family="ui-monospace, monospace" fill="${isDark ? vis.text : vis.stroke}">${snapRational(l.throughputPerMin).formatted}/m</text>`
          );
        } else if (!hasLogisticsIcon) {
          parts.push(
            `<text x="${x + w / 2}" y="${y + h / 2 + 4}" text-anchor="middle" font-size="${w >= 44 ? 13 : 10}" font-weight="800" font-family="ui-monospace, monospace" fill="${isDark ? vis.text : vis.stroke}">${vis.short}</text>`
          );
        }
        if (l.badge && options.showLabels) {
          parts.push(
            `<text x="${x + w / 2}" y="${y + h - 4}" text-anchor="middle" font-size="7.5" font-weight="700" font-family="Inter, system-ui, sans-serif" fill="${isDark ? '#e2e8f0' : '#0f172a'}">${esc(l.badge)}</text>`
          );
        }
      }
    }
  }

  parts.push('</svg>');
  return parts.join('');
}
