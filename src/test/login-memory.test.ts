import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

const html = readFileSync('public/site.html', 'utf8');
function setup(blocked = false) {
  const values = new Map<string, string>();
  const source = html.match(/function savedLogin\(\)\{[^\n]+\}\nfunction rememberLogin\(username,remember\)\{[^\n]+\}/)?.[0];
  if (!source) throw new Error('Missing login memory functions');
  const localStorage = {
    getItem: (key: string) => { if (blocked) throw new Error('Storage blocked'); return values.get(key) ?? null; },
    setItem: (key: string, value: string) => { if (blocked) throw new Error('Storage blocked'); values.set(key, value); },
    removeItem: (key: string) => { if (blocked) throw new Error('Storage blocked'); values.delete(key); },
  };
  const api = runInNewContext(`${source};({savedLogin,rememberLogin})`, { localStorage }) as {
    savedLogin: () => string;
    rememberLogin: (username: string, remember: boolean) => void;
  };
  return { ...api, values };
}
describe('Optional login name memory', () => {
  it('remembers only the opted-in username', () => {
    const api = setup();
    api.rememberLogin('nguoichoi', true);
    expect(api.savedLogin()).toBe('nguoichoi');
    expect([...api.values.entries()]).toEqual([['nt_login_name', 'nguoichoi']]);
  });
  it('removes the previously remembered name when unchecked', () => {
    const api = setup();
    api.rememberLogin('nguoichoi', true);
    api.rememberLogin('nguoichoi', false);
    expect(api.savedLogin()).toBe('');
    expect(api.values.size).toBe(0);
  });
  it('does not interrupt sign-in when browser storage is unavailable', () => {
    const api = setup(true);
    expect(() => api.rememberLogin('nguoichoi', true)).not.toThrow();
    expect(api.savedLogin()).toBe('');
  });
});
