import { Chess, type Square } from 'chess.js';
import { PIECE_NAME, PIECE_VALUE, type GameReview, type MoveReview, type Phase } from './analysis';

export type Motif =
  | 'allowed-mate' | 'missed-mate' | 'hung-piece' | 'missed-capture' | 'allowed-fork'
  | 'missed-fork' | 'bad-trade' | 'missed-check-tactic' | 'time-trouble' | 'positional';

export interface MoveComment {
  ply: number;
  motifs: Motif[];
  text: string;
}

export interface Takeaway {
  title: string;
  detail: string;
}

export interface CoachReport {
  comments: Map<number, MoveComment>;
  headline: string;
  takeaways: Record<'w' | 'b', Takeaway[]>;
  keyMoments: number[]; // plies, biggest swings first
  openingNote: string;
}

const pct = (n: number) => `${Math.round(n)}%`;

function playMove(fen: string, uciOrSan: string) {
  const chess = new Chess(fen);
  try {
    const m = /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uciOrSan)
      ? chess.move({ from: uciOrSan.slice(0, 2), to: uciOrSan.slice(2, 4), promotion: uciOrSan[4] })
      : chess.move(uciOrSan);
    return { chess, move: m };
  } catch {
    return null;
  }
}

/** Pieces worth at least a minor piece (or the king) that the piece on `sq` attacks. */
export function forkTargets(fen: string, sq: Square): { square: Square; type: string }[] {
  const chess = new Chess(fen);
  const piece = chess.get(sq);
  if (!piece) return [];
  const enemy = piece.color === 'w' ? 'b' : 'w';
  const targets: { square: Square; type: string }[] = [];
  for (const row of chess.board()) {
    for (const cell of row) {
      if (!cell || cell.color !== enemy) continue;
      const attackers = chess.attackers(cell.square, piece.color);
      if (!attackers.includes(sq)) continue;
      const v = PIECE_VALUE[cell.type];
      const defended = chess.attackers(cell.square, enemy).length > 0;
      // count it if it's the king, worth more than the attacker, or simply loose
      if (cell.type === 'k' || v > PIECE_VALUE[piece.type] || (!defended && v >= 3)) {
        targets.push({ square: cell.square, type: cell.type });
      }
    }
  }
  return targets;
}

