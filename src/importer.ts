import { Chess } from 'chess.js';

export interface ParsedGame {
  headers: Record<string, string>;
  /** SAN moves in order */
  sans: string[];
  /** FEN before each move; fens[i] is the position before sans[i]; fens[sans.length] is the final position */
  fens: string[];
  /** UCI strings for each move */
  ucis: string[];
  /** remaining clock (seconds) after each move, when the PGN has [%clk] comments */
  clocks: (number | null)[];
  pgn: string;
}

export type InputKind =
  | { kind: 'pgn'; pgn: string }
  | { kind: 'chesscom'; gameId: string; gameType: 'live' | 'daily' | null; usernames: string[] }
  | { kind: 'lichess'; gameId: string }
  | { kind: 'unknown' };

/** Works out what the user pasted: a PGN, a chess.com share message/link or a Lichess link. */
export function classifyInput(raw: string): InputKind {
  const text = raw.trim();
  if (!text) return { kind: 'unknown' };

  // chess.com game links come in several shapes:
  //   /game/123  /game/live/123  /game/daily/123  /live/game/123  /daily/game/123
  //   /analysis/game/live/123  /live#g=123  plus query strings such as ?username=alice&move=5
  // Phones sometimes break a long id with a space when sharing ("game/1900 53385574"), so digit
  // groups separated by spaces are joined back together.
  const cc = text.match(/chess\.com\/(?:analysis\/)?(?:game\/)?(?:(live|daily)\/)?(?:game\/)?(\d+(?:[ \u00a0\u200b]+\d+)*)/i)
    ?? text.match(/chess\.com\/(live|daily)\/?#g=(\d+(?:[ \u00a0\u200b]+\d+)*)/i);
  const looksLikePgn = /^\s*\[\w+\s+"/m.test(text) || /^\s*1\.\s*\S+/m.test(text);
  if (cc && !looksLikePgn) {
    const usernames: string[] = [];
    // "Check out this #chess game: Alice vs Bob - https://..."
    const vs = text.match(/([A-Za-z0-9_-]{2,})\s+vs\.?\s+([A-Za-z0-9_-]{2,})/i);
    if (vs) usernames.push(vs[1], vs[2]);
    // Links shared from the app or a profile often carry ?username=alice
    const q = text.match(/chess\.com\/\S*?[?&]username=([A-Za-z0-9_-]{2,})/i);
    if (q && !usernames.some((u) => u.toLowerCase() === q[1].toLowerCase())) usernames.push(q[1]);
    const gameType = cc[1] ? (cc[1].toLowerCase() as 'live' | 'daily') : null;
    return { kind: 'chesscom', gameType, gameId: joinIdDigits(cc[2]), usernames };
  }
  const li = text.match(/lichess\.org\/(?!(?:analysis|training|practice|streamer|insights)\b)([A-Za-z0-9]{8})(?:[A-Za-z0-9]{4})?(?:\/(?:white|black))?(?:[#?/].*)?$/m);
  if (li && !looksLikePgn) return { kind: 'lichess', gameId: li[1] };
  if (looksLikePgn) return { kind: 'pgn', pgn: text };
  return { kind: 'unknown' };
}

/** Joins "1900 53385574" back into one id, unless that makes it implausibly long (then keeps the first group). */
function joinIdDigits(raw: string): string {
  const joined = raw.replace(/[\s\u200b]+/g, '');
  return joined.length <= 14 ? joined : raw.split(/[\s\u200b]+/)[0];
}

/** Cleans up PGNs pasted from various sources so chess.js accepts them. */
export function normalizePgn(pgn: string): string {
  let s = pgn.replace(/\r\n?/g, '\n').trim();
  // Header block and movetext must be separated by a blank line.
  s = s.replace(/^((?:\s*\[[^\]\n]*\]\s*\n)+)(?!\n)/, (m) => m.trimEnd() + '\n\n');
  // A result token is required by some parsers; add "*" if missing.
  if (!/(1-0|0-1|1\/2-1\/2|\*)\s*$/.test(s)) s += ' *';
  return s;
}

export function parsePgn(pgn: string): ParsedGame {
  const normalized = normalizePgn(pgn);
  const chess = new Chess();
  try {
    chess.loadPgn(normalized, { strict: false });
  } catch (e) {
    throw new Error(`Could not read that PGN: ${(e as Error).message}`);
  }
  const headers = chess.getHeaders() as Record<string, string>;
  const comments = new Map(chess.getComments().map((c) => [c.fen, c.comment]));
  const history = chess.history({ verbose: true });
  if (history.length === 0) throw new Error('That PGN has no moves in it.');

  const fens: string[] = [history[0].before];
  const sans: string[] = [];
  const ucis: string[] = [];
  const clocks: (number | null)[] = [];
  for (const m of history) {
    sans.push(m.san);
    ucis.push(m.from + m.to + (m.promotion ?? ''));
    fens.push(m.after);
    clocks.push(parseClock(comments.get(m.after)));
  }
  return { headers, sans, fens, ucis, clocks, pgn: normalized };
}

function parseClock(comment: string | undefined): number | null {
  if (!comment) return null;
  const m = comment.match(/\[%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]/);
  if (!m) return null;
  return +m[1] * 3600 + +m[2] * 60 + +m[3];
}

// ---------------------------------------------------------------------------
// Remote imports

interface ChessComGame { url: string; pgn?: string; end_time?: number }

/** How long one request to chess.com or Lichess may take before we give up on it. */
export const REQUEST_TIMEOUT_MS = 15000;

export class RequestTimeoutError extends Error {
  constructor() {
    super('The request took too long.');
    this.name = 'RequestTimeoutError';
  }
}

/**
 * fetch + read the body, giving up after `ms`. Mobile networks can leave a request
 * hanging forever, which used to leave the app stuck on "Searching…" with the
 * Review game button greyed out.
 */
async function fetchWithTimeout<T>(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  read: (res: Response) => Promise<T>,
  ms = REQUEST_TIMEOUT_MS,
): Promise<T> {
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ctrl.abort();
      reject(new RequestTimeoutError());
    }, ms);
  });
  try {
    return await Promise.race([fetchFn(url, { ...init, signal: ctrl.signal }).then(read), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

type Got<T> = { status: number; ok: boolean; data: T | null };
const getJson = <T>(fetchFn: typeof fetch, url: string, ms?: number) =>
  fetchWithTimeout<Got<T>>(fetchFn, url, {}, async (res) => ({
    status: res.status,
    ok: res.ok,
    data: res.ok ? ((await res.json()) as T) : null,
  }), ms);

const MAX_FAILURES_IN_A_ROW = 2;

export class ChessComUnavailableError extends Error {
  constructor() {
    super('chess.com isn\'t answering right now, so the game can\'t be downloaded. Try again in a few minutes, or paste the PGN instead (on chess.com: Share → PGN → Copy).');
    this.name = 'ChessComUnavailableError';
  }
}

/** Thrown when a chess.com link names no players, so the app has to ask whose game it is. */
export class NeedChessComUsernameError extends Error {
  constructor() {
    super(
      'chess.com only lets apps look games up by player, and that link has no player names. ' +
      'Enter your chess.com username (or either player\'s) below and tap Review game again.',
    );
    this.name = 'NeedChessComUsernameError';
  }
}

/**
 * Finds a chess.com game through the public API (api.chess.com, which allows
 * cross-origin requests). The API has no "game by id" endpoint, so we look
 * through the monthly archives of the given players, newest first.
 */
export async function fetchChessComGame(
  gameId: string,
  usernames: string[],
  onProgress: (msg: string) => void = () => {},
  fetchFn: typeof fetch = fetch,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<string> {
  const trimmed = usernames.map((u) => u.trim()).filter(Boolean);
  const users = [...new Map(trimmed.map((u) => [u.toLowerCase(), u])).values()];
  if (users.length === 0) throw new NeedChessComUsernameError();
  const notFound: string[] = [];
  // When chess.com is down or rate-limiting us, every request fails (often slowly). Stop after a
  // couple of failures in a row instead of grinding through 24 months of archives.
  let failuresInARow = 0;
  let anySuccess = false;
  const failed = () => {
    if (++failuresInARow >= MAX_FAILURES_IN_A_ROW) throw new ChessComUnavailableError();
  };
  const succeeded = () => { failuresInARow = 0; anySuccess = true; };
  for (const user of users) {
    const name = user.toLowerCase();
    onProgress(`Looking up ${user}'s games on chess.com…`);
    let archives: string[];
    try {
      const res = await getJson<{ archives: string[] }>(fetchFn, `https://api.chess.com/pub/player/${encodeURIComponent(name)}/games/archives`, timeoutMs);
      if (res.status === 404) { succeeded(); notFound.push(user); continue; }
      if (!res.ok) { failed(); continue; }
      succeeded();
      archives = res.data?.archives ?? [];
    } catch (e) {
      if (e instanceof ChessComUnavailableError) throw e;
      failed();
      continue;
    }
    // Most shared games are recent: check the last 12 months, newest first.
    for (const archive of archives.slice(-12).reverse()) {
      onProgress(`Searching ${user}'s games from ${archive.split('/').slice(-2).join('-')}…`);
      let games: ChessComGame[];
      try {
        const res = await getJson<{ games: ChessComGame[] }>(fetchFn, archive, timeoutMs);
        if (!res.ok) { failed(); continue; }
        succeeded();
        games = res.data?.games ?? [];
      } catch (e) {
        if (e instanceof ChessComUnavailableError) throw e;
        failed();
        continue;
      }
      const hit = games.find((g) => g.url && g.url.replace(/\/$/, '').endsWith('/' + gameId));
      if (hit?.pgn) return hit.pgn;
    }
  }
  if (!anySuccess) throw new ChessComUnavailableError();
  if (notFound.length === users.length) {
    throw new Error(`chess.com has no player called ${users.join(' or ')}. Check the username and try again.`);
  }
  throw new Error(
    `Couldn't find chess.com game ${gameId} in the last 12 months of games by ${users.join(' or ')}. ` +
    'If it is someone else\'s game, enter one of the players\' usernames below, or paste the PGN instead (on chess.com: Share → PGN → Copy).',
  );
}

export async function fetchLichessGame(gameId: string, fetchFn: typeof fetch = fetch): Promise<string> {
  let res: { ok: boolean; status: number; text: string };
  try {
    res = await fetchWithTimeout(fetchFn, `https://lichess.org/game/export/${gameId}?clocks=true&evals=false&literate=false`, {
      headers: { Accept: 'application/x-chess-pgn' },
    }, async (r) => ({ ok: r.ok, status: r.status, text: r.ok ? await r.text() : '' }));
  } catch (e) {
    if (e instanceof RequestTimeoutError) throw new Error('Lichess isn\'t responding right now. Check your connection and tap Review game to try again.');
    throw e;
  }
  if (!res.ok) throw new Error(`Lichess returned ${res.status} for game ${gameId}.`);
  return res.text;
}

/** Resolves whatever the user pasted into a parsed game. */
export async function importGame(
  raw: string,
  onProgress?: (msg: string) => void,
  opts: { chessComUsername?: string } = {},
): Promise<ParsedGame> {
  const input = classifyInput(raw);
  switch (input.kind) {
    case 'pgn':
      return parsePgn(input.pgn);
    case 'chesscom':
      // Players named in the link first, then the username the person gave us.
      return parsePgn(await fetchChessComGame(input.gameId, [...input.usernames, opts.chessComUsername ?? ''], onProgress));
    case 'lichess':
      onProgress?.('Downloading game from Lichess…');
      return parsePgn(await fetchLichessGame(input.gameId));
    default:
      throw new Error('Paste a PGN, a chess.com share message or link, or a Lichess game link.');
  }
}
