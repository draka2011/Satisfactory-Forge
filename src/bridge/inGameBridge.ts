import type { SavedFactoryDocument } from '../types/graph';
import type { ModProfile } from '../types/profile';

export interface InGameCommand {
  type: 'plan_item' | 'refresh_profile';
  itemId?: string;
}

export interface TodoBuildingEntry {
  machineId: string;
  count: number;
}

const TOKEN_STORAGE_KEY = 'sf_forge_ingame_token';

declare global {
  interface Window {
    chrome?: {
      webview?: {
        postMessage: (msg: unknown) => void;
        addEventListener: (
          type: 'message',
          listener: (event: { data: unknown }) => void
        ) => void;
        removeEventListener: (
          type: 'message',
          listener: (event: { data: unknown }) => void
        ) => void;
      };
    };
  }
}

export function getInGameToken(): string {
  if (typeof window === 'undefined') return '';
  try {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get('token');
    if (fromUrl) {
      window.sessionStorage?.setItem(TOKEN_STORAGE_KEY, fromUrl);
      return fromUrl;
    }
    return window.sessionStorage?.getItem(TOKEN_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function isInGameMod(): boolean {
  if (import.meta.env.VITE_INGAME_MOD === 'true') return true;
  if (typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('ingame') === '1' || Boolean(params.get('token'))) return true;
    return Boolean(window.chrome?.webview);
  } catch {
    return false;
  }
}

export function appendBridgeToken(url: string): string {
  const token = getInGameToken();
  if (!token || !url.startsWith('/api/')) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}token=${encodeURIComponent(token)}`;
}

async function bridgeFetch(path: string, init?: RequestInit): Promise<Response> {
  const token = getInGameToken();
  const headers = new Headers(init?.headers ?? {});
  if (token) {
    headers.set('X-Forge-Token', token);
  }
  return fetch(appendBridgeToken(path), {
    ...init,
    headers,
    cache: 'no-store',
  });
}

export async function fetchLiveGameProfile(): Promise<ModProfile> {
  const resp = await bridgeFetch('/api/live-profile');
  if (!resp.ok) {
    throw new Error(`Failed to fetch live game profile from Satisfactory (HTTP ${resp.status})`);
  }
  const data = (await resp.json()) as ModProfile;
  for (const item of Object.values(data.items)) {
    item.icon = appendBridgeToken(item.icon);
  }
  for (const machine of Object.values(data.machines)) {
    machine.icon = appendBridgeToken(machine.icon);
  }
  return data;
}

export async function loadInGameSave(): Promise<SavedFactoryDocument | null> {
  if (!isInGameMod()) return null;
  try {
    const resp = await bridgeFetch('/api/save');
    if (!resp.ok || resp.status === 204) return null;
    const text = await resp.text();
    if (!text.trim()) return null;
    const parsed = JSON.parse(text) as SavedFactoryDocument;
    if (parsed && parsed.graph && Array.isArray(parsed.graph.nodes)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

let inGameSaveTimer: ReturnType<typeof setTimeout> | null = null;

export function saveInGameDocument(doc: SavedFactoryDocument): void {
  if (!isInGameMod()) return;
  if (inGameSaveTimer) clearTimeout(inGameSaveTimer);
  inGameSaveTimer = setTimeout(() => {
    inGameSaveTimer = null;
    void bridgeFetch('/api/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(doc),
    }).catch(() => {
      // Ignore transient loopback errors while closing the game
    });
  }, 450);
}

export async function pushBuildingsToTodoList(
  buildings: TodoBuildingEntry[]
): Promise<{ added: number; message?: string }> {
  const resp = await bridgeFetch('/api/todo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ buildings }),
  });
  if (!resp.ok) {
    throw new Error(`To-Do List sync failed (HTTP ${resp.status})`);
  }
  return (await resp.json()) as { added: number; message?: string };
}

export function notifyCloseCodex(): void {
  if (!isInGameMod()) return;
  try {
    if (window.chrome?.webview) {
      window.chrome.webview.postMessage({ type: 'close_codex' });
      return;
    }
  } catch {
    // fall through
  }
  void bridgeFetch('/api/close-codex', { method: 'POST' }).catch(() => {});
}

export function subscribeInGameCommands(handler: (cmd: InGameCommand) => void): () => void {
  if (typeof window === 'undefined' || !isInGameMod()) return () => {};

  const parseAndDispatch = (raw: unknown) => {
    let payload: unknown = raw;
    if (typeof raw === 'string') {
      try {
        payload = JSON.parse(raw);
      } catch {
        return;
      }
    }
    if (!payload || typeof payload !== 'object') return;
    const obj = payload as Partial<InGameCommand>;
    if (obj.type === 'plan_item' || obj.type === 'refresh_profile') {
      handler(obj as InGameCommand);
    }
  };

  const onWebViewMessage = (event: { data: unknown }) => parseAndDispatch(event.data);
  const onCustomEvent = (event: Event) =>
    parseAndDispatch((event as CustomEvent<unknown>).detail);

  window.chrome?.webview?.addEventListener('message', onWebViewMessage);
  window.addEventListener('forge:command', onCustomEvent);

  return () => {
    window.chrome?.webview?.removeEventListener('message', onWebViewMessage);
    window.removeEventListener('forge:command', onCustomEvent);
  };
}
