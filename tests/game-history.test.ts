import { describe, it, expect, beforeEach } from 'vitest';
import { parsePgn } from '../src/importer';
import { buildReview, type PositionEval } from '../src/analysis';
import { makeEntry, saveGame, listGames, getGame, removeGame, clearGames, MAX_GAMES, HISTORY_KEY } from '../src/game-history';

class MemStorage implements Storage {
  data = new Map<string, string>();
  limit = Infinity;
  get length() { return this.data.size; }
  clear() { this.data.clear(); }
  getItem(k: string) { return this.data.get(k) ?? null; }
  key(i: number) { return [...this.data.keys()][i] ?? null; }
  removeItem(k: string) { this.data.delete(k); }
  setItem(k: string, v: string) {
    if (v.length > this.limit) throw new DOMException('full', 'QuotaExceededError');
    this.data.set(k, v);
  }
}

const PGN = '[White "Alice"]\n[Black "Bob"]\n[Result "1-0"]\n[Date "2026.12.17"]\n\n1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0';
const evalsFor = (n: number): PositionEval[] =>
  Array.from({ length: n }, (_, i) => ({ cp: i * 10, mate: null, best: 'e2e4', pv: Array(20).fill('e2e4'), second: { cp: 0, mate: null, pv: Array(20).fill('d2d4'), depth: 14 } }));

function entry(pgn = PGN, now = 1) {
  const game = parsePgn(pgn);
  const evals = evalsFor(game.fens.length);
  return makeEntry(game, evals, buildReview(game, evals), 14, now);
}

describe('game history', () => {
  let s: MemStorage;
  beforeEach(() => (s = new MemStorage()));

  it('saves a review summary with trimmed engine lines', () => {
    const e = entry();
    expect(e).toMatchObject({ white: 'Alice', black: 'Bob', result: '1-0', date: '2026.12.17', depth: 14 });
    expect(e.evals[0].pv.length).toBe(8);
    expect(e.evals[0].second!.pv.length).toBe(8);
    saveGame(e, s);
    expect(getGame(e.id, s)?.pgn).toBe(e.pgn);
  });

  it('rebuilds the same review from the saved entry', () => {
    const game = parsePgn(PGN);
    const evals = evalsFor(game.fens.length);
    const e = makeEntry(game, evals, buildReview(game, evals), 14);
    const again = buildReview(parsePgn(e.pgn), e.evals);
    expect(again.white.accuracy).toBeCloseTo(e.accuracy.w);
    expect(again.moves.map((m) => m.classification)).toEqual(buildReview(game, evals).moves.map((m) => m.classification));
  });

  it('puts the newest first and replaces a re-reviewed game', () => {
    const other = entry(PGN.replace('Bob', 'Carol'), 2);
    saveGame(entry(PGN, 1), s);
    saveGame(other, s);
    saveGame(entry(PGN, 3), s);
    expect(listGames(s).map((g) => g.black)).toEqual(['Bob', 'Carol']);
  });

  it(`keeps at most ${MAX_GAMES} games`, () => {
    for (let i = 0; i < MAX_GAMES + 5; i++) saveGame(entry(PGN.replace('Bob', `Bob${i}`), i), s);
    const list = listGames(s);
    expect(list.length).toBe(MAX_GAMES);
    expect(list[0].black).toBe(`Bob${MAX_GAMES + 4}`);
  });

  it('drops the oldest games when storage is full', () => {
    const one = JSON.stringify([entry()]).length;
    s.limit = one * 2.5;
    for (let i = 0; i < 4; i++) saveGame(entry(PGN.replace('Bob', `Bob${i}`), i), s);
    expect(listGames(s).map((g) => g.black)).toEqual(['Bob3', 'Bob2']);
  });

  it('deletes one game or all, and ignores corrupt data', () => {
    const a = entry();
    saveGame(a, s);
    removeGame(a.id, s);
    expect(listGames(s)).toEqual([]);
    saveGame(a, s);
    clearGames(s);
    expect(s.getItem(HISTORY_KEY)).toBeNull();
    s.setItem(HISTORY_KEY, '{not json');
    expect(listGames(s)).toEqual([]);
  });
});
