import { defineConfig, type Plugin } from 'vite';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** After a production build, writes dist/sw.js with a precache list of every built file (app shell + engine). */
function serviceWorker(): Plugin {
  let outDir = 'dist';
  return {
    name: 'fcr-service-worker',
    apply: 'build',
    configResolved(c) {
      outDir = c.build.outDir;
    },
    closeBundle() {
      if (process.env.VITE_DEMO === '1') return; // the claude.ai demo can't use a service worker
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
          const p = join(dir, name);
          if (statSync(p).isDirectory()) walk(p);
          else files.push(relative(outDir, p).split(sep).join('/'));
        }
      };
      walk(outDir);
      const precache = files.filter((f) => f !== 'sw.js' && !f.endsWith('.map')).sort();
      const hash = createHash('sha256');
      for (const f of precache) hash.update(f).update(readFileSync(join(outDir, f)));
      const urls = ['./', ...precache.map((f) => `./${f}`)];
      const sw = readFileSync('pwa/sw.template.js', 'utf8')
        .replace('__VERSION__', hash.digest('hex').slice(0, 12))
        .replace('__PRECACHE__', JSON.stringify(urls));
      writeFileSync(join(outDir, 'sw.js'), sw);
    },
  };
}

// Relative base so the built site works from any path (e.g. GitHub Pages).
export default defineConfig({ base: './', build: { chunkSizeWarningLimit: 1200 }, plugins: [serviceWorker()] });
