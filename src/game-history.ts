import type { PositionEval, GameReview } from './analysis';
import type { ParsedGame } from './importer';

/**
 * Reviewed games kept in this browser's localStorage, newest first.
 * Each entry stores the PGN plus the engine evaluations, so reopening a game
 * rebuilds the full review instantly without running Stockfish again.
 */
export interface SavedGame {
  id: string;
  savedAt: number; // ms since epoch
  depth: number;
  pgn: string;
  evals: PositionEval[];
  white: string;
  black: string;
  whiteElo?: string;
  blackElo?: string;
  result: string;
  date?: string; // the PGN's Date header, e.g. 2026.12.17
  opening?: string;
  accuracy: { w: number; b: number };
}

export const HISTORY_KEY = 'gameHistory';
export const MAX_GAMES = 50;
const PV_KEEP = 8; // the review uses at most 6 moves of each engine line

/** Stable id for a game: the same PGN replaces its earlier entry instead of adding a duplicate. */
export function gameId(pgn: string): string {
  let h = 5381;
  for (let i = 0; i < pgn.length; i++) h = ((h << 5) + h + pgn.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36) + pgn.length.toString(36);
}

const trimEval = (e: PositionEval): PositionEval => ({
  ...e,
  pv: e.pv.slice(0, PV_KEEP),
  second: e.second ? { ...e.second, pv: e.second.pv.slice(0, PV_KEEP) } : e.second,
});

export function makeEntry(game: ParsedGame, evals: PositionEval[], review: GameReview, depth: number, now = Date.now()): SavedGame {
  const h = game.headers;
  const date = h['Date'] && !h['Date'].includes('?') ? h['Date'] : undefined;
  return {
    id: gameId(game.pgn),
    savedAt: now,
    depth,
    pgn: game.pgn,
    evals: evals.map(trimEval),
    white: review.white.name,
    black: review.black.name,
    whiteElo: review.white.elo,
    blackElo: review.black.elo,
    result: h['Result'] ?? '*',
    date,
    opening: review.opening?.name,
    accuracy: { w: review.white.accuracy, b: review.black.accuracy },
  };
}

export function listGames(storage: Storage = localStorage): SavedGame[] {
  try {
    const raw = storage.getItem(HISTORY_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((g) => g && typeof g.pgn === 'string' && Array.isArray(g.evals)) : [];
  } catch {
    return [];
  }
}

function write(list: SavedGame[], storage: Storage): boolean {
  // If the browser's storage is full, drop the oldest games until it fits.
  for (let n = list.length; n > 0; n--) {
    try {
      storage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, n)));
      return true;
    } catch {
      /* quota exceeded: try with fewer games */
    }
  }
  return false;
}

/** Saves a game at the top of the list, replacing an earlier copy of the same game. */
export function saveGame(entry: SavedGame, storage: Storage = localStorage): boolean {
  const list = [entry, ...listGames(storage).filter((g) => g.id !== entry.id)].slice(0, MAX_GAMES);
  return write(list, storage);
}

export function getGame(id: string, storage: Storage = localStorage): SavedGame | undefined {
  return listGames(storage).find((g) => g.id === id);
}

export function removeGame(id: string, storage: Storage = localStorage) {
  write(listGames(storage).filter((g) => g.id !== id), storage) || storage.removeItem(HISTORY_KEY);
}

export function clearGames(storage: Storage = localStorage) {
  storage.removeItem(HISTORY_KEY);
}
