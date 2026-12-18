import './style.css';
import './mobile.css';
import { importGame, parsePgn, classifyInput, NeedChessComUsernameError, type ParsedGame } from './importer';
import { Engine } from './engine';
import { buildReview, terminalEval, type GameReview, type PositionEval, type Classification } from './analysis';
import { buildCoachReport, type CoachReport } from './coach';
import { Board, CLASS_META } from './board';
import { setupPwa } from './pwa';
import { renderWinChart } from './chart';
import { findHistoricalMatches, ExplorerAuthError, total, type ExplorerGame, type ExplorerResult } from './explorer';
import { SAMPLE_PGN } from './sample';
import { listGames, saveGame, getGame, removeGame, clearGames, makeEntry, gameId } from './game-history';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Demo builds (VITE_DEMO=1) run in a sandbox that blocks requests to chess.com and Lichess. */
const DEMO = import.meta.env.VITE_DEMO === '1';
// Stockfish 10's asm.js build: one 1.6 MB script, small enough for public CDNs (the Stockfish 18 package is too big for jsDelivr).
const DEMO_ENGINE = [
  'https://cdn.jsdelivr.net/npm/stockfish.js@10.0.2/stockfish.js',
  'https://unpkg.com/stockfish.js@10.0.2/stockfish.js',
];
if (DEMO) {
  $('#demo-note').hidden = false;
  $('#token-field').hidden = true;
  $('#token-help').hidden = true;
}
setupPwa(DEMO);

const state: {
  game: ParsedGame | null;
  review: GameReview | null;
  coach: CoachReport | null;
  ply: number; // -1 = start position, else index of last move played
  board: Board;
  engine: Engine | null;
  running: boolean;
} = { game: null, review: null, coach: null, ply: -1, board: new Board($('#board')), engine: null, running: false };

// ---------------------------------------------------------------------------
// Settings

const tokenInput = $<HTMLInputElement>('#token');
const depthSelect = $<HTMLSelectElement>('#depth');
tokenInput.value = localStorage.getItem('lichessToken') ?? '';
depthSelect.value = localStorage.getItem('depth') ?? (DEMO ? '10' : '14');
tokenInput.addEventListener('change', () => {
  localStorage.setItem('lichessToken', tokenInput.value.trim());
  if (state.game && state.review) loadHistory();
});
depthSelect.addEventListener('change', () => localStorage.setItem('depth', depthSelect.value));
$('#settings-btn').addEventListener('click', () => {
  const s = $('#settings');
  s.hidden = !s.hidden;
  $('#settings-btn').setAttribute('aria-expanded', String(!s.hidden));
});

// ---------------------------------------------------------------------------
// Analysis pipeline

const status = (msg: string) => ($('#status').textContent = msg);
const progress = (frac: number | null) => {
  const p = $('.progress');
  p.hidden = frac === null;
  if (frac !== null) $<HTMLElement>('.progress .bar').style.width = `${Math.round(frac * 100)}%`;
};

// chess.com links don't name the players, so we ask once for the person's own
// chess.com username and look the game up in their archive.
const gameInput = $<HTMLTextAreaElement>('#game-input');
const ccUserField = $('#cc-user-field');
const ccUserInput = $<HTMLInputElement>('#cc-user');
ccUserInput.value = localStorage.getItem('chesscomUsername') ?? '';
ccUserInput.addEventListener('change', () => localStorage.setItem('chesscomUsername', ccUserInput.value.trim()));
ccUserInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
const syncChessComField = () => {
  if (DEMO) return;
  const input = classifyInput(gameInput.value);
  if (input.kind === 'chesscom' && input.usernames.length === 0) ccUserField.hidden = false;
};
gameInput.addEventListener('input', syncChessComField);
// Pasting a game link into an empty box starts the review straight away (handy on phones).
gameInput.addEventListener('paste', () => {
  const wasEmpty = gameInput.value.trim() === '';
  setTimeout(() => {
    syncChessComField();
    const input = classifyInput(gameInput.value);
    if (!wasEmpty || DEMO || (input.kind !== 'chesscom' && input.kind !== 'lichess')) return;
    if (input.kind === 'chesscom' && input.usernames.length === 0 && !ccUserInput.value.trim()) {
      status('Enter your chess.com username, then tap Review game.');
      ccUserInput.focus();
    } else {
      run();
    }
  });
});

