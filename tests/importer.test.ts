import { describe, it, expect, vi } from 'vitest';
import { classifyInput, parsePgn, fetchChessComGame } from '../src/importer';
import { SAMPLE_PGN } from '../src/sample';

describe('classifyInput', () => {
  it('reads a chess.com share message (old /live/game/ form)', () => {
    const r = classifyInput('Check out this #chess game: Omar_Zakii vs MerksTheMild - https://www.chess.com/live/game/189020742888');
    expect(r).toEqual({ kind: 'chesscom', gameType: 'live', gameId: '189020742888', usernames: ['Omar_Zakii', 'MerksTheMild'] });
  });
  it('reads a /game/live/ and /game/daily/ link', () => {
    expect(classifyInput('https://www.chess.com/game/live/123456')).toMatchObject({ kind: 'chesscom', gameId: '123456', usernames: [] });
    expect(classifyInput('https://www.chess.com/game/daily/987')).toMatchObject({ kind: 'chesscom', gameType: 'daily', gameId: '987' });
  });
  it('reads lichess links', () => {
    expect(classifyInput('https://lichess.org/abcdEFGH')).toEqual({ kind: 'lichess', gameId: 'abcdEFGH' });
    expect(classifyInput('https://lichess.org/abcdEFGH1234/black')).toEqual({ kind: 'lichess', gameId: 'abcdEFGH' });
  });
  it('treats a PGN with a chess.com Link header as PGN', () => {
    expect(classifyInput('[Link "https://www.chess.com/game/live/1"]\n\n1. e4 e5').kind).toBe('pgn');
    expect(classifyInput(SAMPLE_PGN).kind).toBe('pgn');
  });
});

describe('parsePgn', () => {
  it('parses the sample game (no blank line between headers and moves)', () => {
    const g = parsePgn(SAMPLE_PGN);
    expect(g.headers.White).toBe('Omar_Zakii');
    expect(g.sans.length).toBe(48);
    expect(g.fens.length).toBe(49);
    expect(g.ucis[0]).toBe('e2e4');
    expect(g.sans.at(-1)).toBe('Rd8');
  });
  it('reads clock comments', () => {
    const g = parsePgn('[TimeControl "180"]\n\n1. e4 {[%clk 0:02:59.9]} e5 {[%clk 0:02:58]} *');
    expect(g.clocks).toEqual([179.9, 178]);
  });
  it('rejects garbage', () => {
    expect(() => parsePgn('1. e4 e5 2. Ke3 Ke6 3. Qxh8')).toThrow();
  });
});

describe('fetchChessComGame', () => {
  it('finds the game in the player archives', async () => {
    const fetchFn = vi.fn(async (url: string) => {
      if (url.endsWith('/games/archives')) return new Response(JSON.stringify({ archives: ['https://api.chess.com/pub/player/a/games/2026/11', 'https://api.chess.com/pub/player/a/games/2026/12'] }));
      if (url.endsWith('2026/12')) return new Response(JSON.stringify({ games: [{ url: 'https://www.chess.com/game/live/42', pgn: '1. e4 *' }] }));
      return new Response(JSON.stringify({ games: [] }));
    });
    const pgn = await fetchChessComGame('42', ['A'], () => {}, fetchFn as unknown as typeof fetch);
    expect(pgn).toBe('1. e4 *');
    expect(fetchFn.mock.calls[0][0]).toBe('https://api.chess.com/pub/player/a/games/archives');
  });
  it('explains what to do with no usernames', async () => {
    await expect(fetchChessComGame('42', [])).rejects.toThrow(/PGN/);
  });
});
