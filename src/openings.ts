import eco from './data/eco.json';

export interface OpeningInfo {
  eco: string;
  name: string;
}

const table = eco as unknown as Record<string, [string, string, number]>;

/** Position key: board, side to move, castling, en passant (ignores move counters). */
export function positionKey(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ');
}

export function lookupOpening(fen: string): OpeningInfo | null {
  const hit = table[positionKey(fen)] ?? table[positionKey(fen).replace(/ [a-h][36]$/, ' -')];
  return hit ? { eco: hit[0], name: hit[1] } : null;
}