$('#sample').addEventListener('click', () => {
  $<HTMLTextAreaElement>('#game-input').value = SAMPLE_PGN;
  run();
});
$('#analyze').addEventListener('click', run);

async function run() {
  if (state.running) return;
  const raw = gameInput.value;
  state.running = true;
  $<HTMLButtonElement>('#analyze').disabled = true;
  try {
    status('Reading game…');
    if (DEMO && /(chess\.com|lichess\.org)\//i.test(raw) && !/^\s*\[|^\s*1\./m.test(raw)) {
      throw new Error('This demo can\'t download games from chess.com or Lichess. Paste the PGN instead (on chess.com: Share → PGN → Copy), or try the sample game.');
    }
    const chessComUsername = ccUserInput.value.trim();
    if (chessComUsername) localStorage.setItem('chesscomUsername', chessComUsername);
    const game = await importGame(raw, status, { chessComUsername });
    state.game = game;
    if (DEMO && !state.engine) status('Loading the chess engine…');
    // The demo page may load scripts from a CDN but not .wasm files, so it uses Stockfish's plain-JavaScript build.
    state.engine ??= DEMO ? Engine.fromScriptUrls(DEMO_ENGINE) : new Engine();
    const depth = Number(depthSelect.value);
    const evals: PositionEval[] = [];
    progress(0);
    for (let i = 0; i < game.fens.length; i++) {
      status(`Analysing move ${Math.ceil(i / 2) || 1} of ${Math.ceil(game.sans.length / 2)}…`);
      const term = terminalEval(game.fens[i]);
      if (term) {
        evals.push(term);
      } else {
        const r = await state.engine.analyse(game.fens[i], { depth, multiPv: 2 });
        const top = r.lines[0] ?? { cp: 0, mate: null, pv: [], depth: 0 };
        evals.push({ cp: top.cp, mate: top.mate, best: r.bestMove, pv: top.pv, second: r.lines[1] ?? null });
      }
      progress((i + 1) / game.fens.length);
    }
    progress(null);
    status('');
    openReview(game, evals);
    if (!saveGame(makeEntry(game, evals, state.review!, depth))) console.warn('Could not save the game: browser storage is full or blocked.');
    renderRecent();
  } catch (e) {
    progress(null);
    status((e as Error).message);
    if (e instanceof NeedChessComUsernameError) {
      ccUserField.hidden = false;
      ccUserInput.focus();
    }
    if (/engine/i.test((e as Error).message)) {
      state.engine?.terminate();
      state.engine = null; // start a fresh engine on the next try
    }
    console.error(e);
  } finally {
    state.running = false;
    $<HTMLButtonElement>('#analyze').disabled = false;
  }
}

function openReview(game: ParsedGame, evals: PositionEval[]) {
  state.game = game;
  state.review = buildReview(game, evals);
  state.coach = buildCoachReport(state.review);
  showReview();
  loadHistory();
}

// ---------------------------------------------------------------------------
// Saved games (localStorage)

const recentList = $('#recent-list');

