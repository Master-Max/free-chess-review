// Builds src/data/eco.json from the Lichess chess-openings TSVs (CC0): position key -> [eco, name, ply].
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { Chess } from 'chess.js';
const out = {};
for (const f of ['a', 'b', 'c', 'd', 'e']) {
  const lines = readFileSync(`data/eco/${f}.tsv`, 'utf8').trim().split('\n').slice(1);
  for (const line of lines) {
    const [eco, name, pgn] = line.split('\t');
    const chess = new Chess();
    chess.loadPgn(pgn);
    const key = chess.fen().split(' ').slice(0, 4).join(' ');
    const ply = chess.history().length;
    // prefer the shortest line that reaches a position (the "main" name)
    if (!out[key] || out[key][2] > ply) out[key] = [eco, name, ply];
  }
}
mkdirSync('src/data', { recursive: true });
writeFileSync('src/data/eco.json', JSON.stringify(out));
console.log(`eco.json: ${Object.keys(out).length} positions`);
