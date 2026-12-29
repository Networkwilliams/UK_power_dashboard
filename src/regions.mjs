// Borders of the 14 network regions, from NESO's open data, so the map can
// colour each by its carbon intensity. Downloaded once and kept.
import { getJson } from './http.mjs';
import { simplify } from './grid.mjs';

const BASE = 'https://api.neso.energy/dataset/0e377f16-95e9-4c15-a1fc-49e06a39cfa0/resource';
const FILES = [
  `${BASE}/1c6a7dc0-1b6c-443a-bc67-5f7125649434/download/gb-dno-license-areas-20240503-as-geojson.geojson`,
  `${BASE}/e96db306-aaa8-45be-aecd-65b34d38923a/download/dno_license_areas_20200506.geojson`,
];

// Carbon Intensity API region -> [number on every electricity bill, GSP group, words in the name]
const KEYS = {
  1: [17, 'P', /north(ern)? scotland|hydro/i], 2: [18, 'N', /south(ern)? scotland|central.*scotland|sp distribution/i], 3: [16, 'G', /north west/i], 4: [15, 'F', /north east/i],
  5: [23, 'M', /yorkshire/i], 6: [13, 'D', /mersey|manweb/i], 7: [21, 'K', /south wales/i], 8: [14, 'E', /west midlands/i], 9: [11, 'B', /east midlands/i],
  10: [10, 'A', /east(ern)? england|eastern power|^east$/i], 11: [22, 'L', /south west/i], 12: [20, 'H', /southern electric|^south(ern)? england/i], 13: [12, 'C', /london/i], 14: [19, 'J', /south east/i],
};
/** Work out which region a feature is, whichever labels the file uses. */
export function regionId(props) {
  const v = Object.values(props ?? {});
  for (const [id, [n]] of Object.entries(KEYS)) if (Object.entries(props ?? {}).some(([k, x]) => /id|mpan|dno|code/i.test(k) && Number(x) === n)) return +id;
  for (const [id, [, g]] of Object.entries(KEYS)) if (v.some((x) => x === `_${g}`)) return +id;
  for (const [id, [, , re]] of Object.entries(KEYS)) if (v.some((x) => typeof x === 'string' && re.test(x))) return +id;
  return null;
}

/** British National Grid (metres) to longitude and latitude, good to a few metres. */
export function fromOsgb(E, N) {
  const rad = Math.PI / 180, a = 6377563.396, b = 6356256.909, F = 0.9996012717, p0 = 49 * rad, l0 = -2 * rad, e2 = 1 - (b * b) / (a * a), n = (a - b) / (a + b);
  let p = p0, M = 0;
  do {
    p += (N + 100000 - M) / (a * F);
    const d = p - p0, s = p + p0;
    M = b * F * ((1 + n + 1.25 * n ** 2 + 1.25 * n ** 3) * d - (3 * n + 3 * n ** 2 + 2.625 * n ** 3) * Math.sin(d) * Math.cos(s) + (1.875 * (n ** 2 + n ** 3)) * Math.sin(2 * d) * Math.cos(2 * s) - (35 / 24) * n ** 3 * Math.sin(3 * d) * Math.cos(3 * s));
  } while (Math.abs(N + 100000 - M) > 0.001);
  const w = 1 - e2 * Math.sin(p) ** 2, nu = (a * F) / Math.sqrt(w), rho = (a * F * (1 - e2)) / w ** 1.5, eta = nu / rho - 1, t = Math.tan(p), c = 1 / Math.cos(p), x = E - 400000;
  const lat = p - (t / (2 * rho * nu)) * x ** 2 + (t / (24 * rho * nu ** 3)) * (5 + 3 * t ** 2 + eta - 9 * t ** 2 * eta) * x ** 4;
  const lon = l0 + (c / nu) * x - (c / (6 * nu ** 3)) * (nu / rho + 2 * t ** 2) * x ** 3 + (c / (120 * nu ** 5)) * (5 + 28 * t ** 2 + 24 * t ** 4) * x ** 5;
  // Airy to WGS84 by the standard seven-parameter shift.
  const v = a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
  const [X, Y, Z] = [v * Math.cos(lat) * Math.cos(lon), v * Math.cos(lat) * Math.sin(lon), v * (1 - e2) * Math.sin(lat)];
  const s = 1 - 20.4894e-6, [rx, ry, rz] = [0.1502, 0.247, 0.8421].map((q) => (q / 3600) * rad);
  const X2 = 446.448 + X * s - rz * Y + ry * Z, Y2 = -125.157 + rz * X + Y * s - rx * Z, Z2 = 542.06 - ry * X + rx * Y + Z * s;
  const A = 6378137, E2 = 0.00669438, h = Math.hypot(X2, Y2);
  let q = Math.atan2(Z2, h * (1 - E2));
  for (let i = 0; i < 6; i++) q = Math.atan2(Z2 + E2 * (A / Math.sqrt(1 - E2 * Math.sin(q) ** 2)) * Math.sin(q), h);
  return [Math.atan2(Y2, X2) / rad, q / rad];
}

const area = (r) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
/** Slim the file down to what a country-wide map needs. */
export function toRegions(geo) {
  const features = [];
  for (const f of geo.features) {
    const id = regionId(f.properties);
    if (!id || !f.geometry) continue;
    const polys = f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [f.geometry.coordinates];
    const metres = Math.abs(polys[0][0][0][0]) > 400;
    const kept = polys.map((rings) => rings.map((ring) => {
      // A closed ring starts and ends at one point, so simplify it as two halves.
      const pts = ring.map((p) => (metres ? fromOsgb(p[0], p[1]) : [p[0], p[1]])), h = pts.length >> 1;
      return [...simplify(pts.slice(0, h + 1), 0.006).slice(0, -1), ...simplify(pts.slice(h), 0.006)].map(([x, y]) => [+x.toFixed(3), +y.toFixed(3)]);
    }).filter((r) => r.length >= 4 && area(r) > 0.0004)).filter((r) => r.length);
    if (kept.length) features.push({ type: 'Feature', id, properties: { id }, geometry: { type: 'MultiPolygon', coordinates: kept } });
  }
  return { type: 'FeatureCollection', features };
}

export async function downloadRegions(get = getJson) {
  let last;
  for (const url of FILES) {
    try {
      const out = toRegions(await get(url, { timeout: 120_000 }));
      const n = new Set(out.features.map((f) => f.properties.id)).size;
      if (n === 14) return out;
      last = new Error(`recognised only ${n} of 14 regions`);
    } catch (err) { last = err; }
  }
  throw last;
}