function renderRecent() {
  const games = listGames();
  $('#recent').hidden = games.length === 0;
  const current = state.game ? gameId(state.game.pgn) : null;
  const score = (r: string) => (r === '1/2-1/2' ? '½-½' : r);
  recentList.innerHTML = games.map((g) => {
    const elo = (e?: string) => (e ? ` <span class="muted">(${esc(e)})</span>` : '');
    const when = g.date ? g.date.replace(/\./g, '-') : new Date(g.savedAt).toLocaleDateString();
    return `<li class="${g.id === current ? 'current' : ''}">
      <button class="recent-open" data-id="${esc(g.id)}">
        <span class="recent-players">${esc(g.white)}${elo(g.whiteElo)} – ${esc(g.black)}${elo(g.blackElo)}</span>
        <span class="recent-meta muted small">${esc(score(g.result))} · ${esc(when)}${g.opening ? ` · ${esc(g.opening)}` : ''}</span>
        <span class="recent-acc small"><span class="accbox white">${g.accuracy.w.toFixed(1)}</span><span class="accbox black">${g.accuracy.b.toFixed(1)}</span></span>
      </button>
      <button class="recent-del" data-del="${esc(g.id)}" aria-label="Delete ${esc(g.white)} – ${esc(g.black)}" title="Delete">✕</button>
    </li>`;
  }).join('');
}

recentList.addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  const del = target.closest<HTMLElement>('[data-del]');
  if (del) {
    removeGame(del.dataset.del!);
    renderRecent();
    return;
  }
  const open = target.closest<HTMLElement>('[data-id]');
  if (!open || state.running) return;
  const saved = getGame(open.dataset.id!);
  if (!saved) return renderRecent();
  try {
    openReview(parsePgn(saved.pgn), saved.evals);
    status('');
    renderRecent();
  } catch (err) {
    status(`Couldn't open that saved game: ${(err as Error).message}`);
  }
});
$('#recent-clear').addEventListener('click', () => {
  if (!confirm('Delete all saved games from this browser?')) return;
  clearGames();
  renderRecent();
});
renderRecent();

// ---------------------------------------------------------------------------
// Rendering

function moveLabel(i: number) {
  const m = state.review!.moves[i];
  return `${m.moveNumber}${m.color === 'w' ? '.' : '...'} ${m.san}`;
}

function showReview() {
  const r = state.review!;
  $('#review').hidden = false;
  document.body.classList.add('reviewing'); // phones: pins the move buttons to the bottom of the screen
  $('#headline').textContent = state.coach!.headline;
  renderSummary(r);
  renderMoveList(r);
  renderCoaching();
  renderOpening();
  goTo(-1);
  sizeCommentBox();
  lastCommentWidth = $<HTMLElement>('#comment').clientWidth;
  $('#review').scrollIntoView({ behavior: 'smooth' });
}

function renderSummary(r: GameReview) {
  const rows: Classification[] = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'];
  const result = state.game!.headers['Result'] ?? '*';
  const phases = ['opening', 'middlegame', 'endgame'] as const;
  const acc = (v?: number) => (v === undefined ? '—' : `${Math.round(v)}`);
  $('#summary').innerHTML = `
    <table class="summary">
      <thead><tr><th></th><th>${esc(r.white.name)}${r.white.elo ? ` <span class="muted">(${esc(r.white.elo)})</span>` : ''}</th>
        <th>${esc(r.black.name)}${r.black.elo ? ` <span class="muted">(${esc(r.black.elo)})</span>` : ''}</th></tr></thead>
      <tbody>
        <tr class="acc"><td>Accuracy</td><td><span class="accbox white">${r.white.accuracy.toFixed(1)}</span></td><td><span class="accbox black">${r.black.accuracy.toFixed(1)}</span></td></tr>
        ${rows.map((c) => `<tr><td><span class="sym" style="--c:${CLASS_META[c].color}">${CLASS_META[c].symbol}</span> ${CLASS_META[c].label}</td><td>${r.white.counts[c]}</td><td>${r.black.counts[c]}</td></tr>`).join('')}
        ${phases.map((p) => `<tr class="phase"><td>${p[0].toUpperCase() + p.slice(1)} accuracy</td><td>${acc(r.white.phaseAccuracy[p])}</td><td>${acc(r.black.phaseAccuracy[p])}</td></tr>`).join('')}
      </tbody>
    </table>
    <p class="muted small">Result: ${esc(result)}${state.game!.headers['TimeControl'] ? ` · Time control ${esc(state.game!.headers['TimeControl'])}` : ''}</p>`;
}

