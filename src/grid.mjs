// The transmission network, from OpenStreetMap via the Overpass API.
import { getJson } from './http.mjs';

const OVERPASS = process.env.OVERPASS_URL ?? 'https://overpass-api.de/api/interpreter';
// All 400 and 275 kV lines in Great Britain, plus Scotland's 132 kV, which is
// part of the transmission system there.
export const QUERY = `[out:json][timeout:180];
area["ISO3166-1"="GB"][admin_level=2]->.gb;
area["ISO3166-2"="GB-SCT"]->.sct;
(
  way["power"~"^(line|cable)$"]["voltage"~"(^|;)(400000|275000)(;|$)"](area.gb);
  way["power"~"^(line|cable)$"]["voltage"~"(^|;)132000(;|$)"](area.sct);
);
out body geom qt;
(
  way["power"="substation"]["voltage"~"(400000|275000)"](area.gb);
  relation["power"="substation"]["voltage"~"(400000|275000)"](area.gb);
  way["power"="substation"]["voltage"~"132000"](area.sct);
);
out tags bb qt;`;

export function km([x1, y1], [x2, y2]) {
  const r = Math.PI / 180;
  return 6371 * Math.hypot((x2 - x1) * r * Math.cos(((y1 + y2) / 2) * r), (y2 - y1) * r);
}
const lengthKm = (path) => path.slice(1).reduce((sum, p, i) => sum + km(path[i], p), 0);

/** Douglas-Peucker in degrees; tolerance about 200 m. */
export function simplify(path, tol = 0.002) {
  if (path.length < 3) return path;
  const [a, b] = [path[0], path.at(-1)];
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const len = Math.hypot(dx, dy);
  let worst = 0, at = 0;
  for (let i = 1; i < path.length - 1; i++) {
    const [px, py] = [path[i][0] - a[0], path[i][1] - a[1]];
    const d = len ? Math.abs(px * dy - py * dx) / len : Math.hypot(px, py);
    if (d > worst) [worst, at] = [d, i];
  }
  if (worst <= tol) return [a, b];
  return [...simplify(path.slice(0, at + 1), tol).slice(0, -1), ...simplify(path.slice(at), tol)];
}

/** Turn an Overpass reply into { nodes: [[lon,lat]], edges: [{a,b,kv,km,path}] }. */
export function toNetwork(elements, { snapKm = 0.35 } = {}) {
  const ni = ([x, y]) => x < -5.3 && y > 54 && y < 55.35; // Northern Ireland is a separate grid
  const subs = elements.filter((e) => e.tags?.power === 'substation' && e.bounds).map((e) => e.bounds);
  const ways = elements.filter((e) => e.geometry && e.nodes && /^(line|cable)$/.test(e.tags?.power ?? ''))
    // HVDC links are controlled, not free-flowing, so they stay out of the AC model.
    .filter((e) => !/^0(;|$)/.test(e.tags.frequency ?? ''))
    .map((e) => ({
      ids: e.nodes, path: e.geometry.map((g) => [g.lon, g.lat]),
      kv: Math.max(...e.tags.voltage.split(';').map(Number).filter(Number.isFinite)) / 1000,
    }))
    .filter((w) => w.path.length > 1 && !ni(w.path[0]));

  // Split each way wherever another one ends or shares a point with it (a tee).
  const uses = new Map();
  for (const w of ways) for (const id of new Set(w.ids)) uses.set(id, (uses.get(id) ?? 0) + 1);
  const pieces = [];
  for (const w of ways) {
    let from = 0;
    for (let i = 1; i < w.ids.length; i++) {
      if (i < w.ids.length - 1 && uses.get(w.ids[i]) < 2) continue;
      pieces.push({ ends: [w.ids[from], w.ids[i]], path: w.path.slice(from, i + 1), kv: w.kv });
      from = i;
    }
  }

  // Name each end: the substation it lands in, else a cluster of nearby ends.
  const nodes = [], names = new Map(), cells = new Map(), subNode = new Map();
  const pad = snapKm / 111;
  const place = (osm, p) => {
    if (names.has(osm)) return names.get(osm);
    const s = subs.findIndex((b) => p[0] > b.minlon - pad * 1.7 && p[0] < b.maxlon + pad * 1.7 && p[1] > b.minlat - pad && p[1] < b.maxlat + pad);
    let n;
    if (s >= 0) {
      n = subNode.get(s) ?? nodes.push([(subs[s].minlon + subs[s].maxlon) / 2, (subs[s].minlat + subs[s].maxlat) / 2]) - 1;
      subNode.set(s, n);
    } else {
      const [cx, cy] = [Math.round(p[0] / 0.005), Math.round(p[1] / 0.003)];
      for (let i = -1; i <= 1 && n === undefined; i++) for (let j = -1; j <= 1; j++) {
        const near = (cells.get(`${cx + i},${cy + j}`) ?? []).find((k) => km(nodes[k], p) < 0.15);
        if (near !== undefined) { n = near; break; }
      }
      if (n === undefined) {
        n = nodes.push(p) - 1;
        const key = `${cx},${cy}`;
        cells.set(key, [...(cells.get(key) ?? []), n]);
      }
    }
    names.set(osm, n);
    return n;
  };
  let edges = pieces.map((p) => ({ a: place(p.ends[0], p.path[0]), b: place(p.ends[1], p.path.at(-1)), kv: p.kv, path: p.path }))
    .filter((e) => e.a !== e.b);
  edges = mergeChains(edges, new Set(subNode.values()));
  return compact(nodes, edges);
}

