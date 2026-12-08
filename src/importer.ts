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
  | { kind: 'chesscom'; gameId: string; gameType: 'live' | 'daily'; usernames: string[] }
  | { kind: 'lichess'; gameId: string }
  | { kind: 'unknown' };

/** Works out what the user pasted: a PGN, a chess.com share message/link or a Lichess link. */
export function classifyInput(raw: string): InputKind {
  const text = raw.trim();
  if (!text) return { kind: 'unknown' };

  const cc = text.match(/chess\.com\/(?:game\/)?(live|daily)\/(?:game\/)?(\d+)/i)
    ?? text.match(/chess\.com\/game\/(live|daily)\/(\d+)/i);
  const looksLikePgn = /^\s*\[\w+\s+"/m.test(text) || /^\s*1\.\s*\S+/m.test(text);
  if (cc && !looksLikePgn) {
    const usernames: string[] = [];
    // "Check out this #chess game: Alice vs Bob - https://..."
    const vs = text.match(/([A-Za-z0-9_-]{2,})\s+vs\.?\s+([A-Za-z0-9_-]{2,})/i);
    if (vs) usernames.push(vs[1], vs[2]);
    return { kind: 'chesscom', gameType: cc[1].toLowerCase() as 'live' | 'daily', gameId: cc[2], usernames };
  }
  const li = text.match(/lichess\.org\/([A-Za-z0-9]{8})(?:[A-Za-z0-9]{4})?(?:\/(?:white|black))?(?:[#?/].*)?$/m);
  if (li && !looksLikePgn) return { kind: 'lichess', gameId: li[1] };
  if (looksLikePgn) return { kind: 'pgn', pgn: text };
  return { kind: 'unknown' };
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

/**
 * Finds a chess.com game through the public API (api.chess.com). The API has no
 * "game by id" endpoint, so we look through the monthly archives of the players
 * named in the share message, newest first.
 */
export async function fetchChessComGame(
  gameId: string,
  usernames: string[],
  onProgress: (msg: string) => void = () => {},
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  if (usernames.length === 0) {
    throw new Error(
      'That chess.com link has no player names, and chess.com only lets apps look games up by player. ' +
      'Paste the whole share message ("… Alice vs Bob - https://…"), or download the PGN from chess.com (Share → PGN) and paste it here.',
    );
  }
  for (const user of usernames) {
    const name = user.toLowerCase();
    onProgress(`Looking up ${user}'s games on chess.com…`);
    let archives: string[];
    try {
      const res = await fetchFn(`https://api.chess.com/pub/player/${encodeURIComponent(name)}/games/archives`);
      if (!res.ok) continue;
      archives = ((await res.json()) as { archives: string[] }).archives ?? [];
    } catch {
      continue;
    }
    // Most shared games are recent: check the last 12 months, newest first.
    for (const archive of archives.slice(-12).reverse()) {
      onProgress(`Searching ${user}'s games from ${archive.split('/').slice(-2).join('-')}…`);
      try {
        const res = await fetchFn(archive);
        if (!res.ok) continue;
        const games = ((await res.json()) as { games: ChessComGame[] }).games ?? [];
        const hit = games.find((g) => g.url && g.url.replace(/\/$/, '').endsWith('/' + gameId));
        if (hit?.pgn) return hit.pgn;
      } catch {
        /* try next month */
      }
    }
  }
  throw new Error(
    `Couldn't find chess.com game ${gameId} in the recent games of ${usernames.join(' or ')}. ` +
    'You can paste the PGN instead (on chess.com: Share → PGN → Copy).',
  );
}

export async function fetchLichessGame(gameId: string, fetchFn: typeof fetch = fetch): Promise<string> {
  const res = await fetchFn(`https://lichess.org/game/export/${gameId}?clocks=true&evals=false&literate=false`, {
    headers: { Accept: 'application/x-chess-pgn' },
  });
  if (!res.ok) throw new Error(`Lichess returned ${res.status} for game ${gameId}.`);
  return res.text();
}

/** Resolves whatever the user pasted into a parsed game. */
export async function importGame(raw: string, onProgress?: (msg: string) => void): Promise<ParsedGame> {
  const input = classifyInput(raw);
  switch (input.kind) {
    case 'pgn':
      return parsePgn(input.pgn);
    case 'chesscom':
      return parsePgn(await fetchChessComGame(input.gameId, input.usernames, onProgress));
    case 'lichess':
      onProgress?.('Downloading game from Lichess…');
      return parsePgn(await fetchLichessGame(input.gameId));
    default:
      throw new Error('Paste a PGN, a chess.com share message or link, or a Lichess game link.');
  }
}