function renderMoveList(r: GameReview) {
  const parts: string[] = [];
  for (let i = 0; i < r.moves.length; i++) {
    const m = r.moves[i];
    if (m.color === 'w' || i === 0) parts.push(`<span class="num">${m.moveNumber}.${m.color === 'b' ? '..' : ''}</span>`);
    const meta = CLASS_META[m.classification];
    const showSym = !['best', 'excellent', 'good'].includes(m.classification);
    parts.push(`<button class="mv" data-ply="${i}" title="${meta.label}">${esc(m.san)}${showSym ? `<span class="sym" style="--c:${meta.color}">${meta.symbol}</span>` : ''}</button>`);
  }
  $('#moves').innerHTML = parts.join('');
  $('#moves').querySelectorAll<HTMLButtonElement>('.mv').forEach((b) => b.addEventListener('click', () => goTo(Number(b.dataset.ply))));
}

function renderCoaching() {
  const r = state.review!;
  const c = state.coach!;
  const block = (color: 'w' | 'b') => {
    const name = color === 'w' ? r.white.name : r.black.name;
    const items = c.takeaways[color];
    return `<div class="takeaways"><h3>${color === 'w' ? '♔' : '♚'} ${esc(name)}</h3>${
      items.length ? `<ul>${items.map((t) => `<li><b>${esc(t.title)}</b><br>${esc(t.detail)}</li>`).join('')}</ul>` : '<p class="muted">Nothing stood out.</p>'
    }</div>`;
  };
  const moments = c.keyMoments.map((ply) => {
    const m = r.moves[ply];
    const meta = CLASS_META[m.classification];
    return `<li><button class="link" data-ply="${ply}">${esc(moveLabel(ply))}</button> <span class="tag" style="--c:${meta.color}">${meta.label}</span> — ${esc(c.comments.get(ply)!.text)}</li>`;
  });
  $('#coaching').innerHTML = `
    <h3>Key moments</h3>
    ${moments.length ? `<ol class="moments">${moments.join('')}</ol>` : '<p class="muted">No big swings — a well-played game.</p>'}
    <div class="grid2 tight">${block('w')}${block('b')}</div>`;
  $('#coaching').querySelectorAll<HTMLButtonElement>('[data-ply]').forEach((b) => b.addEventListener('click', () => jumpTo(Number(b.dataset.ply))));
}

