import type { ItemForm, LogisticsTier, ModProfile } from '../../types/profile';
import type { LayoutOptions } from '../types';

export function resolveTierCap(
  tiers: LogisticsTier[],
  selectedId: string | undefined,
  fallbackRate: number,
  fallbackName: string
): { tier: LogisticsTier; index: number } {
  if (tiers.length === 0) {
    return {
      tier: { id: 'default', name: fallbackName, ratePerMin: fallbackRate },
      index: 0,
    };
  }
  const idx = selectedId ? tiers.findIndex((t) => t.id === selectedId) : -1;
  const resolvedIdx = idx >= 0 ? idx : tiers.length - 1;
  return { tier: tiers[resolvedIdx], index: resolvedIdx };
}

export function pickConduitTier(
  form: ItemForm,
  ratePerMin: number,
  profile: ModProfile,
  maxBeltIdx: number,
  maxPipeIdx: number,
  strategy: LayoutOptions['beltTierStrategy']
): { tier: LogisticsTier; index: number; exceedsMax: boolean } {
  const tiers = form === 'solid' ? profile.logistics.belts : profile.logistics.pipes;
  const maxIdx = form === 'solid' ? maxBeltIdx : maxPipeIdx;
  if (tiers.length === 0) {
    return {
      tier: { id: 'default', name: form === 'solid' ? 'Belt' : 'Pipe', ratePerMin: 600 },
      index: 0,
      exceedsMax: ratePerMin > 600 + 1e-3,
    };
  }
  const clampedMaxIdx = Math.max(0, Math.min(tiers.length - 1, maxIdx));
  const maxTier = tiers[clampedMaxIdx];
  const exceedsMax = ratePerMin > maxTier.ratePerMin + 1e-3;

  if (strategy === 'uniform_max' || exceedsMax) {
    return { tier: maxTier, index: clampedMaxIdx, exceedsMax };
  }

  // Optimize per segment: choose lowest tier <= maxTier that can carry ratePerMin
  for (let i = 0; i <= clampedMaxIdx; i++) {
    if (tiers[i].ratePerMin + 1e-3 >= ratePerMin) {
      return { tier: tiers[i], index: i, exceedsMax: false };
    }
  }
  return { tier: maxTier, index: clampedMaxIdx, exceedsMax };
}

export function polylineLength(pts: Array<{ x: number; y: number }>): number {
  let len = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    len += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
  }
  return len;
}

export function simplifyPts(pts: Array<{ x: number; y: number }>): Array<{ x: number; y: number }> {
  const out: Array<{ x: number; y: number }> = [];
  for (const p of pts) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 0.05) {
      out.push({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 });
    }
  }
  const clean: Array<{ x: number; y: number }> = [];
  for (const p of out) {
    if (clean.length >= 2) {
      const a = clean[clean.length - 2];
      const b = clean[clean.length - 1];
      if (
        (Math.abs(a.x - b.x) < 0.05 && Math.abs(b.x - p.x) < 0.05) ||
        (Math.abs(a.y - b.y) < 0.05 && Math.abs(b.y - p.y) < 0.05)
      ) {
        clean[clean.length - 1] = p;
        continue;
      }
    }
    clean.push(p);
  }
  return clean;
}
