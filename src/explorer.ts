/**
 * Lichess Opening Explorer client: finds historical (masters) and online games that
 * reached the same positions as the reviewed game. Lichess requires a free personal
 * API token for the explorer (lichess.org/account/oauth/token, no scopes needed).
 */

export interface ExplorerGame {
  id: string;
  winner: 'white' | 'black' | null;
  white: { name: string; rating: number };
  black: { name: string; rating: number };
  year?: number;
  month?: string;
  uci?: string; // move played from this position in that game
}

export interface ExplorerMove {
  uci: string;
  san: string;
  white: number;
  draws: number;
  black: number;
  averageRating?: number;
}

export interface ExplorerResult {
  white: number;
  draws: number;
  black: number;
  moves: ExplorerMove[];
  topGames: ExplorerGame[];
  recentGames?: ExplorerGame[];
  opening?: { eco: string; name: string } | null;
}

export type Db = 'masters' | 'lichess';

export class ExplorerAuthError extends Error {}

const cache = new Map<string, ExplorerResult>();

export const total = (r: Pick<ExplorerResult, 'white' | 'draws' | 'black'>) => r.white + r.draws + r.black;

export async function queryExplorer(db: Db, fen: string, token: string, fetchFn: typeof fetch = fetch): Promise<ExplorerResult> {
  const params = new URLSearchParams({ fen, topGames: '8', moves: '8' });
  if (db === 'lichess') {
    params.set('recentGames', '4');
    params.set('speeds', 'blitz,rapid,classical');
  }
  const url = `https://explorer.lichess.ovh/${db}?${params}`;
  const cached = cache.get(url);
  if (cached) return cached;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetchFn(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (res.status === 401 || res.status === 403) {
      throw new ExplorerAuthError('Lichess needs a personal API token to use its opening explorer.');
    }
    if (res.status === 429) {
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      continue;
    }
    if (!res.ok) throw new Error(`Explorer error ${res.status}`);
    const data = (await res.json()) as ExplorerResult;
    cache.set(url, data);
    return data;
  }
  throw new Error('The Lichess explorer is rate-limiting requests; try again in a minute.');
}

export interface HistoryMatch {
  db: Db;
  /** index into game.fens of the deepest position found in this database */
  fenIndex: number;
  result: ExplorerResult;
}

/**
 * Walks forward through the game and returns the deepest position that still has
 * games in each database, plus the explorer data for every position on the way.
 */
export async function findHistoricalMatches(
  fens: string[],
  token: string,
  onProgress: (msg: string) => void = () => {},
  fetchFn: typeof fetch = fetch,
): Promise<{ masters: HistoryMatch | null; lichess: HistoryMatch | null; perPosition: Map<number, { masters?: ExplorerResult; lichess?: ExplorerResult }> }> {
  const perPosition = new Map<number, { masters?: ExplorerResult; lichess?: ExplorerResult }>();
  const out: { masters: HistoryMatch | null; lichess: HistoryMatch | null } = { masters: null, lichess: null };
  const limits: Record<Db, number> = { masters: 40, lichess: 50 };
  for (const db of ['masters', 'lichess'] as Db[]) {
    // the lichess database is huge, so start it where masters left off
    const start = db === 'lichess' && out.masters ? out.masters.fenIndex : 0;
    for (let i = start; i < Math.min(fens.length, limits[db]); i++) {
      onProgress(`Searching ${db === 'masters' ? 'master games' : 'Lichess games'} — move ${Math.ceil(i / 2) || 1}…`);
      const r = await queryExplorer(db, fens[i], token, fetchFn);
      const entry = perPosition.get(i) ?? {};
      entry[db] = r;
      perPosition.set(i, entry);
      if (total(r) === 0) break;
      out[db] = { db, fenIndex: i, result: r };
    }
  }
  // positions before the lichess search started still get lichess data if we have it
  return { ...out, perPosition };
}