function describeFork(fen: string, uci: string): string | null {
  const played = playMove(fen, uci);
  if (!played) return null;
  const targets = forkTargets(played.chess.fen(), played.move.to);
  if (targets.length < 2) return null;
  const names = targets.map((t) => `${PIECE_NAME[t.type]} on ${t.square}`);
  return `${PIECE_NAME[played.move.piece]} on ${played.move.to} attacks the ${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

function mateIn(ev: { mate: number | null }, forWhite: boolean): number | null {
  if (ev.mate === null || ev.mate === undefined) return null;
  if (forWhite ? ev.mate > 0 : ev.mate < 0) return Math.abs(ev.mate);
  return null;
}

/** Explains a single move in plain language. */
export function commentOnMove(m: MoveReview, prev?: MoveReview): MoveComment {
  const motifs: Motif[] = [];
  const parts: string[] = [];
  const mover = m.color === 'w';
  const better = m.bestSan && m.bestSan !== m.san ? m.bestSan : null;
  const line = (sans: string[]) => sans.slice(0, 5).join(' ');

  switch (m.classification) {
    case 'book':
      return { ply: m.ply, motifs, text: m.opening ? `Book move — ${m.opening.name}.` : 'Book move.' };
    case 'forced':
      return { ply: m.ply, motifs, text: 'The only legal move.' };
    case 'brilliant':
      return { ply: m.ply, motifs, text: `Brilliant! ${m.san} gives up material, but the engine agrees it's the strongest continuation (${line(m.bestLineSan)}).` };
    case 'great':
      return { ply: m.ply, motifs, text: `Great move — ${m.san} was the only move that kept the position (${pct(m.winAfter)} win chance). Every alternative was clearly worse.` };
    case 'best':
      return { ply: m.ply, motifs, text: prev && ['mistake', 'blunder'].includes(prev.classification)
        ? `Best move — you punished your opponent's error with ${m.san}.`
        : `Best move.` };
    case 'excellent':
      return { ply: m.ply, motifs, text: `Excellent — nearly as good as the engine's ${m.bestSan}.` };
    case 'good':
      return { ply: m.ply, motifs, text: `Good move. ${better ? `Slightly more precise was ${better}.` : ''}`.trim() };
  }

  // --- inaccuracy / mistake / miss / blunder: find out *why* ---
  const allowedMate = mateIn(m.evalAfter, !mover);
  const hadMate = mateIn(m.evalBefore, mover);
  const nowMate = mateIn(m.evalAfter, mover);

  if (hadMate !== null && (nowMate === null || nowMate > hadMate + 2)) {
    motifs.push('missed-mate');
    parts.push(`You had checkmate in ${hadMate}: ${line(m.bestLineSan)}.`);
  }
  if (allowedMate !== null) {
    motifs.push('allowed-mate');
    parts.push(`This allows checkmate in ${allowedMate}: ${line(m.replyLineSan)}.`);
  }

  // What does the opponent's best reply do?
  const reply = m.evalAfter.pv[0];
  if (allowedMate === null && reply) {
    const r = playMove(m.fenAfter, reply);
    if (r) {
      const forkText = describeFork(m.fenAfter, reply);
      if (r.move.captured && PIECE_VALUE[r.move.captured] >= 3) {
        const justMoved = r.move.to === m.uci.slice(2, 4);
        motifs.push('hung-piece');
        parts.push(justMoved
          ? `Your ${PIECE_NAME[r.move.captured]} on ${r.move.to} can be taken: ${line(m.replyLineSan)}.`
          : `This leaves your ${PIECE_NAME[r.move.captured]} on ${r.move.to} unprotected — your opponent can win it with ${r.move.san}.`);
      } else if (forkText) {
        motifs.push('allowed-fork');
        parts.push(`It allows a fork: after ${r.move.san} the ${forkText}.`);
      } else if (r.move.san.includes('+') && m.drop >= 20) {
        motifs.push('missed-check-tactic');
        parts.push(`It allows a strong check, ${r.move.san}, starting ${line(m.replyLineSan)}.`);
      }
    }
  }

  // What did the player miss?
  if (better && hadMate === null && m.bestUci) {
    const b = playMove(m.fenBefore, m.bestUci);
    const playedMove = playMove(m.fenBefore, m.uci);
    if (b) {
      const forkText = describeFork(m.fenBefore, m.bestUci);
      const playedCapture = playedMove?.move.captured ? PIECE_VALUE[playedMove.move.captured] : 0;
      if (b.move.captured && PIECE_VALUE[b.move.captured] >= 3 && PIECE_VALUE[b.move.captured] > playedCapture) {
        motifs.push('missed-capture');
        parts.push(`You could have won a ${PIECE_NAME[b.move.captured]} with ${better}.`);
      } else if (forkText) {
        motifs.push('missed-fork');
        parts.push(`You missed a fork: ${better} — the ${forkText}.`);
      }
    }
    // giving up material in an unfavourable trade
    if (playedMove?.move.captured && !motifs.includes('hung-piece')) {
      const r = m.evalAfter.pv[0] ? playMove(m.fenAfter, m.evalAfter.pv[0]) : null;
      if (r?.move.captured && r.move.to === playedMove.move.to
        && PIECE_VALUE[r.move.captured] > PIECE_VALUE[playedMove.move.captured] + 1) {
        motifs.push('bad-trade');
        parts.push(`Taking on ${playedMove.move.to} loses the exchange of material: your ${PIECE_NAME[r.move.captured]} is recaptured for a ${PIECE_NAME[playedMove.move.captured]}.`);
      }
    }
  }

  if (m.timeSpent !== null && m.clock !== null && m.clock < 30 && m.drop >= 20) {
    motifs.push('time-trouble');
    parts.push(`You had only ${Math.round(m.clock)}s left — time pressure likely played a part.`);
  }

  if (parts.length === 0) {
    motifs.push('positional');
    parts.push(better
      ? `${better} was stronger (${line(m.bestLineSan)}).`
      : `This makes your position harder to play.`);
  } else if (better && !parts.some((p) => p.includes(better))) {
    parts.push(`Best was ${better} (${line(m.bestLineSan)}).`);
  }

  const swing = `Win chance ${pct(m.winBefore)} → ${pct(m.winAfter)}.`;
  const missNote = m.classification === 'miss' ? ' Your opponent had just slipped up, and this let them off the hook.' : '';
  return { ply: m.ply, motifs, text: `${parts.join(' ')} ${swing}${missNote}` };
}

const PHASE_LABEL: Record<Phase, string> = { opening: 'opening', middlegame: 'middlegame', endgame: 'endgame' };

const MOTIF_ADVICE: Partial<Record<Motif, Takeaway>> = {
  'hung-piece': {
    title: 'Pieces left hanging',
    detail: 'Before every move, run a quick "blunder check": after my move, which of my pieces are attacked, and are they defended enough? Look at every capture and check your opponent could play.',
  },
  'allowed-mate': {
    title: 'King safety',
    detail: 'Some moves allowed a mating attack. When your king has few defenders or open lines around it, ask "what are all my opponent\'s checks?" before you commit.',
  },
  'missed-mate': {
    title: 'Missed checkmates',
    detail: 'You had a forced mate and didn\'t play it. When the enemy king is exposed, look at every check first — forcing moves before quiet moves.',
  },
  'missed-capture': {
    title: 'Free material left on the board',
    detail: 'Your opponent left material en prise and you didn\'t take it. Each turn, scan for anything they just left undefended — especially the piece they last moved.',
  },
  'allowed-fork': {
    title: 'Forks',
    detail: 'Knights and pawns fork pieces that stand on the same colour or a knight\'s hop apart. Watch for unprotected pieces and pieces lined up with your king.',
  },
  'missed-fork': {
    title: 'Missed tactics',
    detail: 'There were double attacks available. Look for moves that attack two things at once — especially with checks.',
  },
  'bad-trade': {
    title: 'Counting trades',
    detail: 'Before capturing, count attackers and defenders on the square and compare piece values — a trade is only good if you come out ahead.',
  },
  'time-trouble': {
    title: 'Clock management',
    detail: 'Some errors came with very little time left. Play the opening faster by learning your lines, and save time for critical middlegame moments.',
  },
};

