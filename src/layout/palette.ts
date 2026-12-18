import type { PlacedLogistics, RoutedConduit } from './types';

export const PX_PER_M = 12;
export const RULER_PAD = 24;

export const TIER_COLORS_SOLID = [
  '#94a3b8', // Mk.1
  '#3b82f6', // Mk.2
  '#06b6d4', // Mk.3
  '#10b981', // Mk.4
  '#f59e0b', // Mk.5
  '#a855f7', // Mk.6
  '#ec4899', // Mk.7+
];

export const TIER_COLORS_FLUID = [
  '#38bdf8', // Pipe Mk.1
  '#0ea5e9', // Pipe Mk.2
  '#6366f1', // Pipe Mk.3
  '#8b5cf6', // Pipe Mk.4+
];

export function hashItemColor(itemId: string, isFluid: boolean): string {
  let h = 2166136261;
  for (let i = 0; i < itemId.length; i++) {
    h ^= itemId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const hue = isFluid
    ? 185 + (Math.abs(h) % 55) // cool cyan-blue range for fluids/gases
    : Math.abs(h) % 360;
  const sat = isFluid ? 82 : 74;
  const light = 54;
  return `hsl(${hue}, ${sat}%, ${light}%)`;
}

export function getConduitStroke(
  conduit: RoutedConduit,
  colorMode: 'by_item' | 'by_tier'
): string {
  if (conduit.exceedsMaxTier) return '#ef4444';
  if (colorMode === 'by_tier') {
    if (conduit.form !== 'solid') {
      return TIER_COLORS_FLUID[
        Math.min(TIER_COLORS_FLUID.length - 1, Math.max(0, conduit.tierIndex))
      ];
    }
    return TIER_COLORS_SOLID[
      Math.min(TIER_COLORS_SOLID.length - 1, Math.max(0, conduit.tierIndex))
    ];
  }
  return hashItemColor(conduit.itemId, conduit.form !== 'solid');
}

export function columnLabel(idx: number): string {
  let n = idx;
  let out = '';
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

export function foundationCoordLabel(xM: number, yM: number, foundationM: number): string {
  const col = Math.max(0, Math.floor(xM / foundationM));
  const row = Math.max(0, Math.floor(yM / foundationM)) + 1;
  return `${columnLabel(col)}${row}`;
}

export function logisticsVisual(kind: PlacedLogistics['kind']): {
  short: string;
  fillDark: string;
  fillLight: string;
  stroke: string;
  text: string;
} {
  switch (kind) {
    case 'splitter':
      return {
        short: 'S',
        fillDark: '#134e4a',
        fillLight: '#ccfbf1',
        stroke: '#14b8a6',
        text: '#2dd4bf',
      };
    case 'merger':
      return {
        short: 'M',
        fillDark: '#78350f',
        fillLight: '#fef3c7',
        stroke: '#f59e0b',
        text: '#fbbf24',
      };
    case 'priority_splitter':
      return {
        short: 'PS',
        fillDark: '#0c4a6e',
        fillLight: '#e0f2fe',
        stroke: '#0ea5e9',
        text: '#38bdf8',
      };
    case 'priority_merger':
      return {
        short: 'PM',
        fillDark: '#4c1d95',
        fillLight: '#ede9fe',
        stroke: '#a855f7',
        text: '#c084fc',
      };
    case 'rate_splitter':
      return {
        short: 'RS',
        fillDark: '#064e3b',
        fillLight: '#d1fae5',
        stroke: '#10b981',
        text: '#34d399',
      };
    case 'pipe_junction':
      return {
        short: 'J',
        fillDark: '#083344',
        fillLight: '#cffafe',
        stroke: '#06b6d4',
        text: '#22d3ee',
      };
    case 'source_port':
      return {
        short: 'IN',
        fillDark: '#14532d',
        fillLight: '#dcfce7',
        stroke: '#22c55e',
        text: '#4ade80',
      };
    case 'sink_building':
      return {
        short: 'OUT',
        fillDark: '#7c2d12',
        fillLight: '#ffedd5',
        stroke: '#f97316',
        text: '#fb923c',
      };
  }
}

export function truncateText(str: string, maxChars: number): string {
  return str.length > maxChars ? `${str.slice(0, maxChars - 1)}…` : str;
}
