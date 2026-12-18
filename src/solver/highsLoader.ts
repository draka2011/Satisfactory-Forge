import type { Highs } from 'highs';

let cachedHighsPromise: Promise<Highs> | null = null;

/**
 * Loads and caches a single HiGHS WASM instance.
 * Works both inside Node/Vitest and inside Browser Web Workers.
 */
export async function getHighsInstance(): Promise<Highs> {
  if (!cachedHighsPromise) {
    cachedHighsPromise = (async () => {
      const mod = await import('highs');
      const loader = (mod.default ?? mod) as unknown as (opts?: {
        locateFile?: (file: string) => string;
      }) => Promise<Highs>;

      const isBrowserOrWorker =
        typeof self !== 'undefined' &&
        typeof (self as unknown as { fetch?: unknown }).fetch === 'function' &&
        typeof process === 'undefined';

      if (isBrowserOrWorker) {
        const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL || '/';
        const normalizedBase = base.endsWith('/') ? base : `${base}/`;
        return loader({
          locateFile: (file: string) => `${normalizedBase}wasm/${file}`,
        });
      }
      return loader();
    })();
  }
  return cachedHighsPromise;
}
