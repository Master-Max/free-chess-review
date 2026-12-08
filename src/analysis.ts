import { Chess } from 'chess.js';
import type { EngineLine } from './engine';
import type { ParsedGame } from './importer';
import { lookupOpening, type OpeningInfo } from './openings';

export type Classification =
  | 'book' | 'brilliant' | 'great' | 'best' | 'excellent' | 'good'
  | 'inaccuracy' | 'mistake' | 'miss' | 'blunder' | 'forced';

export type Phase = 'opening' | 'middlegame' | 'endgame';

/** Engine evaluation of one position (scores from White's point of view). */
export interface PositionEval {
  cp: number | null;
  mate: number | null;
  best: string | null; // UCI
  pv: string[];
  /** second-best line, used to spot "only moves" */
  second?: EngineLine | null;
  terminal?: 'checkmate' | 'draw';
}

export interface MoveReview {
  ply: number; // 0-based index into game.sans
  moveNumber: number;
  color: 'w' | 'b';
  san: string;
  uci: string;
  fenBefore: string;
  fenAfter: string;
  /** White's win chance (0-100) after the move */
  whiteWinAfter: number;
  /** mover's win chance before / after */
  winBefore: number;
  winAfter: number;
  drop: number;
  accuracy: number;
  classification: Classification;
  phase: Phase;
  bestSan: string | null;
  bestUci: string | null;
  bestLineSan: string[];
  /** engine's reply line after the played move, in SAN */
  replyLineSan: string[];
  evalBefore: PositionEval;
  evalAfter: PositionEval;
  opening: OpeningInfo | null;
  clock: number | null;
  timeSpent: number | null;
}

export interface PlayerSummary {
  name: string;
  elo?: string;
  accuracy: number;
  counts: Record<Classification, number>;
  phaseAccuracy: Partial<Record<Phase, number>>;
}

export interface GameReview {
  moves: MoveReview[];
  /** White win chance for every position (index 0 = start) */
  whiteWin: number[];
  white: PlayerSummary;
  black: PlayerSummary;
  opening: OpeningInfo | null;
  /** ply index (into moves) of the last book move, -1 if none */
  lastBookPly: number;
}

// ---------------------------------------------------------------------------
// Win chances & accuracy (the same curves Lichess publishes)

