import type { Highs } from 'highs';

let cachedHighsPromise: Promise<Highs> | null = null;

/**
 * Loads and caches a single HiGHS WASM instance.
 * Relies on native module URL resolution in both Node/Vitest and Vite ES Web Workers,
 * avoiding duplicate WASM assets in static production builds.
 */
export async function getHighsInstance(): Promise<Highs> {
  if (!cachedHighsPromise) {
    cachedHighsPromise = (async () => {
      const mod = await import('highs');
      const loader = (mod.default ?? mod) as unknown as () => Promise<Highs>;
      return loader();
    })();
  }
  return cachedHighsPromise;
}
