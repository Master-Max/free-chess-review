import { describe, it, expect, vi } from 'vitest';
import { classifyInput, parsePgn, fetchChessComGame, importGame, NeedChessComUsernameError } from '../src/importer';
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
  it('reads the bare /game/{id} link chess.com shares now', () => {
    expect(classifyInput('https://www.chess.com/game/189082619284')).toEqual({ kind: 'chesscom', gameType: null, gameId: '189082619284', usernames: [] });
    expect(classifyInput('  https://chess.com/game/189082619284?move=12  ')).toMatchObject({ kind: 'chesscom', gameId: '189082619284' });
  });
  it('reads other chess.com link shapes', () => {
    expect(classifyInput('https://www.chess.com/daily/game/555666')).toMatchObject({ gameType: 'daily', gameId: '555666' });
    expect(classifyInput('https://www.chess.com/analysis/game/live/123456789?tab=review')).toMatchObject({ gameType: 'live', gameId: '123456789' });
    expect(classifyInput('https://www.chess.com/live#g=1234567')).toMatchObject({ gameType: 'live', gameId: '1234567' });
    expect(classifyInput('https://www.chess.com/member/hikaru').kind).toBe('unknown');
  });
  it('picks up ?username= from a link', () => {
    expect(classifyInput('https://www.chess.com/game/live/123456?username=MerksTheMild')).toMatchObject({ usernames: ['MerksTheMild'] });
    expect(classifyInput('Alice vs Bob - https://www.chess.com/game/live/123456?username=bob')).toMatchObject({ usernames: ['Alice', 'Bob'] });
  });
  it('does not mistake lichess tool pages for games', () => {
    expect(classifyInput('https://lichess.org/analysis').kind).toBe('unknown');
    expect(classifyInput('https://lichess.org/training').kind).toBe('unknown');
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

describe('chess.com share text with a broken id', () => {
  it('joins an id split by a space', () => {
    const r = classifyInput('Check out this #chess game: Queenie_weeNie_bobiniE vs Peterrrparkerrr - https://www.chess.com/game/1900 53385574');
    expect(r).toEqual({ kind: 'chesscom', gameType: null, gameId: '190053385574', usernames: ['Queenie_weeNie_bobiniE', 'Peterrrparkerrr'] });
  });
  it('still reads a normal id', () => {
    const r = classifyInput('https://www.chess.com/game/live/190053385574?move=3');
    expect(r).toMatchObject({ kind: 'chesscom', gameId: '190053385574' });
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
  it('skips a month that never answers instead of hanging', async () => {
    const fetchFn = vi.fn((url: string) => {
      if (url.endsWith('/games/archives')) return Promise.resolve(new Response(JSON.stringify({ archives: ['https://api.chess.com/pub/player/a/games/2026/11', 'https://api.chess.com/pub/player/a/games/2026/12'] })));
      if (url.endsWith('2026/12')) return new Promise<Response>(() => {}); // hangs forever
      return Promise.resolve(new Response(JSON.stringify({ games: [{ url: 'https://www.chess.com/game/live/42', pgn: '1. e4 *' }] })));
    });
    const pgn = await fetchChessComGame('42', ['A'], () => {}, fetchFn as unknown as typeof fetch, 50);
    expect(pgn).toBe('1. e4 *');
  });
  it('says chess.com is not responding when every request hangs', async () => {
    const fetchFn = vi.fn(() => new Promise<Response>(() => {}));
    await expect(fetchChessComGame('42', ['A'], () => {}, fetchFn as unknown as typeof fetch, 50)).rejects.toThrow(/isn't answering/);
    expect(fetchFn).toHaveBeenCalledTimes(1); // one failed archives list per user, no month crawl
  });
  it('gives up after two failed months in a row instead of trying all 24', async () => {
    const fetchFn = vi.fn(async (url: string) => {
      if (url.endsWith('/games/archives')) return new Response(JSON.stringify({ archives: Array.from({ length: 12 }, (_, i) => `https://api.chess.com/pub/player/a/games/2026/${String(i + 1).padStart(2, '0')}`) }));
      return new Response('Blocked', { status: 403 });
    });
    await expect(fetchChessComGame('42', ['A', 'B'], () => {}, fetchFn as unknown as typeof fetch)).rejects.toThrow(/isn't answering/);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });
  it('asks for a username when there is none', async () => {
    await expect(fetchChessComGame('42', ['', ' '])).rejects.toBeInstanceOf(NeedChessComUsernameError);
  });
  it('says so when the username does not exist', async () => {
    const fetchFn = vi.fn(async () => new Response('{}', { status: 404 }));
    await expect(fetchChessComGame('42', ['nobody'], () => {}, fetchFn as unknown as typeof fetch)).rejects.toThrow(/no player called nobody/);
  });
  it('finds a bare-link game through the saved username', async () => {
    const urls: string[] = [];
    const fetchFn = vi.fn(async (url: string) => {
      urls.push(url);
      if (url.endsWith('/games/archives')) return new Response(JSON.stringify({ archives: ['https://api.chess.com/pub/player/merksthemild/games/2026/12'] }));
      return new Response(JSON.stringify({ games: [{ url: 'https://www.chess.com/game/live/189082619284', pgn: '[White "a"]\n\n1. e4 e5 *' }] }));
    });
    vi.stubGlobal('fetch', fetchFn);
    try {
      const g = await importGame('https://www.chess.com/game/189082619284', undefined, { chessComUsername: 'MerksTheMild' });
      expect(g.sans).toEqual(['e4', 'e5']);
      expect(urls[0]).toBe('https://api.chess.com/pub/player/merksthemild/games/archives');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
