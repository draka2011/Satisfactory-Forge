/**
 * Lightweight browser cookie helpers for persisting UI tab selections across reloads.
 * Safe no-ops in non-browser environments (Node / Vitest).
 */

export function getCookie(name: string): string | null {
  try {
    if (typeof document === 'undefined' || typeof document.cookie !== 'string') {
      return null;
    }
    const target = `${encodeURIComponent(name)}=`;
    const parts = document.cookie.split(';');
    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed.startsWith(target)) {
        return decodeURIComponent(trimmed.slice(target.length));
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function setCookie(name: string, value: string, maxAgeDays = 365): void {
  try {
    if (typeof document === 'undefined') return;
    const maxAgeSec = Math.max(0, Math.floor(maxAgeDays * 86400));
    document.cookie = `${encodeURIComponent(name)}=${encodeURIComponent(
      value
    )}; path=/; max-age=${maxAgeSec}; SameSite=Lax`;
  } catch {
    // Ignore cookie storage errors in restricted contexts
  }
}