export function winPctFromCp(cp: number): number {
  const c = Math.max(-1000, Math.min(1000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
}

export function whiteWinPct(ev: Pick<PositionEval, 'cp' | 'mate'>): number {
  if (ev.mate !== null && ev.mate !== undefined) {
    if (ev.mate > 0) return 100;
    if (ev.mate < 0) return 0;
  }
  return winPctFromCp(ev.cp ?? 0);
}

export function moveAccuracy(winDrop: number): number {
  const raw = 103.1668 * Math.exp(-0.04354 * Math.max(0, winDrop)) - 3.1669 + 1;
  return Math.max(0, Math.min(100, raw));
}

/** Lichess-style game accuracy: mean of a volatility-weighted mean and a harmonic mean. */
export function gameAccuracy(accs: number[], winsForWindows: number[]): number {
  if (accs.length === 0) return 0;
  const window = Math.max(2, Math.min(8, Math.floor(winsForWindows.length / 10)));
  const weights = accs.map((_, i) => {
    const start = Math.max(0, i + 1 - window);
    const slice = winsForWindows.slice(start, Math.max(start + 2, i + 2));
    const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
    const sd = Math.sqrt(slice.reduce((a, b) => a + (b - mean) ** 2, 0) / slice.length);
    return Math.max(0.5, Math.min(12, sd));
  });
  const wsum = weights.reduce((a, b) => a + b, 0);
  const weighted = accs.reduce((a, acc, i) => a + acc * weights[i], 0) / wsum;
  const harmonic = accs.length / accs.reduce((a, acc) => a + 1 / Math.max(acc, 1), 0);
  return (weighted + harmonic) / 2;
}

// ---------------------------------------------------------------------------
// Board helpers

export const PIECE_VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
export const PIECE_NAME: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

export function nonPawnMaterial(fen: string): number {
  const board = fen.split(' ')[0];
  let total = 0;
  for (const ch of board) {
    const v = PIECE_VALUE[ch.toLowerCase()];
    if (v && ch.toLowerCase() !== 'p') total += v;
  }
  return total;
}

export function uciLineToSan(fen: string, uci: string[], max = 8): string[] {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (const u of uci.slice(0, max)) {
    try {
      const m = chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
      out.push(m.san);
    } catch {
      break;
    }
  }
  return out;
}

/** Was the played move a real material sacrifice (piece left en prise or traded down) that still worked? */
export function isSacrifice(fenBefore: string, uci: string): boolean {
  const chess = new Chess(fenBefore);
  const mover = chess.turn();
  let move;
  try {
    move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  } catch {
    return false;
  }
  const movedValue = PIECE_VALUE[move.promotion ?? move.piece];
  const captured = move.captured ? PIECE_VALUE[move.captured] : 0;
  if (movedValue < 3) return false;
  const opp = mover === 'w' ? 'b' : 'w';
  const attackers = chess.attackers(move.to, opp);
  if (attackers.length === 0) return false;
  const cheapest = Math.min(...attackers.map((sq) => PIECE_VALUE[chess.get(sq)!.type]));
  const defended = chess.attackers(move.to, mover).length > 0;
  const loss = defended ? movedValue - cheapest : movedValue;
  return loss - captured >= 2;
}

// ---------------------------------------------------------------------------
// Review

const THRESHOLDS = { inaccuracy: 10, mistake: 20, blunder: 30 };

export function classifyMove(args: {
  drop: number;
  winBefore: number;
  winAfter: number;
  isBest: boolean;
  isBook: boolean;
  legalMoves: number;
  secondGap: number | null; // mover's win% gap between best and second-best move
  sacrifice: boolean;
  opponentJustErred: boolean;
}): Classification {
  const { drop, winBefore, winAfter, isBest, isBook, legalMoves, secondGap, sacrifice, opponentJustErred } = args;
  if (legalMoves === 1) return 'forced';
  if (isBook && drop < THRESHOLDS.inaccuracy) return 'book';
  if (drop >= THRESHOLDS.blunder) return 'blunder';
  if (drop >= THRESHOLDS.inaccuracy && opponentJustErred && winBefore >= 60 && winAfter < winBefore - 10) return 'miss';
  if (drop >= THRESHOLDS.mistake) return 'mistake';
  if (drop >= THRESHOLDS.inaccuracy) return 'inaccuracy';
  if (sacrifice && drop < 3 && winAfter >= 50 && winBefore < 97) return 'brilliant';
  if (isBest && secondGap !== null && secondGap >= 15 && winAfter >= 40) return 'great';
  if (isBest || drop < 1) return 'best';
  if (drop < 3) return 'excellent';
  return 'good';
}

export function phaseOf(ply: number, fen: string, lastBookPly: number): Phase {
  if (nonPawnMaterial(fen) <= 26) return 'endgame';
  if (ply <= Math.min(30, Math.max(lastBookPly, 15))) return 'opening';
  return 'middlegame';
}

export function terminalEval(fen: string): PositionEval | null {
  const chess = new Chess(fen);
  if (chess.isCheckmate()) {
    // side to move is mated
    return { cp: null, mate: chess.turn() === 'w' ? -1 : 1, best: null, pv: [], terminal: 'checkmate' };
  }
  if (chess.isDraw() || chess.isStalemate()) return { cp: 0, mate: null, best: null, pv: [], terminal: 'draw' };
  return null;
}

/**
 * Builds the full review from a parsed game and one engine evaluation per position
 * (evals.length === game.fens.length).
 */
export function buildReview(game: ParsedGame, evals: PositionEval[]): GameReview {
  const whiteWin = evals.map((e) => whiteWinPct(e));

  // Opening book: the game is "in book" while it keeps reaching named opening positions
  // (gaps of up to two plies are allowed, since not every intermediate position has a name).
  let lastBookPly = -1;
  let opening: OpeningInfo | null = null;
  const openingAt: (OpeningInfo | null)[] = [];
  for (let i = 0; i < game.sans.length; i++) {
    const o = lookupOpening(game.fens[i + 1]);
    if (o && i - lastBookPly <= 3) {
      lastBookPly = i;
      opening = o;
    }
    openingAt.push(opening);
  }
  const moves: MoveReview[] = [];
  const startClock = initialClock(game);
  for (let i = 0; i < game.sans.length; i++) {
    const color = game.fens[i].split(' ')[1] as 'w' | 'b';
    const evBefore = evals[i];
    const evAfter = evals[i + 1];
    const wb = color === 'w' ? whiteWin[i] : 100 - whiteWin[i];
    const wa = color === 'w' ? whiteWin[i + 1] : 100 - whiteWin[i + 1];
    const drop = Math.max(0, wb - wa);
    const chess = new Chess(game.fens[i]);
    const legal = chess.moves().length;
    const isBest = evBefore.best === game.ucis[i];
    let secondGap: number | null = null;
    if (evBefore.second) {
      const s = whiteWinPct(evBefore.second);
      const sMover = color === 'w' ? s : 100 - s;
      secondGap = wb - sMover;
    }
    const prev = moves[i - 1];
    const cls = classifyMove({
      drop,
      winBefore: wb,
      winAfter: wa,
      isBest,
      isBook: i <= lastBookPly,
      legalMoves: legal,
      secondGap,
      sacrifice: isSacrifice(game.fens[i], game.ucis[i]),
      opponentJustErred: !!prev && ['mistake', 'blunder', 'miss'].includes(prev.classification),
    });
    const clock = game.clocks[i];
    const prevOwnClock = i >= 2 ? game.clocks[i - 2] : startClock;
    const timeSpent = clock !== null && prevOwnClock !== null ? Math.max(0, prevOwnClock - clock) : null;
    moves.push({
      ply: i,
      moveNumber: Number(game.fens[i].split(' ')[5]),
      color,
      san: game.sans[i],
      uci: game.ucis[i],
      fenBefore: game.fens[i],
      fenAfter: game.fens[i + 1],
      whiteWinAfter: whiteWin[i + 1],
      winBefore: wb,
      winAfter: wa,
      drop,
      accuracy: moveAccuracy(drop),
      classification: cls,
      phase: phaseOf(i, game.fens[i], lastBookPly),
      bestSan: evBefore.best ? uciLineToSan(game.fens[i], [evBefore.best], 1)[0] ?? null : null,
      bestUci: evBefore.best,
      bestLineSan: uciLineToSan(game.fens[i], evBefore.pv, 6),
      replyLineSan: uciLineToSan(game.fens[i + 1], evAfter.pv, 5),
      evalBefore: evBefore,
      evalAfter: evAfter,
      opening: openingAt[i],
      clock,
      timeSpent,
    });
  }
  const summarize = (color: 'w' | 'b'): PlayerSummary => {
    const mine = moves.filter((m) => m.color === color);
    const counts = Object.fromEntries(
      (['book', 'brilliant', 'great', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'miss', 'blunder', 'forced'] as Classification[])
        .map((c) => [c, mine.filter((m) => m.classification === c).length]),
    ) as Record<Classification, number>;
    const winsMover = whiteWin.map((w) => (color === 'w' ? w : 100 - w));
    const scored = mine.filter((m) => m.classification !== 'forced');
    const accuracy = gameAccuracy(scored.map((m) => m.accuracy), winsMover);
    const phaseAccuracy: Partial<Record<Phase, number>> = {};
    for (const ph of ['opening', 'middlegame', 'endgame'] as Phase[]) {
      const ms = scored.filter((m) => m.phase === ph);
      if (ms.length >= 2) phaseAccuracy[ph] = ms.reduce((a, m) => a + m.accuracy, 0) / ms.length;
    }
    const tag = color === 'w' ? 'White' : 'Black';
    return { name: game.headers[tag] ?? tag, elo: game.headers[`${tag}Elo`], accuracy, counts, phaseAccuracy };
  };

  return { moves, whiteWin, white: summarize('w'), black: summarize('b'), opening, lastBookPly };
}

function initialClock(game: ParsedGame): number | null {
  const tc = game.headers['TimeControl'];
  if (!tc) return null;
  const base = Number(tc.split('+')[0]);
  return Number.isFinite(base) && base > 0 ? base : null;
}
