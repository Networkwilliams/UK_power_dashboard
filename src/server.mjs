import { createServer } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './store.mjs';
import { metrics } from './metrics.mjs';
import { refuse } from './replay.mjs';
import { alertSettings } from './alerts.mjs';
import { Certificate, siteUrl, tlsSettings } from './cert.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml' };
const MOUNTS = [['/vendor/', join(ROOT, 'node_modules/maplibre-gl/dist')], ['/data/', join(ROOT, 'data')], ['/', join(ROOT, 'public')]];

// Plain HTTP still serves this computer, health checks and Prometheus.
// eslint-disable-next-line security/detect-unsafe-regex -- anchored, with one short optional group
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i, OPEN = new Set(['/healthz', '/metrics']);

/** secure.url, once set, is where plain HTTP visitors are sent. */
export function createApp(store, secure = {}) {
  const handler = createHandler(store);
  return createServer((req, res) => {
    if (secure.url && !req.socket.encrypted && !LOCAL.test(req.headers.host ?? '') && !OPEN.has(req.url.split('?')[0])) {
      // Take only the path from the request, so it can never point at another site.
      const { pathname, search } = new URL(`http://x${req.url.startsWith('/') ? req.url : '/'}`);
      res.writeHead(307, { location: `${secure.url}${pathname}${search}`, 'cache-control': 'no-store', 'content-length': 0 });
      return res.end();
    }
    return handler(req, res);
  });
}

export function createHandler(store) {
  const files = new Map();
  return async (req, res) => {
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
      if (/^\/(wall|stream)\/?$/.test(path)) path = '/index.html';
      if (path === '/dash' || path === '/dash/') path = '/dash.html';
      if (path === '/api/snapshot') return json(200, store.snapshot());
      if (path === '/api/dash') return json(200, store.dash());
      if (path === '/api/status') return json(200, store.status());
      if (path === '/api/gaps') return json(200, { note: 'Generators of 30 MW and up with no place on the map yet', units: store.index.gaps });
      if (path === '/api/grid') return store.grid ? json(200, store.grid) : json(503, { error: store.gridError ?? 'The grid is still downloading' });
      if (path === '/api/regions') return store.regions ? json(200, store.regions) : json(503, { error: store.regionsError ?? 'The region borders are still downloading' });
      if (path === '/api/farms') return json(200, { release: store.farms.release, farms: store.farms.farms });
      if (path === '/api/alerts') return json(200, store.alerts.view());
      if (path.startsWith('/api/replay/')) {
        const date = path.slice(12), no = refuse(date);
        if (no) return json(400, { error: no });
        const job = store.replay.open(date);
        if (job.error) return json(502, { error: job.error });
        if (!job.data) return json(202, { date, done: job.done, total: job.total });
        job.body ??= JSON.stringify(job.data);
        return send(200, 'application/json', job.body, 'private, max-age=3600');
      }
      if (path.startsWith('/api/station/')) {
        const page = await store.station(path.slice(13)).catch((err) => ({ error: err.message }));
        return page ? json(page.error ? 502 : 200, page) : json(404, { error: 'No such station' });
      }
      if (path.startsWith('/api/area/')) {
        const code = path.slice(10).toUpperCase();
        if (!/^[A-Z]{1,2}\d[A-Z\d]?$/.test(code)) return json(400, { error: 'Use the first half of a postcode, like BS1' });
        try { return json(200, await store.area(code)); } catch { return json(404, { error: 'That postcode area was not found in Great Britain' }); }
      }
      if (path === '/metrics') return send(200, 'text/plain; version=0.0.4', metrics(store.snapshot(), store.status(), store.extraMetrics()));
      if (path === '/healthz') return send(200, 'text/plain', 'ok\n');

      const [prefix, dir] = MOUNTS.find(([p]) => path.startsWith(p));
      const rel = path.slice(prefix.length) || 'index.html';
      const file = normalize(join(dir, rel));
      if (!file.startsWith(dir + sep) || !TYPES[extname(file)]) return json(404, { error: 'Not found' });
      // The check above keeps this inside the three public folders.
      // eslint-disable-next-line security/detect-non-literal-fs-filename
      if (!files.has(file)) files.set(file, await readFile(file));
      return send(200, TYPES[extname(file)], files.get(file), prefix === '/vendor/' ? 'public, max-age=86400' : 'no-cache');
    } catch (err) {
      if (err.code === 'ENOENT' || err instanceof URIError) return json(404, { error: 'Not found' });
      console.error(err);
      return json(500, { error: 'Something went wrong' });
    }
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 8050);
  const gridFile = process.env.GRID_FILE ?? join(ROOT, 'cache/grid.json');
  const demo = process.argv.includes('--demo');
  const regionsFile = process.env.REGIONS_FILE ?? join(ROOT, 'cache/regions.json');
  const replayDir = demo ? undefined : process.env.REPLAY_DIR ?? join(ROOT, 'cache/replay');
  const historyFile = demo ? undefined : process.env.HISTORY_FILE ?? join(ROOT, 'cache/history.json');
  const farmsFile = demo ? undefined : process.env.FARMS_FILE ?? join(ROOT, 'cache/farms.json');
  let tls = null;
  try { tls = demo ? null : tlsSettings(process.env, process.env.TLS_DIR ?? join(ROOT, 'cache/tls')); } catch (err) { console.error(`[https] ${err.message}. Carrying on without HTTPS`); }
  if (tls?.domain) process.env.PUBLIC_URL ||= siteUrl(tls);
  // Sample alerts must never reach a real phone.
  const alerts = demo ? {} : { file: process.env.ALERTS_FILE ?? join(ROOT, 'cache/alerts.json'), ...alertSettings(process.env) };
  const feeds = demo ? await import('./demo.mjs') : undefined;
  const store = new Store({ gridFile, historyFile, regionsFile, replayDir, farmsFile, alerts, feeds });
  if (demo) store.alerts.list = feeds.pastAlerts(Date.now());
  store.sample = demo;
  const secure = {};
  const app = createApp(store, secure).listen(port, () => console.log(`gb-grid-live on http://localhost:${port}${demo ? ' (SAMPLE DATA)' : ''}`));
  store.start();
  let safe = null;
  const certificate = tls && new Certificate(tls);
  certificate?.run(async (pair) => {
    if (safe) return safe.setSecureContext(pair);
    const server = createSecureServer({ ...pair, minVersion: 'TLSv1.2' }, createHandler(store));
    await new Promise((ok, no) => {
      server.once('error', (err) => no(new Error(err.code === 'EADDRINUSE' ? `port ${tls.port} is already in use; choose another TLS_PORT` : err.code === 'EACCES' ? `not allowed to use port ${tls.port}; try TLS_PORT=8443` : err.message)));
      server.listen(tls.port, ok);
    });
    safe = server;
    if (tls.domain) secure.url = siteUrl(tls);
    console.log(`[https] open ${tls.domain ? siteUrl(tls) : `https://localhost:${tls.port}`}`);
  });
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { store.stop(); certificate?.stop(); safe?.close(); safe?.closeAllConnections(); app.close(() => process.exit(0)); app.closeAllConnections(); });
}
