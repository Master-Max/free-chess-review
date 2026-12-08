/** Thin UCI wrapper around the Stockfish WebAssembly worker. */

export interface EngineLine {
  /** score from White's point of view, in centipawns (null when mate) */
  cp: number | null;
  /** mate in N from White's point of view (positive: White mates) */
  mate: number | null;
  /** principal variation, UCI moves */
  pv: string[];
  depth: number;
}

export interface EngineResult {
  lines: EngineLine[]; // best first
  bestMove: string | null;
}

export class Engine {
  private worker: Worker;
  private ready: Promise<void>;
  private queue: Promise<unknown> = Promise.resolve();
  private listener: ((line: string) => void) | null = null;

  private failed: ((err: Error) => void) | null = null;
  private error: Error | null = null;

  /** `worker` defaults to the bundled WebAssembly build served next to the page. */
  constructor(worker: Worker = new Worker(`${import.meta.env.BASE_URL}engine/stockfish-18-lite-single.js`)) {
    this.worker = worker;
    this.worker.onmessage = (e: MessageEvent) => {
      const line = typeof e.data === 'string' ? e.data : String(e.data);
      this.listener?.(line);
    };
    this.worker.onerror = (e: ErrorEvent) => {
      e.preventDefault?.();
      this.error = new Error(`The chess engine failed to start${e.message ? ` (${e.message})` : ''}.`);
      this.failed?.(this.error);
    };
    this.ready = this.handshake();
  }

  /**
   * Loads a plain-JavaScript build of Stockfish from a CDN into a blob worker (for pages that may load
   * scripts from CDNs but not fetch .wasm files). Each URL is tried in turn.
   */
  static fromScriptUrls(urls: string[]): Engine {
    const src = `const urls = ${JSON.stringify(urls)};
let lastError;
for (const u of urls) {
  try { importScripts(u); lastError = null; break; } catch (e) { lastError = e; }
}
if (lastError) throw lastError;`;
    return new Engine(new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' }))));
  }

  private send(cmd: string) {
    this.worker.postMessage(cmd);
  }

  private waitFor(pred: (line: string) => boolean, onLine?: (line: string) => void, timeoutMs = 60000): Promise<string> {
    return new Promise((resolve, reject) => {
      if (this.error) return reject(this.error);
      const timer = setTimeout(() => reject(new Error('The chess engine stopped responding. Reload the page and try again.')), timeoutMs);
      this.failed = (err) => {
        clearTimeout(timer);
        reject(err);
      };
      this.listener = (line) => {
        onLine?.(line);
        if (pred(line)) {
          clearTimeout(timer);
          this.listener = null;
          resolve(line);
        }
      };
    });
  }

  private async handshake() {
    const ok = this.waitFor((l) => l === 'uciok', undefined, 180000); // allow time to download the engine
    this.send('uci');
    await ok;
    this.send('setoption name Hash value 32');
    const ready = this.waitFor((l) => l === 'readyok');
    this.send('isready');
    await ready;
  }

  /** Analyse a position. Calls are queued so only one search runs at a time. */
  analyse(fen: string, opts: { depth?: number; movetime?: number; multiPv?: number } = {}): Promise<EngineResult> {
    const run = async (): Promise<EngineResult> => {
      await this.ready;
      const multiPv = opts.multiPv ?? 1;
      const whiteToMove = fen.split(' ')[1] === 'w';
      const lines: EngineLine[] = [];
      this.send(`setoption name MultiPV value ${multiPv}`);
      this.send(`position fen ${fen}`);
      const done = this.waitFor(
        (l) => l.startsWith('bestmove'),
        (l) => {
          if (!l.startsWith('info') || !l.includes(' pv ')) return;
          const parsed = parseInfo(l, whiteToMove);
          if (parsed) lines[parsed.multipv - 1] = parsed.line;
        },
      );
      const limit = opts.movetime ? `movetime ${opts.movetime}` : `depth ${opts.depth ?? 14}`;
      this.send(`go ${limit}`);
      const best = await done;
      const bm = best.split(' ')[1];
      return { lines: lines.filter(Boolean), bestMove: bm && bm !== '(none)' ? bm : null };
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  terminate() {
    this.worker.terminate();
  }
}

export function parseInfo(l: string, whiteToMove: boolean): { multipv: number; line: EngineLine } | null {
  const tok = l.split(' ');
  const get = (k: string) => {
    const i = tok.indexOf(k);
    return i >= 0 ? tok[i + 1] : undefined;
  };
  // Ignore bound-only lines; they're not real scores.
  if (tok.includes('lowerbound') || tok.includes('upperbound')) return null;
  const depth = Number(get('depth') ?? 0);
  const multipv = Number(get('multipv') ?? 1);
  const sign = whiteToMove ? 1 : -1;
  const si = tok.indexOf('score');
  if (si < 0) return null;
  const kind = tok[si + 1];
  const val = Number(tok[si + 2]);
  const pvi = tok.indexOf('pv');
  const pv = pvi >= 0 ? tok.slice(pvi + 1) : [];
  return {
    multipv,
    line: {
      cp: kind === 'cp' ? val * sign : null,
      mate: kind === 'mate' ? val * sign : null,
      pv,
      depth,
    },
  };
}
