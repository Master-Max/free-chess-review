import { describe, it, expect, vi, afterEach } from 'vitest';
import { codeChallenge, finishLogin } from '../src/lichessAuth';

function stubPage(href: string, pending: unknown) {
  const store = new Map<string, string>(pending ? [['lichessOAuth', JSON.stringify(pending)]] : []);
  const url = new URL(href);
  vi.stubGlobal('location', { href, origin: url.origin, pathname: url.pathname });
  vi.stubGlobal('sessionStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
  const replaced: string[] = [];
  vi.stubGlobal('history', { replaceState: (_s: unknown, _t: string, u: string) => replaced.push(u) });
  return { store, replaced };
}

afterEach(() => vi.unstubAllGlobals());

describe('lichess login', () => {
  it('computes the PKCE S256 challenge (RFC 7636 test vector)', async () => {
    expect(await codeChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('does nothing on a normal page load', async () => {
    stubPage('https://x.github.io/free-chess-review/', null);
    expect(await finishLogin(vi.fn())).toBeNull();
  });

  it('exchanges the code for a token and cleans the address bar', async () => {
    const { store, replaced } = stubPage('https://x.github.io/free-chess-review/?code=abc&state=s1', { verifier: 'v', state: 's1', resume: '1. e4 e5' });
    const fetchFn = vi.fn().mockResolvedValue(new Response(JSON.stringify({ access_token: 'tok' }), { status: 200 }));
    const r = await finishLogin(fetchFn);
    expect(r).toEqual({ token: 'tok', resume: '1. e4 e5' });
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe('https://lichess.org/api/token');
    const body = new URLSearchParams(init.body as URLSearchParams);
    expect(Object.fromEntries(body)).toMatchObject({ code: 'abc', code_verifier: 'v', redirect_uri: 'https://x.github.io/free-chess-review/', client_id: 'free-chess-review' });
    expect(replaced).toEqual(['https://x.github.io/free-chess-review/']);
    expect(store.size).toBe(0);
  });

  it('rejects a mismatched state without calling Lichess', async () => {
    stubPage('https://x.github.io/free-chess-review/?code=abc&state=evil', { verifier: 'v', state: 's1', resume: '' });
    const fetchFn = vi.fn();
    const r = await finishLogin(fetchFn);
    expect(r?.token).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
