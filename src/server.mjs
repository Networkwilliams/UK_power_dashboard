import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './store.mjs';
import { metrics } from './metrics.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml' };
const MOUNTS = [['/vendor/', join(ROOT, 'node_modules/maplibre-gl/dist')], ['/data/', join(ROOT, 'data')], ['/', join(ROOT, 'public')]];

export function createApp(store) {
  const files = new Map();
  return createServer(async (req, res) => {
    const send = (code, type, body, cache = 'no-store') => {
      const headers = { 'content-type': type, 'cache-control': cache, 'x-content-type-options': 'nosniff', vary: 'accept-encoding' };
      let buf = Buffer.from(body);
      if (buf.length > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) { buf = gzipSync(buf); headers['content-encoding'] = 'gzip'; }
      res.writeHead(code, { ...headers, 'content-length': buf.length });
      res.end(req.method === 'HEAD' ? undefined : buf);
    };
    const json = (code, obj) => send(code, 'application/json', JSON.stringify(obj));
    try {
      if (!['GET', 'HEAD'].includes(req.method)) return json(405, { error: 'GET only' });
      let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (path === '/dash' || path === '/dash/') path = '/dash.html';
      if (path === '/api/snapshot') return json(200, store.snapshot());
      if (path === '/api/dash') return json(200, store.dash());
      if (path === '/api/status') return json(200, store.status());
      if (path === '/api/grid') return store.grid ? json(200, store.grid) : json(503, { error: store.gridError ?? 'The grid is still downloading' });
      if (path === '/metrics') return send(200, 'text/plain; version=0.0.4', metrics(store.snapshot(), store.status(), store.extraMetrics()));
      if (path === '/healthz') return send(200, 'text/plain', 'ok\n');

      const [prefix, dir] = MOUNTS.find(([p]) => path.startsWith(p));
      const rel = path.slice(prefix.length) || 'index.html';
      const file = normalize(join(dir, rel));
      if (!file.startsWith(dir + sep) || !TYPES[extname(file)]) return json(404, { error: 'Not found' });
      if (!files.has(file)) files.set(file, await readFile(file));
      return send(200, TYPES[extname(file)], files.get(file), prefix === '/vendor/' ? 'public, max-age=86400' : 'no-cache');
    } catch (err) {
      if (err.code === 'ENOENT' || err instanceof URIError) return json(404, { error: 'Not found' });
      console.error(err);
      return json(500, { error: 'Something went wrong' });
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 8050);
  const gridFile = process.env.GRID_FILE ?? join(ROOT, 'cache/grid.json');
  const demo = process.argv.includes('--demo');
  const historyFile = demo ? undefined : process.env.HISTORY_FILE ?? join(ROOT, 'cache/history.json');
  const store = new Store({ gridFile, historyFile, feeds: demo ? await import('./demo.mjs') : undefined });
  store.sample = demo;
  const app = createApp(store).listen(port, () => console.log(`gb-grid-live on http://localhost:${port}${demo ? ' (SAMPLE DATA)' : ''}`));
  store.start();
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { store.stop(); app.close(() => process.exit(0)); app.closeAllConnections(); });
}