export function buildCoachReport(review: GameReview): CoachReport {
  const comments = new Map<number, MoveComment>();
  review.moves.forEach((m, i) => comments.set(m.ply, commentOnMove(m, review.moves[i - 1])));

  const keyMoments = [...review.moves]
    .filter((m) => m.drop >= 10)
    .sort((a, b) => b.drop - a.drop)
    .slice(0, 5)
    .map((m) => m.ply);

  const takeaways: Record<'w' | 'b', Takeaway[]> = { w: [], b: [] };
  for (const color of ['w', 'b'] as const) {
    const mine = review.moves.filter((m) => m.color === color);
    const summary = color === 'w' ? review.white : review.black;
    const list: Takeaway[] = [];

    // recurring motifs
    const motifCount = new Map<Motif, number>();
    for (const m of mine) for (const t of comments.get(m.ply)!.motifs) motifCount.set(t, (motifCount.get(t) ?? 0) + 1);
    const ranked = [...motifCount.entries()].filter(([k]) => MOTIF_ADVICE[k]).sort((a, b) => b[1] - a[1]);
    for (const [motif, n] of ranked.slice(0, 3)) {
      const adv = MOTIF_ADVICE[motif]!;
      list.push({ title: `${adv.title}${n > 1 ? ` (×${n})` : ''}`, detail: adv.detail });
    }

    // weakest phase
    const phases = Object.entries(summary.phaseAccuracy) as [Phase, number][];
    if (phases.length >= 2) {
      phases.sort((a, b) => a[1] - b[1]);
      const [worst, acc] = phases[0];
      const [best, bestAcc] = phases.at(-1)!;
      if (bestAcc - acc >= 8) {
        list.push({
          title: `Weakest phase: ${PHASE_LABEL[worst]}`,
          detail: `Your accuracy was ${Math.round(acc)}% in the ${PHASE_LABEL[worst]} versus ${Math.round(bestAcc)}% in the ${PHASE_LABEL[best]}. ${phaseTip(worst)}`,
        });
      }
    }

    // strengths
    const good = summary.counts.brilliant + summary.counts.great;
    if (good > 0) list.push({ title: 'Strong moments', detail: `You found ${good} great or brilliant move${good > 1 ? 's' : ''} — those are the moves where most alternatives lost ground.` });
    if (summary.counts.blunder === 0 && summary.counts.mistake === 0) {
      list.push(summary.counts.inaccuracy === 0
        ? { title: 'Clean game', detail: 'No inaccuracies, mistakes or blunders. To improve further, compare your "good" moves with the engine\'s first choice.' }
        : { title: 'Clean game', detail: 'No mistakes or blunders. To improve further, look at your inaccuracies and compare them with the engine\'s suggestions.' });
    }
    takeaways[color] = list;
  }

  const result = review.moves.length ? decisiveSummary(review) : '';
  return { comments, headline: result, takeaways, keyMoments, openingNote: openingNote(review) };
}

function phaseTip(p: Phase): string {
  switch (p) {
    case 'opening': return 'Focus on development, castling early and controlling the centre; study the main ideas of the openings you play.';
    case 'middlegame': return 'Slow down in complex positions: list candidate moves, check forcing moves first, and make a plan based on pawn structure.';
    case 'endgame': return 'Practise basic endgames (king activity, passed pawns, rook endings) — they come up in almost every game.';
  }
}

function openingNote(review: GameReview): string {
  if (!review.opening) return 'The game left known opening theory almost immediately.';
  const out = review.moves[review.lastBookPly + 1];
  const where = out
    ? ` The game left the book with ${out.moveNumber}${out.color === 'w' ? '.' : '...'} ${out.san} (${out.color === 'w' ? review.white.name : review.black.name}).`
    : '';
  return `${review.opening.eco} · ${review.opening.name}.${where}`;
}

function decisiveSummary(review: GameReview): string {
  const worst = [...review.moves].sort((a, b) => b.drop - a.drop)[0];
  if (!worst || worst.drop < 10) return 'A steady game without major swings.';
  const who = worst.color === 'w' ? review.white.name : review.black.name;
  return `The biggest turning point was ${worst.moveNumber}${worst.color === 'w' ? '.' : '...'} ${worst.san} by ${who}, swinging the win chance from ${pct(worst.winBefore)} to ${pct(worst.winAfter)}.`;
}