function renderOpening(explorerAtDeviation?: ExplorerResult, dbLabel = 'Master games') {
  const r = state.review!;
  const bookMoves = r.moves.slice(0, r.lastBookPly + 1).map((m) => `${m.color === 'w' ? `${m.moveNumber}. ` : ''}${m.san}`).join(' ');
  const out = r.moves[r.lastBookPly + 1];
  let explorerHtml = '';
  if (explorerAtDeviation && out && total(explorerAtDeviation) > 0) {
    const n = total(explorerAtDeviation);
    const rowsHtml = explorerAtDeviation.moves.slice(0, 6).map((mv) => {
      const t = mv.white + mv.draws + mv.black;
      const played = mv.uci === out.uci;
      return `<tr class="${played ? 'played' : ''}"><td>${esc(mv.san)}${played ? ' ← played' : ''}</td><td>${Math.round((t / n) * 100)}%</td>
        <td class="wdl"><span class="w" style="width:${(mv.white / t) * 100}%"></span><span class="d" style="width:${(mv.draws / t) * 100}%"></span><span class="b" style="width:${(mv.black / t) * 100}%"></span></td></tr>`;
    }).join('');
    const playedInDb = explorerAtDeviation.moves.some((mv) => mv.uci === out.uci);
    explorerHtml = `<h3>What others play here</h3>
      <p class="small muted">${dbLabel} after ${esc(bookMoves.split(' ').slice(-2).join(' ') || 'the start')} (${n.toLocaleString()} games):</p>
      <table class="explorer"><thead><tr><th>Move</th><th>Played</th><th>White / draw / Black</th></tr></thead><tbody>${rowsHtml}</tbody></table>
      ${playedInDb ? '' : `<p class="small">${esc(out.san)} isn't among the usual choices here.</p>`}`;
  }
  const outComment = out ? state.coach!.comments.get(out.ply)!.text : '';
  $('#opening').innerHTML = `
    <p class="opening-name">${r.opening ? `<span class="eco">${esc(r.opening.eco)}</span> ${esc(r.opening.name)}` : 'Unnamed opening'}</p>
    ${bookMoves ? `<p class="small"><b>Theory followed:</b> ${esc(bookMoves)}</p>` : ''}
    ${out ? `<p class="small"><b>Out of book:</b> <button class="link" data-ply="${out.ply}">${esc(moveLabel(out.ply))}</button> by ${esc(out.color === 'w' ? r.white.name : r.black.name)}. ${esc(outComment)}</p>` : ''}
    ${openingPhaseTips(r)}
    ${explorerHtml}`;
  $('#opening').querySelectorAll<HTMLButtonElement>('[data-ply]').forEach((b) => b.addEventListener('click', () => jumpTo(Number(b.dataset.ply))));
}

/** Basic opening principles checked against the first ~12 moves of each side. */
function openingPhaseTips(r: GameReview): string {
  const tips: string[] = [];
  for (const color of ['w', 'b'] as const) {
    const name = esc(color === 'w' ? r.white.name : r.black.name);
    const early = r.moves.filter((m) => m.color === color && m.moveNumber <= 12);
    const castled = r.moves.find((m) => m.color === color && m.san.startsWith('O-O'));
    // only flag early queen moves the engine didn't like (theory and best moves are fine)
    const queenEarly = early.find((m) => m.san.startsWith('Q') && m.moveNumber <= 5 && m.drop >= 5);
    const samePiece = new Map<string, number>();
    for (const m of early.slice(0, 8)) {
      if (/^[NBRQ]/.test(m.san)) samePiece.set(m.uci.slice(0, 2), (samePiece.get(m.uci.slice(0, 2)) ?? 0) + 1);
    }
    if (!castled && r.moves.length > 24) tips.push(`${name} never castled — the king stayed in the centre.`);
    else if (castled && castled.moveNumber > 12) tips.push(`${name} castled late (move ${castled.moveNumber}).`);
    if (queenEarly) tips.push(`${name} brought the queen out early (${queenEarly.moveNumber}${color === 'w' ? '.' : '...'} ${esc(queenEarly.san)}); it can become a target and cost tempo.`);
  }
  return tips.length ? `<h3>Opening principles</h3><ul class="small">${tips.map((t) => `<li>${t}</li>`).join('')}</ul>` : '';
}

function gameRow(g: ExplorerGame, fenIndex: number) {
  const res = g.winner === 'white' ? '1-0' : g.winner === 'black' ? '0-1' : '½-½';
  const when = g.year ? ` · ${g.year}` : g.month ? ` · ${g.month}` : '';
  return `<li><a href="https://lichess.org/${encodeURIComponent(g.id)}" target="_blank" rel="noopener">${esc(g.white.name)} (${g.white.rating}) – ${esc(g.black.name)} (${g.black.rating})</a>
    <span class="muted">${res}${when}</span>
    <button class="link small" data-fen-index="${fenIndex}">view position</button></li>`;
}

