import type { GameReview } from './analysis';
import { CLASS_META } from './board';

/**
 * Win-chance chart: White's win chance after every move. The area above 50% is
 * White's, below is Black's. Mistakes and blunders get markers; hover shows a
 * crosshair + tooltip; click jumps to that move.
 */
export function renderWinChart(
  el: HTMLElement,
  review: GameReview,
  current: number,
  onSelect: (ply: number) => void,
) {
  const W = 800;
  const H = 180;
  const pad = { l: 34, r: 8, t: 8, b: 18 };
  const n = review.whiteWin.length; // positions, index 0 = start
  const x = (i: number) => pad.l + (i / Math.max(1, n - 1)) * (W - pad.l - pad.r);
  const y = (w: number) => pad.t + (1 - w / 100) * (H - pad.t - pad.b);
  const pts = review.whiteWin.map((w, i) => `${x(i).toFixed(1)},${y(w).toFixed(1)}`);
  const area = `M${x(0)},${y(0)} L${pts.join(' L')} L${x(n - 1)},${y(0)} Z`;
  const markers = review.moves
    .filter((m) => ['inaccuracy', 'mistake', 'miss', 'blunder', 'brilliant', 'great'].includes(m.classification))
    .map((m) => {
      const meta = CLASS_META[m.classification];
      return `<circle cx="${x(m.ply + 1)}" cy="${y(m.whiteWinAfter)}" r="5" fill="${meta.color}" stroke="var(--surface)" stroke-width="2"><title>${m.moveNumber}${m.color === 'w' ? '.' : '...'} ${m.san} — ${meta.label}</title></circle>`;
    })
    .join('');
  const cur = current >= 0 ? `<line x1="${x(current + 1)}" x2="${x(current + 1)}" y1="${pad.t}" y2="${H - pad.b}" class="cursor"/>` : '';

  el.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" class="winchart" preserveAspectRatio="none" role="img"
      aria-label="White's win chance after each move">
      <rect x="${pad.l}" y="${pad.t}" width="${W - pad.l - pad.r}" height="${H - pad.t - pad.b}" class="black-area"/>
      <path d="${area}" class="white-area"/>
      <line x1="${pad.l}" x2="${W - pad.r}" y1="${y(50)}" y2="${y(50)}" class="midline"/>
      <polyline points="${pts.join(' ')}" class="winline"/>
      <text x="${pad.l - 6}" y="${y(100) + 9}" text-anchor="end" class="axis">100</text>
      <text x="${pad.l - 6}" y="${y(50) + 4}" text-anchor="end" class="axis">50</text>
      <text x="${pad.l - 6}" y="${y(0)}" text-anchor="end" class="axis">0</text>
      ${cur}
      ${markers}
      <line class="hover-line" x1="0" x2="0" y1="${pad.t}" y2="${H - pad.b}" visibility="hidden"/>
      <rect class="hit" x="${pad.l}" y="0" width="${W - pad.l - pad.r}" height="${H}" fill="transparent"/>
    </svg>
    <div class="chart-tip" hidden></div>`;

  const svg = el.querySelector('svg')!;
  const tip = el.querySelector<HTMLElement>('.chart-tip')!;
  const hoverLine = el.querySelector<SVGLineElement>('.hover-line')!;
  const plyAt = (ev: MouseEvent) => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * W;
    const i = Math.round(((px - pad.l) / (W - pad.l - pad.r)) * (n - 1));
    return Math.max(1, Math.min(n - 1, i)) - 1; // move index
  };
  svg.addEventListener('mousemove', (ev) => {
    const ply = plyAt(ev);
    const m = review.moves[ply];
    if (!m) return;
    hoverLine.setAttribute('x1', String(x(ply + 1)));
    hoverLine.setAttribute('x2', String(x(ply + 1)));
    hoverLine.setAttribute('visibility', 'visible');
    const meta = CLASS_META[m.classification];
    tip.hidden = false;
    tip.innerHTML = `<b>${m.moveNumber}${m.color === 'w' ? '.' : '...'} ${m.san}</b> <span class="tag" style="--c:${meta.color}">${meta.label}</span><br>
      White ${Math.round(m.whiteWinAfter)}% · Black ${Math.round(100 - m.whiteWinAfter)}%`;
    const r = svg.getBoundingClientRect();
    const left = ((x(ply + 1) / W) * r.width);
    tip.style.left = `${Math.min(r.width - 170, Math.max(0, left + 10))}px`;
  });
  svg.addEventListener('mouseleave', () => {
    tip.hidden = true;
    hoverLine.setAttribute('visibility', 'hidden');
  });
  svg.addEventListener('click', (ev) => onSelect(plyAt(ev)));
}