/** Join runs of line through points where nothing else happens. */
function mergeChains(edges, fixed) {
  const at = new Map();
  const link = (n, e) => at.set(n, (at.get(n) ?? new Set()).add(e));
  edges.forEach((e) => { link(e.a, e); link(e.b, e); });
  const alive = new Set(edges);
  for (const [n, set] of at) {
    if (fixed.has(n) || set.size !== 2) continue;
    const [e, f] = [...set];
    if (e.kv !== f.kv) continue;
    const [pe, pf] = [e.b === n ? e.path : [...e.path].reverse(), f.a === n ? f.path : [...f.path].reverse()];
    const [a, b] = [e.b === n ? e.a : e.b, f.a === n ? f.b : f.a];
    if (a === b) continue;
    const m = { a, b, kv: e.kv, path: [...pe, ...pf.slice(1)] };
    for (const old of [e, f]) { alive.delete(old); at.get(old.a).delete(old); at.get(old.b).delete(old); }
    alive.add(m); link(a, m); link(b, m);
  }
  return [...alive];
}

/** Round, simplify and renumber, dropping unused nodes. */
export function compact(nodes, edges) {
  const map = new Map(), kept = [];
  const r = ([x, y]) => [+x.toFixed(4), +y.toFixed(4)];
  const id = (n) => map.get(n) ?? (map.set(n, kept.push(r(nodes[n])) - 1), kept.length - 1);
  const out = edges.map((e) => ({ a: id(e.a), b: id(e.b), kv: e.kv, km: +Math.max(0.1, lengthKm(e.path)).toFixed(2), path: simplify(e.path).map(r) }));
  return { nodes: kept, edges: out };
}

export async function downloadGrid(get = getJson) {
  const reply = await get(OVERPASS, { body: new URLSearchParams({ data: QUERY }), timeout: 240_000, retries: 2 });
  if (reply.remark) throw new Error(`Overpass: ${reply.remark}`);
  const net = toNetwork(reply.elements);
  if (net.edges.length < 100) throw new Error(`Only ${net.edges.length} lines came back; keeping the old grid`);
  return { source: '© OpenStreetMap contributors, ODbL 1.0', built: new Date().toISOString(), ...net };
}
