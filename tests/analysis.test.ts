import { describe, it, expect } from 'vitest';
import { winPctFromCp, moveAccuracy, classifyMove, buildReview, isSacrifice, terminalEval, type PositionEval } from '../src/analysis';
import { buildCoachReport, commentOnMove, forkTargets } from '../src/coach';
import { parsePgn } from '../src/importer';
import { lookupOpening } from '../src/openings';
import { parseInfo } from '../src/engine';

const base = { drop: 0, winBefore: 50, winAfter: 50, isBest: false, isBook: false, legalMoves: 20, secondGap: null, sacrifice: false, opponentJustErred: false };

describe('win chances', () => {
  it('is symmetric and 50% at equality', () => {
    expect(winPctFromCp(0)).toBe(50);
    expect(winPctFromCp(300) + winPctFromCp(-300)).toBeCloseTo(100);
    expect(winPctFromCp(300)).toBeGreaterThan(70);
  });
  it('accuracy decreases with win-chance loss', () => {
    expect(moveAccuracy(0)).toBe(100);
    expect(moveAccuracy(10)).toBeLessThan(moveAccuracy(2));
    expect(moveAccuracy(80)).toBeLessThan(5);
  });
});

describe('classifyMove', () => {
  it('uses the win-chance thresholds', () => {
    expect(classifyMove({ ...base, drop: 35 })).toBe('blunder');
    expect(classifyMove({ ...base, drop: 22 })).toBe('mistake');
    expect(classifyMove({ ...base, drop: 12 })).toBe('inaccuracy');
    expect(classifyMove({ ...base, drop: 0, isBest: true })).toBe('best');
    expect(classifyMove({ ...base, drop: 2 })).toBe('excellent');
    expect(classifyMove({ ...base, drop: 6 })).toBe('good');
  });
  it('spots forced, book, great and missed chances', () => {
    expect(classifyMove({ ...base, legalMoves: 1, drop: 40 })).toBe('forced');
    expect(classifyMove({ ...base, isBook: true, drop: 4 })).toBe('book');
    expect(classifyMove({ ...base, isBest: true, secondGap: 25, winAfter: 60 })).toBe('great');
    expect(classifyMove({ ...base, drop: 15, opponentJustErred: true, winBefore: 80, winAfter: 65 })).toBe('miss');
  });
});

describe('board helpers', () => {
  it('finds openings', () => {
    const g = parsePgn('1. e4 e5 2. Nf3 Nf6 *');
    expect(lookupOpening(g.fens[4])?.name).toMatch(/Petrov/);
  });
  it('detects a piece sacrifice', () => {
    // Bxf7+ in the Italian, defended only by the king: bishop for a pawn
    expect(isSacrifice('r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 2 3', 'c4f7')).toBe(true);
    expect(isSacrifice('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'g1f3')).toBe(false);
  });
  it('detects a knight fork', () => {
    // Nc7+ forks king e8 and rook a8
    const t = forkTargets('r3k3/2N5/8/8/8/8/8/4K3 b - - 0 1', 'c7');
    expect(t.map((x) => x.type).sort()).toEqual(['k', 'r']);
  });
  it('recognises checkmate', () => {
    const mated = terminalEval('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3');
    expect(mated?.terminal).toBe('checkmate');
    expect(mated?.mate).toBeLessThan(0);
  });
  it('parses UCI info lines from the side to move', () => {
    const l = parseInfo('info depth 12 seldepth 18 multipv 2 score cp 35 nodes 1 pv e7e5 g1f3', false);
    expect(l).toEqual({ multipv: 2, line: { cp: -35, mate: null, pv: ['e7e5', 'g1f3'], depth: 12 } });
  });
});

describe('review + coaching', () => {
  // 1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6?? 4. Qxf7#  — synthetic engine evals
  const g = parsePgn('[White "W"]\n[Black "B"]\n\n1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0');
  const ev = (cp: number | null, mate: number | null, best: string | null, pv: string[] = []): PositionEval => ({ cp, mate, best, pv: best ? [best, ...pv] : pv });
  const evals: PositionEval[] = [
    ev(30, null, 'e2e4'), ev(30, null, 'e7e5'), ev(30, null, 'g1f3'), ev(0, null, 'b8c6'),
    ev(10, null, 'f1c4'), ev(20, null, 'g7g6'), ev(null, 1, 'h5f7'), terminalEval(g.fens[7])!,
  ];
  const review = buildReview(g, evals);

  it('classifies the blunder and the mating move', () => {
    const nf6 = review.moves[5];
    expect(nf6.san).toBe('Nf6');
    expect(nf6.classification).toBe('blunder');
    expect(review.moves[6].classification).toMatch(/best|great/);
    expect(review.moves[0].classification).toBe('book');
    expect(review.opening).not.toBeNull();
  });
  it('explains the blunder as allowing mate', () => {
    const c = commentOnMove(review.moves[5]);
    expect(c.motifs).toContain('allowed-mate');
    expect(c.text).toMatch(/checkmate in 1/);
    expect(c.text).toMatch(/g6/);
  });
  it('builds takeaways and key moments', () => {
    const rep = buildCoachReport(review);
    expect(rep.keyMoments[0]).toBe(5);
    expect(rep.takeaways.b.some((t) => /King safety/.test(t.title))).toBe(true);
    expect(rep.headline).toMatch(/Nf6/);
    expect(review.white.accuracy).toBeGreaterThan(review.black.accuracy);
  });
});