async function loadHistory() {
  const el = $('#history');
  const token = tokenInput.value.trim();
  const game = state.game!;
  if (DEMO) {
    el.innerHTML = '<p>Historical games come from the Lichess opening explorer, which this demo can\'t reach. In the full app (<code>npm run dev</code>), add a free Lichess token in Settings to see master and online games that reached the same positions as yours.</p>';
    return;
  }
  if (!token) {
    el.innerHTML = `<p>To see master and online games that reached the same positions as yours, add a free Lichess API token in
      <button class="link" id="open-settings">Settings</button>. Lichess requires one for its opening explorer.</p>`;
    $('#open-settings').addEventListener('click', () => {
      $('#settings').hidden = false;
      tokenInput.focus();
    });
    return;
  }
  el.innerHTML = '<p class="muted">Searching the Lichess explorer…</p>';
  try {
    const res = await findHistoricalMatches(game.fens, token, (msg) => (el.innerHTML = `<p class="muted">${esc(msg)}</p>`));
    const r = state.review!;
    const parts: string[] = [];
    const describe = (fenIndex: number) => (fenIndex === 0 ? 'the starting position' : `the position after ${moveLabel(fenIndex - 1)}`);
    if (res.masters) {
      const m = res.masters;
      parts.push(`<h3>Master games (over-the-board, 2200+)</h3>
        <p>Your game followed <b>${total(m.result).toLocaleString()}</b> master game${total(m.result) === 1 ? '' : 's'} up to ${esc(describe(m.fenIndex))}.
        ${m.fenIndex < game.sans.length ? `From there, ${esc(moveLabel(m.fenIndex))} took you into new territory for masters.` : ''}</p>
        <ul class="games">${m.result.topGames.map((g) => gameRow(g, m.fenIndex)).join('')}</ul>`);
    } else {
      parts.push('<p>No master games reached any position from this game.</p>');
    }
    if (res.lichess) {
      const l = res.lichess;
      const games = [...(l.result.topGames ?? []), ...(l.result.recentGames ?? [])];
      const seen = new Set<string>();
      parts.push(`<h3>Online games (Lichess, blitz and slower)</h3>
        <p><b>${total(l.result).toLocaleString()}</b> Lichess game${total(l.result) === 1 ? '' : 's'} reached ${esc(describe(l.fenIndex))}.
        Score from there: White ${pctOf(l.result.white, l.result)} · draw ${pctOf(l.result.draws, l.result)} · Black ${pctOf(l.result.black, l.result)}.</p>
        <ul class="games">${games.filter((g) => !seen.has(g.id) && seen.add(g.id)).slice(0, 8).map((g) => gameRow(g, l.fenIndex)).join('')}</ul>`);
    }
    el.innerHTML = parts.join('');
    el.querySelectorAll<HTMLButtonElement>('[data-fen-index]').forEach((b) => b.addEventListener('click', () => jumpTo(Number(b.dataset.fenIndex) - 1)));
    // opening table at the point where the game left theory
    const devIndex = r.lastBookPly + 1; // fen index before the first non-book move
    const atDev = res.perPosition.get(devIndex);
    if (atDev?.masters && total(atDev.masters) > 0) renderOpening(atDev.masters, 'Master games');
    else if (atDev?.lichess && total(atDev.lichess) > 0) renderOpening(atDev.lichess, 'Lichess games');
  } catch (e) {
    if (e instanceof ExplorerAuthError) {
      el.innerHTML = '<p>Lichess rejected the API token. Check it in Settings (create a new one at lichess.org/account/oauth/token).</p>';
    } else {
      el.innerHTML = `<p>Couldn't reach the Lichess explorer: ${esc((e as Error).message)}</p>`;
    }
  }
}

const pctOf = (n: number, r: ExplorerResult) => `${Math.round((n / Math.max(1, total(r))) * 100)}%`;

// ---------------------------------------------------------------------------
// Navigation

