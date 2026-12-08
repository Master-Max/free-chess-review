import type { Classification } from './analysis';

export const CLASS_META: Record<Classification, { label: string; symbol: string; color: string }> = {
  brilliant: { label: 'Brilliant', symbol: '!!', color: '#1baca6' },
  great: { label: 'Great', symbol: '!', color: '#5b8bb0' },
  best: { label: 'Best', symbol: '★', color: '#81b64c' },
  excellent: { label: 'Excellent', symbol: '✓', color: '#96bc4b' },
  good: { label: 'Good', symbol: '✓', color: '#95b776' },
  book: { label: 'Book', symbol: '📖', color: '#a88865' },
  forced: { label: 'Forced', symbol: '□', color: '#97a2ab' },
  inaccuracy: { label: 'Inaccuracy', symbol: '?!', color: '#e6b422' },
  mistake: { label: 'Mistake', symbol: '?', color: '#e58f2a' },
  miss: { label: 'Missed chance', symbol: '✗', color: '#d9684a' },
  blunder: { label: 'Blunder', symbol: '??', color: '#ca3431' },
};

export interface Arrow {
  from: string;
  to: string;
  color: string;
}

const FILES = 'abcdefgh';

/** Minimal SVG chessboard with arrows and a move-quality badge. */
export class Board {
  private el: HTMLElement;
  private svg: SVGSVGElement;
  flipped = false;

  constructor(el: HTMLElement) {
    this.el = el;
    this.el.classList.add('board');
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('viewBox', '0 0 800 800');
    this.svg.setAttribute('role', 'img');
    this.el.appendChild(this.svg);
  }

  private xy(square: string): [number, number] {
    let f = FILES.indexOf(square[0]);
    let r = 8 - Number(square[1]);
    if (this.flipped) {
      f = 7 - f;
      r = 7 - r;
    }
    return [f * 100, r * 100];
  }

  render(fen: string, opts: { lastMove?: [string, string]; arrows?: Arrow[]; badge?: { square: string; cls: Classification } } = {}) {
    const rows = fen.split(' ')[0].split('/');
    const parts: string[] = [];
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const sq = FILES[f] + (8 - r);
        const [x, y] = this.xy(sq);
        const light = (r + f) % 2 === 0;
        parts.push(`<rect x="${x}" y="${y}" width="100" height="100" fill="${light ? 'var(--sq-light)' : 'var(--sq-dark)'}"/>`);
      }
    }
    if (opts.lastMove) {
      for (const sq of opts.lastMove) {
        const [x, y] = this.xy(sq);
        parts.push(`<rect x="${x}" y="${y}" width="100" height="100" fill="var(--sq-highlight)"/>`);
      }
    }
    // coordinates
    for (let i = 0; i < 8; i++) {
      const file = this.flipped ? FILES[7 - i] : FILES[i];
      const rank = this.flipped ? i + 1 : 8 - i;
      parts.push(`<text x="${i * 100 + 92}" y="794" class="coord" text-anchor="end">${file}</text>`);
      parts.push(`<text x="5" y="${i * 100 + 20}" class="coord">${rank}</text>`);
    }
    // pieces
    rows.forEach((row, r) => {
      let f = 0;
      for (const ch of row) {
        if (/\d/.test(ch)) {
          f += Number(ch);
          continue;
        }
        const sq = FILES[f] + (8 - r);
        const [x, y] = this.xy(sq);
        const color = ch === ch.toUpperCase() ? 'w' : 'b';
        parts.push(`<image href="${import.meta.env.BASE_URL}pieces/${color}${ch.toUpperCase()}.svg" x="${x}" y="${y}" width="100" height="100"/>`);
        f++;
      }
    });
    // arrows
    for (const a of opts.arrows ?? []) parts.push(this.arrow(a));
    // badge
    if (opts.badge) {
      const meta = CLASS_META[opts.badge.cls];
      const [x, y] = this.xy(opts.badge.square);
      parts.push(`<g class="badge" transform="translate(${x + 84} ${y + 16})">
        <circle r="19" fill="${meta.color}" stroke="#fff" stroke-width="3"/>
        <text text-anchor="middle" dominant-baseline="central" font-size="${meta.symbol.length > 1 ? 17 : 21}">${meta.symbol === '📖' ? 'B' : meta.symbol}</text>
      </g>`);
    }
    this.svg.innerHTML = parts.join('');
    this.svg.setAttribute('aria-label', `Board position ${fen}`);
  }

  private arrow({ from, to, color }: Arrow): string {
    const [x1, y1] = this.xy(from).map((v) => v + 50);
    const [x2, y2] = this.xy(to).map((v) => v + 50);
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    const ux = dx / len;
    const uy = dy / len;
    const head = 34;
    const ex = x2 - ux * head;
    const ey = y2 - uy * head;
    const px = -uy * 22;
    const py = ux * 22;
    return `<g opacity="0.82">
      <line x1="${x1 + ux * 20}" y1="${y1 + uy * 20}" x2="${ex}" y2="${ey}" stroke="${color}" stroke-width="16" stroke-linecap="round"/>
      <polygon points="${x2},${y2} ${ex + px},${ey + py} ${ex - px},${ey - py}" fill="${color}"/>
    </g>`;
  }
}
