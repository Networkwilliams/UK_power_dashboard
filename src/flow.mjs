// Nobody publishes power line by line, so estimate it: a DC power flow for how
// much is on each line, then proportional sharing for which fuel it came from.
import { km } from './grid.mjs';

/** Prepare the biggest connected part of the network for solving. */
export function prepare(grid) {
  const n = grid.nodes.length;
  const root = Array.from({ length: n }, (_, i) => i);
  const find = (i) => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
  for (const e of grid.edges) root[find(e.a)] = find(e.b);
  const size = new Map();
  for (let i = 0; i < n; i++) size.set(find(i), (size.get(find(i)) ?? 0) + 1);
  const main = [...size].sort((a, b) => b[1] - a[1])[0]?.[0];
  const live = grid.nodes.map((_, i) => find(i) === main);
  // b = (kV / 400)^2 / km: higher voltage carries more easily, distance less.
  const edges = grid.edges.map((e, i) => ({ i, a: e.a, b: e.b, y: (e.kv / 400) ** 2 / e.km })).filter((e) => live[e.a]);
  return { n, live, edges, nodes: grid.nodes, lines: grid.edges.length };
}

export function nearest(net, p) {
  let best = -1, dist = Infinity;
  for (let i = 0; i < net.n; i++) {
    if (!net.live[i]) continue;
    const d = km(net.nodes[i], p);
    if (d < dist) [best, dist] = [i, d];
  }
  return [best, dist];
}

const within = (net, p, r) => {
  const hits = [];
  for (let i = 0; i < net.n; i++) if (net.live[i] && km(net.nodes[i], p) <= r) hits.push(i);
  return hits.length ? hits : [nearest(net, p)[0]];
};

/** Conjugate gradient for B θ = P (B is the network Laplacian, ΣP = 0). */
export function solve(net, P, { tol = 1e-6, max = 5000 } = {}) {
  const { n, edges } = net;
  const diag = new Float64Array(n);
  for (const e of edges) { diag[e.a] += e.y; diag[e.b] += e.y; }
  const mul = (x) => {
    const out = new Float64Array(n);
    for (const e of edges) { const f = e.y * (x[e.a] - x[e.b]); out[e.a] += f; out[e.b] -= f; }
    return out;
  };
  const dot = (a, b) => { let s = 0; for (let i = 0; i < n; i++) s += a[i] * b[i]; return s; };
  const scale = (r) => r.map((v, i) => (diag[i] ? v / diag[i] : 0)); // Jacobi preconditioner
  const theta = new Float64Array(n);
  const r = Float64Array.from(P);
  let z = scale(r), rz = dot(r, z), rounds = 0;
  const p = Float64Array.from(z);
  const stop = tol * Math.sqrt(dot(r, r)) || 0;
  while (rounds < max && Math.sqrt(dot(r, r)) > stop) {
    const Ap = mul(p), alpha = rz / dot(p, Ap);
    for (let i = 0; i < n; i++) { theta[i] += alpha * p[i]; r[i] -= alpha * Ap[i]; }
    z = scale(r);
    const next = dot(r, z), beta = next / rz;
    for (let i = 0; i < n; i++) p[i] = z[i] + beta * p[i];
    rz = next; rounds++;
  }
  return { theta, rounds };
}

/**
 * sources: [{ lon, lat, mw, fuel }], negative mw takes power out (exports,
 * pumping). towns: [{ lon, lat, pop }]. Returns MW per line, positive a -> b.
 */
export function powerFlow(net, sources, towns, { townKm = 8 } = {}) {
  const P = new Float64Array(net.n);
  const inject = Array.from({ length: net.n }, () => null);
  let supply = 0;
  for (const s of sources) {
    if (!s.mw) continue;
    const [i] = (s.node !== undefined ? [s.node] : nearest(net, [s.lon, s.lat]));
    P[i] += s.mw; supply += s.mw;
    if (s.mw > 0) { inject[i] ??= {}; inject[i][s.fuel] = (inject[i][s.fuel] ?? 0) + s.mw; }
  }
  // Demand equals supply, shared by population and spread over nearby substations.
  const people = towns.reduce((sum, t) => sum + t.pop, 0);
  for (const t of towns) {
    const at = within(net, [t.lon, t.lat], townKm * Math.max(1, Math.sqrt(t.pop / 1e6)));
    for (const i of at) P[i] -= (supply * t.pop) / people / at.length;
  }
  const { theta, rounds } = solve(net, P);

  const mw = new Float64Array(net.lines);
  const incoming = Array.from({ length: net.n }, () => []);
  for (const e of net.edges) {
    const f = e.y * (theta[e.a] - theta[e.b]);
    mw[e.i] = f;
    if (f > 0) incoming[e.b].push([e.a, f]); else if (f < 0) incoming[e.a].push([e.b, -f]);
  }
  // Power runs from high θ to low θ, so visiting nodes in that order means
  // everything arriving at a node is already labelled when we reach it.
  const mix = Array.from({ length: net.n }, () => ({}));
  const order = [...theta.keys()].filter((i) => net.live[i]).sort((a, b) => theta[b] - theta[a]);
  for (const i of order) {
    const got = { ...inject[i] };
    for (const [from, f] of incoming[i]) for (const [fuel, share] of Object.entries(mix[from])) got[fuel] = (got[fuel] ?? 0) + f * share;
    const total = Object.values(got).reduce((a, b) => a + b, 0);
    if (total > 0) for (const k in got) mix[i][k] = got[k] / total;
  }
  const lines = [];
  for (const e of net.edges) {
    if (Math.abs(mw[e.i]) < 1) continue;
    const from = mw[e.i] > 0 ? e.a : e.b;
    const top = Object.entries(mix[from]).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => [k, +v.toFixed(2)]);
    lines.push([e.i, Math.round(mw[e.i]), top]);
  }
  return { lines, supply: Math.round(supply), rounds };
}
