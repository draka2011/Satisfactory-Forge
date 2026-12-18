import { afterEach, describe, expect, it } from 'vitest';
import { getCookie, setCookie } from '../cookies';

describe('cookies utility', () => {
  const originalDocument = globalThis.document;

  afterEach(() => {
    if (originalDocument === undefined) {
      // @ts-expect-error restoring undefined document in node test env
      delete globalThis.document;
    } else {
      globalThis.document = originalDocument;
    }
  });

  it('safely returns null and no-ops when document is unavailable', () => {
    // @ts-expect-error testing non-browser environment
    delete globalThis.document;
    expect(getCookie('sf_forge_active_profile')).toBeNull();
    expect(() => setCookie('sf_forge_active_profile', 'sf_plus')).not.toThrow();
  });

  it('writes and reads encoded cookies cleanly', () => {
    let jar = '';
    const mockDoc = {
      get cookie() {
        return jar;
      },
      set cookie(val: string) {
        const pair = val.split(';')[0];
        const [k] = pair.split('=');
        const existing = jar
          .split(';')
          .map((s) => s.trim())
          .filter((s) => s && !s.startsWith(`${k}=`));
        existing.push(pair);
        jar = existing.join('; ');
      },
    };
    globalThis.document = mockDoc as unknown as Document;

    setCookie('sf_forge_active_profile', 'fantisfactory');
    setCookie('sf_forge_ledger_tab', 'bom');

    expect(getCookie('sf_forge_active_profile')).toBe('fantisfactory');
    expect(getCookie('sf_forge_ledger_tab')).toBe('bom');
    expect(getCookie('missing_cookie')).toBeNull();
  });
});
