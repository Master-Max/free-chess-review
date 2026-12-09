/**
 * "Log in with Lichess" using OAuth 2 with PKCE. Lichess lets public clients like this static site
 * use PKCE without registering, so no secret or shared token is needed: each visitor gets their own
 * token, which stays in their browser. No scopes are requested; the opening explorer only needs
 * a valid token.
 */

const LICHESS = 'https://lichess.org';
const CLIENT_ID = 'free-chess-review';
const PENDING_KEY = 'lichessOAuth';

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomString = () => b64url(crypto.getRandomValues(new Uint8Array(32)));

/** The page URL without query or hash, which Lichess sends the user back to. */
export const redirectUri = (loc: Location = location) => `${loc.origin}${loc.pathname}`;

export async function codeChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return b64url(new Uint8Array(digest));
}

/** Sends the browser to Lichess's login and consent page. `resume` is kept for after the user comes back. */
export async function startLogin(resume: string) {
  const verifier = randomString();
  const state = randomString();
  sessionStorage.setItem(PENDING_KEY, JSON.stringify({ verifier, state, resume }));
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: redirectUri(),
    code_challenge_method: 'S256',
    code_challenge: await codeChallenge(verifier),
    state,
  });
  location.assign(`${LICHESS}/oauth?${params}`);
}

/**
 * If the page was opened by Lichess's redirect, exchanges the code for a token and removes the
 * OAuth parameters from the address bar. Returns null when this isn't a redirect back from Lichess.
 */
export async function finishLogin(fetchFn: typeof fetch = fetch): Promise<{ token: string | null; resume: string; error?: string } | null> {
  const url = new URL(location.href);
  const code = url.searchParams.get('code');
  const error = url.searchParams.get('error');
  if (!code && !error) return null;
  const pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? 'null') as { verifier: string; state: string; resume: string } | null;
  sessionStorage.removeItem(PENDING_KEY);
  history.replaceState(null, '', redirectUri() + url.hash);
  const resume = pending?.resume ?? '';
  if (error) return { token: null, resume, error: 'Lichess login was cancelled.' };
  if (!pending || url.searchParams.get('state') !== pending.state) return { token: null, resume, error: 'Lichess login expired. Please try again.' };
  const res = await fetchFn(`${LICHESS}/api/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: code!,
      code_verifier: pending.verifier,
      redirect_uri: redirectUri(),
      client_id: CLIENT_ID,
    }),
  });
  if (!res.ok) return { token: null, resume, error: `Lichess login failed (${res.status}). Please try again.` };
  const data = (await res.json()) as { access_token?: string };
  return data.access_token ? { token: data.access_token, resume } : { token: null, resume, error: 'Lichess login failed. Please try again.' };
}

/** Revokes the token on Lichess (best effort). */
export async function logout(token: string, fetchFn: typeof fetch = fetch) {
  try {
    await fetchFn(`${LICHESS}/api/token`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
  } catch {
    /* the token is forgotten locally either way */
  }
}