/** Jump to a move from a panel below the board, bringing the board into view. */
function jumpTo(ply: number) {
  goTo(ply);
  $('.board-col').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function goTo(ply: number) {
  const r = state.review;
  if (!r) return;
  state.ply = Math.max(-1, Math.min(r.moves.length - 1, ply));
  const m = state.ply >= 0 ? r.moves[state.ply] : null;
  const fen = m ? m.fenAfter : state.game!.fens[0];
  const next = r.moves[state.ply + 1];
  const arrows = [];
  if ($<HTMLInputElement>('#show-best').checked) {
    // show what should have been played instead of the move just made
    if (m && m.bestUci && m.bestUci !== m.uci && m.drop >= 3) {
      arrows.push({ from: m.bestUci.slice(0, 2), to: m.bestUci.slice(2, 4), color: '#629924' });
    } else if (!m && next?.bestUci) {
      arrows.push({ from: next.bestUci.slice(0, 2), to: next.bestUci.slice(2, 4), color: '#629924' });
    }
  }
  const boardFen = m && arrows.length ? m.fenBefore : fen;
  // When a better move existed, show the position *before* the move with both arrows, so the comparison is clear.
  if (m && arrows.length) arrows.push({ from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), color: CLASS_META[m.classification].color });
  state.board.render(boardFen, {
    lastMove: m && !arrows.length ? [m.uci.slice(0, 2), m.uci.slice(2, 4)] : undefined,
    arrows,
    badge: m ? { square: arrows.length ? m.uci.slice(0, 2) : m.uci.slice(2, 4), cls: m.classification } : undefined,
  });

  // eval bar
  const w = m ? m.whiteWinAfter : r.whiteWin[0];
  const ev = m ? m.evalAfter : null;
  const bar = $('#evalbar');
  bar.classList.toggle('flipped', state.board.flipped);
  $<HTMLElement>('#evalbar .fill').style.height = `${w}%`;
  $('#evalbar .label').textContent = ev
    ? ev.terminal === 'checkmate' ? '#' : ev.mate !== null ? `M${Math.abs(ev.mate)}` : ((ev.cp ?? 0) / 100).toFixed(1).replace(/^(?!-)/, '+')
    : '0.0';

  // players
  const g = state.game!;
  const tag = (c: 'White' | 'Black') => `${c === 'White' ? '♔' : '♚'} ${esc(g.headers[c] ?? c)}${g.headers[`${c}Elo`] ? ` <span class="muted">(${esc(g.headers[`${c}Elo`])})</span>` : ''}`;
  $('#player-top').innerHTML = tag(state.board.flipped ? 'White' : 'Black') + clockFor(state.board.flipped ? 'w' : 'b');
  $('#player-bottom').innerHTML = tag(state.board.flipped ? 'Black' : 'White') + clockFor(state.board.flipped ? 'b' : 'w');

  // comment
  $('#comment').innerHTML = commentHtml(state.ply, arrows.length > 0);

  document.querySelectorAll('.mv').forEach((b) => b.classList.toggle('active', Number((b as HTMLElement).dataset.ply) === state.ply));
  scrollMoveIntoList();
  renderWinChart($('#chart'), r, state.ply, goTo);
}

function commentHtml(ply: number, withArrowNote: boolean): string {
  const m = ply >= 0 ? state.review!.moves[ply] : null;
  if (!m) return `<p class="muted">Starting position. Use ← → or click a move.</p>`;
  const meta = CLASS_META[m.classification];
  const comment = state.coach!.comments.get(m.ply)!;
  return `
      <div class="comment-head"><span class="sym big" style="--c:${meta.color}">${meta.symbol}</span>
        <b>${esc(moveLabel(m.ply))}</b> <span class="tag" style="--c:${meta.color}">${meta.label}</span>
        <span class="muted small">win chance ${Math.round(m.winBefore)}% → ${Math.round(m.winAfter)}%${m.timeSpent !== null ? ` · ${fmtTime(m.timeSpent)} spent` : ''}</span></div>
      <p>${esc(comment.text)}</p>
      ${m.bestSan && m.bestSan !== m.san ? `<p class="small muted">Engine line: ${esc(m.bestLineSan.join(' '))}</p>` : ''}
      ${withArrowNote ? '<p class="small muted">Board shows the position before the move: <span style="color:#629924">green</span> = best move, coloured = move played.</p>' : ''}`;
}

/**
 * Gives the comment box the height of the longest comment in this game, so it never
 * scrolls on its own and stepping through moves never moves the page below it.
 */
function sizeCommentBox() {
  const c = $<HTMLElement>('#comment');
  const r = state.review;
  if (!r || $('#review').hidden) return;
  const current = c.innerHTML;
  c.style.minHeight = '';
  let max = 0;
  for (let ply = -1; ply < r.moves.length; ply++) {
    const m = ply >= 0 ? r.moves[ply] : null;
    // the arrow note can show for any move with a better alternative, so count it in
    const note = !!(m && m.bestUci && m.bestUci !== m.uci && m.drop >= 3);
    c.innerHTML = commentHtml(ply, note);
    max = Math.max(max, c.offsetHeight);
  }
  c.innerHTML = current;
  c.style.minHeight = `${max}px`;
}

let lastCommentWidth = 0;
window.addEventListener('resize', () => {
  const w = $<HTMLElement>('#comment').clientWidth;
  if (w !== lastCommentWidth) { lastCommentWidth = w; sizeCommentBox(); }
});

/** Keeps the current move visible inside the move list without scrolling the page itself. */
function scrollMoveIntoList() {
  const list = $('#moves');
  const active = list.querySelector<HTMLElement>('.mv.active');
  if (!active) {
    list.scrollTop = 0;
    return;
  }
  const top = active.offsetTop; // .moves is position: relative, so this is relative to the list
  const bottom = top + active.offsetHeight;
  if (top < list.scrollTop) list.scrollTop = top - 4;
  else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight + 4;
}

function clockFor(color: 'w' | 'b'): string {
  const g = state.game!;
  for (let i = state.ply; i >= 0; i--) {
    if (state.review!.moves[i].color === color && g.clocks[i] !== null) return ` <span class="clock">${fmtTime(g.clocks[i]!)}</span>`;
  }
  return '';
}

function fmtTime(s: number) {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return m ? `${m}:${String(sec).padStart(2, '0')}` : `${s < 10 ? s.toFixed(1) : Math.round(s)}s`;
}

document.querySelectorAll<HTMLButtonElement>('[data-nav]').forEach((b) =>
  b.addEventListener('click', () => nav(b.dataset.nav!)),
);
$('#show-best').addEventListener('change', () => goTo(state.ply));

// Swipe left or right on the board to step through moves (vertical swipes still scroll the page).
{
  const boardEl = $('#board');
  let start: { x: number; y: number; id: number } | null = null;
  boardEl.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse') start = { x: e.clientX, y: e.clientY, id: e.pointerId };
  });
  boardEl.addEventListener('pointercancel', () => (start = null));
  boardEl.addEventListener('pointerup', (e) => {
    if (!start || e.pointerId !== start.id) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    start = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) nav(dx < 0 ? 'next' : 'prev');
  });
}

function nav(action: string) {
  if (!state.review) return;
  if (action === 'first') goTo(-1);
  if (action === 'prev') goTo(state.ply - 1);
  if (action === 'next') goTo(state.ply + 1);
  if (action === 'last') goTo(state.review.moves.length - 1);
  if (action === 'flip') {
    state.board.flipped = !state.board.flipped;
    goTo(state.ply);
  }
}

document.addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).matches('input, textarea, select')) return;
  const map: Record<string, string> = { ArrowLeft: 'prev', ArrowRight: 'next', Home: 'first', End: 'last', f: 'flip' };
  if (map[e.key]) {
    e.preventDefault();
    nav(map[e.key]);
  }
});
