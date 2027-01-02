import * as maplibregl from '/vendor/maplibre-gl.mjs';
import { icon, addIcons } from '/icons.js';
import { carbon, gradient } from '/ramp.js';
import { CORNERS, skyImage, solarFarms } from '/sky.js';
import { setupAlerts } from '/alerts.js';
import { setupDetail, googleMaps } from '/detail.js';
import { setupReplay } from '/replay.js';
import { setupStation, setupArea } from '/places.js';
import { bulbs, cityUse, roughly } from '/usage.js';

const FUELS = { wind: 'Wind', gas: 'Gas', nuclear: 'Nuclear', biomass: 'Biomass', solar: 'Solar', hydro: 'Hydro', storage: 'Storage', imports: 'Imports', other: 'Other' };
const css = getComputedStyle(document.documentElement);
const COLOUR = Object.fromEntries(Object.keys(FUELS).map((f) => [f, css.getPropertyValue(`--${f}`).trim()]));
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const gw = (mw) => `${(mw / 1000).toFixed(Math.abs(mw) < 9950 ? 2 : 1)} GW`;
const power = (mw) => (Math.abs(mw) >= 1000 ? gw(mw) : `${Math.round(mw)} MW`);
const clock = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
const getJson = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.json(); };
const points = (list, props) => ({ type: 'FeatureCollection', features: list.map((x) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [x.lon, x.lat] }, properties: props(x) })) });
const none = points([], () => ({}));

let snap = null, grid = null, liveSnap = null, farms = [], usage = null, cities = [], drawBulb = null;
// /stream is the wall made safe to broadcast: nothing on it can show where you live.
const stream = location.pathname.startsWith('/stream'), wall = stream || location.pathname.startsWith('/wall');

/* ---------- map ---------- */
const byFuel = ['match', ['get', 'fuel'], ...Object.entries(COLOUR).flat(), COLOUR.other];
const lines = (list, coords, props) => ({ type: 'FeatureCollection', features: list.map((x, i) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords(x) }, properties: props(x, i) })) });
// Radius follows the square root of output, so the area of a light is its power.
const lightSize = (k, min) => ['interpolate', ['exponential', 1.5], ['zoom'],
  4.5, ['max', min, ['*', 0.21 * k, ['sqrt', ['get', 'mw']]]],
  7, ['max', min * 1.4, ['*', 0.4 * k, ['sqrt', ['get', 'mw']]]],
  11, ['max', min * 2, ['*', 0.9 * k, ['sqrt', ['get', 'mw']]]]];
const small = matchMedia('(max-width: 760px)');
const map = new maplibregl.Map({
  container: 'map',
  hash: 'view', // links look like #view=zoom/lat/lng
  center: small.matches ? [-3, 54.6] : [-2.2, 54.9], zoom: small.matches ? 4.3 : 5.15, minZoom: 3.8, maxZoom: 16, dragRotate: false,
  attributionControl: false,
  style: {
    version: 8,
    sources: {
      land: { type: 'geojson', data: '/data/land.json' },
      water: { type: 'geojson', data: '/data/sea.json', attribution: 'Natural Earth' },
      regions: { type: 'geojson', data: none },
      sky: { type: 'image', url: skyImage(Date.now()), coordinates: CORNERS },
      farms: { type: 'geojson', data: none },
      lines: { type: 'geojson', data: none, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' },
      links: { type: 'geojson', data: none },
      cables: { type: 'geojson', data: none },
      stations: { type: 'geojson', data: none, attribution: 'BMRS data © Elexon Limited' },
      landings: { type: 'geojson', data: none },
      idle: { type: 'geojson', data: none },
      cuts: { type: 'geojson', data: none },
      cities: { type: 'geojson', data: none },
    },
    layers: [
      { id: 'sea', type: 'background', paint: { 'background-color': css.getPropertyValue('--sea').trim() } },
      // Shallow water lightens towards the coast; beyond the shelf, real depth darkens it.
      { id: 'shelf', type: 'fill', source: 'water', filter: ['has', 'band'], paint: { 'fill-antialias': false, 'fill-color': '#2b7f9c', 'fill-opacity': ['interpolate', ['linear'], ['get', 'band'], 1, 0.045, 8, 0.085] } },
      { id: 'deep', type: 'fill', source: 'water', filter: ['has', 'depth'], paint: { 'fill-antialias': false, 'fill-color': ['match', ['get', 'depth'], 200, '#06101c', 1000, '#050c17', 2000, '#040912', '#03070e'], 'fill-opacity': 0.82 } },
      { id: 'depth-lines', type: 'line', source: 'water', filter: ['has', 'depth'], paint: { 'line-color': '#2f6580', 'line-width': 0.7, 'line-opacity': 0.42 } },
      { id: 'surf', type: 'line', source: 'land', paint: { 'line-color': '#4fb4cf', 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 5, 9, 14], 'line-blur': ['interpolate', ['linear'], ['zoom'], 5, 5, 9, 14], 'line-opacity': 0.34 } },
      { id: 'land', type: 'fill', source: 'land', paint: { 'fill-color': ['match', ['get', 'iso'], 'GBR', '#131d29', '#0e161f'] } },
      { id: 'sky', type: 'raster', source: 'sky', paint: { 'raster-fade-duration': 0, 'raster-opacity': 0.9 } },
      { id: 'carbon', type: 'fill', source: 'regions', layout: { visibility: 'none' }, paint: { 'fill-color': ['to-color', ['feature-state', 'colour'], 'rgba(0,0,0,0)'], 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 9, 0.8, 11, 0.3] } },
      { id: 'carbon-edge', type: 'line', source: 'regions', layout: { visibility: 'none' }, paint: { 'line-color': '#0a1320', 'line-width': 1.4 } },
      { id: 'coast', type: 'line', source: 'land', paint: { 'line-color': ['match', ['get', 'iso'], 'GBR', '#5f93ab', '#33566a'], 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.7, 10, 1.4] } },
      { id: 'lines', type: 'line', source: 'lines', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#4d6880', 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.5, 9, 1.3], 'line-opacity': ['match', ['get', 'kv'], 400, 0.7, 0.45] } },
      // A soft band under each line: wider and brighter where the model puts more power.
      { id: 'lines-glow', type: 'line', source: 'lines', filter: ['>', ['get', 'mw'], 0], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': byFuel, 'line-blur': ['interpolate', ['linear'], ['zoom'], 5, 4, 9, 9], 'line-opacity': ['interpolate', ['linear'], ['get', 'mw'], 0, 0.05, 3000, 0.36], 'line-width': ['interpolate', ['linear'], ['zoom'], 5, ['interpolate', ['linear'], ['get', 'mw'], 0, 2, 4000, 9], 9, ['interpolate', ['linear'], ['get', 'mw'], 0, 5, 4000, 22]] } },
      { id: 'farms', type: 'circle', source: 'farms', paint: { 'circle-color': COLOUR.solar, 'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, ['interpolate', ['linear'], ['get', 'mw'], 0, 1, 20, 3.4], 9, ['interpolate', ['linear'], ['get', 'mw'], 0, 2, 50, 11]], 'circle-blur': 0.5, 'circle-opacity': ['interpolate', ['linear'], ['get', 'share'], 0, 0.12, 0.03, 0.55, 0.35, 1] } },
      { id: 'links', type: 'line', source: 'links', paint: { 'line-color': byFuel, 'line-width': 0.8, 'line-opacity': 0.3 } },
      { id: 'cables', type: 'line', source: 'cables', paint: { 'line-color': COLOUR.imports, 'line-width': 0.9, 'line-opacity': 0.35 } },
      { id: 'lines-hit', type: 'line', source: 'lines', paint: { 'line-width': 12, 'line-opacity': 0 } },
      { id: 'cables-hit', type: 'line', source: 'cables', paint: { 'line-width': 14, 'line-opacity': 0 } },
      { id: 'halo', type: 'circle', source: 'stations', paint: { 'circle-color': byFuel, 'circle-blur': 1, 'circle-opacity': 0.42, 'circle-radius': lightSize(3.1, 3.5) } },
      { id: 'stations', type: 'circle', source: 'stations', paint: { 'circle-color': byFuel, 'circle-radius': lightSize(1, 1.3) } },
      { id: 'plugs', type: 'symbol', source: 'landings', layout: { 'icon-image': 'icon-imports', 'icon-padding': 1, 'icon-size': ['interpolate', ['linear'], ['zoom'], 5, 0.5, 9, 0.9] } },
      // Not generating: still on the map, but dim, and the first to give way.
      { id: 'idle', type: 'symbol', source: 'idle', minzoom: 5, layout: { visibility: wall ? 'none' : 'visible', 'icon-image': ['concat', 'off-', ['get', 'fuel']], 'symbol-sort-key': ['-', 0, ['get', 'capacity']], 'icon-padding': 1, 'icon-size': ['interpolate', ['linear'], ['zoom'], 5, 0.5, 9, 0.95] } },
      // Where badges would overlap, the bigger station wins and the rest stay as lights until you zoom in.
      { id: 'badges', type: 'symbol', source: 'stations', layout: { 'icon-image': ['concat', 'icon-', ['get', 'fuel']], 'symbol-sort-key': ['-', 0, ['get', 'mw']], 'icon-padding': 1, 'icon-size': ['interpolate', ['linear'], ['zoom'], 5, ['interpolate', ['linear'], ['sqrt', ['get', 'mw']], 0, 0.46, 45, 0.95], 9, ['interpolate', ['linear'], ['sqrt', ['get', 'mw']], 0, 0.8, 45, 1.5]] } },
      // Biggest first. The smaller ones wait until there is room for them.
      { id: 'cities', type: 'symbol', source: 'cities', filter: ['>=', ['zoom'], ['get', 'from']], layout: { visibility: wall ? 'none' : 'visible', 'icon-image': ['concat', 'city-', ['get', 'id']], 'icon-anchor': 'top', 'icon-offset': [0, -15], 'icon-padding': 0, 'symbol-sort-key': ['get', 'rank'] } },
      { id: 'cuts', type: 'circle', source: 'cuts', layout: { visibility: 'none' }, paint: { 'circle-radius': ['interpolate', ['linear'], ['get', 'customers'], 0, 5, 1000, 16], 'circle-color': '#ff5a52', 'circle-opacity': 0.2, 'circle-stroke-color': '#ff7a70', 'circle-stroke-width': 1.5 } },
    ],
  },
});
// The panel floats over the map, so centre the view on what it leaves uncovered.
const pad = () => wall || map.setPadding(small.matches ? { left: 0, bottom: innerHeight * 0.44 } : { left: 372, bottom: document.body.classList.contains('replaying') ? 120 : 0 });
pad();
small.addEventListener('change', pad);
map.touchZoomRotate.disableRotation();
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
// Opens whatever the map is showing in Google Maps, as satellite pictures.
const outside = Object.assign(document.createElement('a'), { target: '_blank', rel: 'noopener', className: 'outside', textContent: 'Satellite', title: 'Open this view in Google Maps' });
outside.setAttribute('aria-label', 'Open this view in Google Maps satellite');
// Google counts zoom from tiles half the size, so it is one step further on.
const aim = () => { const c = map.getCenter(); outside.href = googleMaps(c.lat, c.lng, map.getZoom() + 1); };
map.on('moveend', aim); aim();
map.addControl({ onAdd: () => { const d = document.createElement('div'); d.className = 'maplibregl-ctrl maplibregl-ctrl-group'; d.append(outside); return d; }, onRemove() {} }, 'top-right');
map.addControl(new maplibregl.AttributionControl({ compact: true }));

const popup = new maplibregl.Popup({ closeButton: false, maxWidth: '300px' });
const card = {
  stations: (p) => {
    const s = findStation(p.id);
    if (!s) return '';
    if (s.mw <= 0) return `<b>${esc(s.name)}</b><p style="--c:${COLOUR[s.fuel]}">${icon(s.fuel)}${FUELS[s.fuel]}, ${power(s.capacity)} at full power</p><p class="quiet">${idleText(s)}</p>`;
    if (s.irish) return `<b>${esc(s.name)}</b><p style="--c:${COLOUR[s.fuel]}">${icon(s.fuel)}${FUELS[s.fuel]}, ${power(s.mw)} scheduled now</p><p class="quiet">Click for more</p>`;
    const told = s.units.some((u) => u.instructed);
    return `<b>${esc(s.name)}</b><p style="--c:${COLOUR[s.fuel]}">${icon(s.fuel)}${FUELS[s.fuel]}, ${power(s.mw)} ${s.past ? 'then' : 'now'}</p>
      <p class="quiet">Planned ${power(s.plan)}${s.capacity ? `, capacity ${power(s.capacity)}` : ''}</p>
      ${told ? `<p class="quiet">Under control room instruction${s.mw < s.plan ? ': turned down' : s.mw > s.plan ? ': turned up' : ''}</p>` : ''}
      <p class="quiet">Click for its history</p>`;
  },
  'cables-hit': (p) => `<b>${esc(p.name)}</b><p style="--c:${COLOUR.imports}">${icon('imports')}${p.mw >= 0 ? 'Importing' : 'Exporting'} ${power(Math.abs(p.mw))} ${p.mw >= 0 ? 'from' : 'to'} ${esc(p.country)}</p>`,
  cuts: (p) => `<b>${p.planned ? 'Planned work' : 'Power cut'}</b><p>${esc(p.area)}: about ${p.customers} customer${p.customers === 1 ? '' : 's'}</p><p class="quiet">${esc(p.source)}, since ${esc(String(p.since ?? '').slice(0, 16).replace('T', ' '))}</p>`,
  'lines-hit': (p) => {
    const f = snap?.flow?.lines.find((l) => l[0] === p.i);
    return f ? `<b>${p.kv} kV line</b><p>About ${power(Math.abs(f[1]))} in our model</p><p class="quiet">${f[2].map(([k, v]) => `${FUELS[k]} ${Math.round(v * 100)}%`).join(', ')}. An illustration, not a measurement.</p>` : '';
  },
};
card.farms = (p) => `<b>${esc(p.name)}</b><p style="--c:${COLOUR.solar}">${icon('solar')}Solar farm, ${Math.round(p.size)} MW at full power</p><p class="quiet">About ${p.mw < 1 ? p.mw.toFixed(1) : Math.round(p.mw)} MW, estimated from the sun and national output</p>`;
card.carbon = (p) => { const r = snap.carbon?.regions.find((x) => x.id === p.id), name = liveSnap?.carbon?.regions.find((x) => x.id === p.id)?.name; return r ? `<b>${esc(name ?? 'This region')}</b><p>${r.intensity} grams of CO₂ per kWh</p>` : ''; };
/** Why a station shows no output. */
const idleText = (s) => (s.unmetered ? 'Nobody publishes its output on its own. It is part of the small wind farms estimate.' : s.building ? 'Still being built.' : s.mw < 0 ? `Charging at ${power(-s.mw)} ${s.past ? 'then' : 'now'}.` : `Not generating ${s.past ? 'then' : 'now'}.`);
const findStation = (id) => snap?.stations?.list.find((x) => x.id === id) ?? snap?.irishStations?.find((x) => x.id === id);
card.cities = (p) => { const c = cities.find((x) => x.id === p.id); return c ? `<b>${esc(c.name)}</b><p>Using about ${roughly(c.mw)} ${snap.replay ? 'then' : 'now'}</p><p class="quiet">An estimate. Click for more</p>` : ''; };
card.badges = card.idle = card.stations;
card.plugs = card['cables-hit'];
const HIT = ['cuts', 'cities', 'badges', 'plugs', 'stations', 'idle', 'cables-hit', 'farms', 'lines-hit', 'carbon'];
const inspect = (e) => {
  const hits = map.queryRenderedFeatures(e.point, { layers: HIT });
  const hit = HIT.map((id) => hits.find((f) => f.layer.id === id)).find(Boolean);
  map.getCanvas().style.cursor = hit ? 'pointer' : '';
  const html = hit && card[hit.layer.id](hit.properties);
  if (!html) return popup.remove();
  popup.setLngLat(hit.geometry.type === 'Point' ? hit.geometry.coordinates : e.lngLat).setHTML(html).addTo(map);
};
map.on('mousemove', inspect);
map.on('click', (e) => {
  const town = !wall && map.queryRenderedFeatures(e.point, { layers: ['cities'] })[0];
  if (town) { popup.remove(); return openCity(town.properties.id); }
  const hit = map.queryRenderedFeatures(e.point, { layers: ['badges', 'stations', 'idle'] })[0], s = hit && findStation(hit.properties.id);
  // With no units of its own there is no history to open.
  if (!s || wall || (s.units && !s.units.length && !s.past)) return inspect(e);
  popup.remove(); stationPage.show(s);
});

/* ---------- layer switches ---------- */
const shown = (name) => document.querySelector(`[data-layer="${name}"]`).checked;
let detail = null;
$('layers').addEventListener('change', (e) => {
  const { layer } = e.target.dataset;
  if (layer === 'detail') detail?.set(e.target.checked);
  const parts = { stations: ['stations', 'halo', 'badges', 'plugs', 'idle'], cuts: ['cuts'], cities: ['cities'], flow: ['lines-glow', 'links'], sky: ['sky', 'farms'], carbon: ['carbon', 'carbon-edge'] }[layer] ?? [];
  if (layer === 'cities') document.body.classList.toggle('cities-on', e.target.checked);
  if (layer === 'carbon') $('carbon-key').hidden = !e.target.checked || wall;
  for (const id of parts) map.setLayoutProperty(id, 'visibility', e.target.checked ? 'visible' : 'none');
  redraw = true;
});

/* ---------- moving power and wind, drawn over the map ---------- */
const canvas = $('flow'), ctx = canvas.getContext('2d');
const still = matchMedia('(prefers-reduced-motion: reduce)');
let paths = [], redraw = true;

function resize() {
  const r = map.getContainer().getBoundingClientRect(), d = devicePixelRatio || 1;
  canvas.width = r.width * d; canvas.height = r.height * d;
  ctx.setTransform(d, 0, 0, d, 0, 0);
  redraw = true;
}
/** One soft dot per fuel, drawn once and stamped many times. */
const LIGHT = Object.fromEntries(Object.entries(COLOUR).map(([f, c]) => {
  const dot = document.createElement('canvas'), g = dot.getContext('2d');
  dot.width = dot.height = 48;
  const glow = g.createRadialGradient(24, 24, 0, 24, 24, 24);
  glow.addColorStop(0, '#fff'); glow.addColorStop(0.16, c); glow.addColorStop(0.32, `${c}77`); glow.addColorStop(1, `${c}00`);
  g.fillStyle = glow; g.fillRect(0, 0, 48, 48);
  return [f, dot];
}));
/** Everything that carries power: transmission lines, farms joining them, cables abroad. */
function routes() {
  const out = [];
  if (grid && snap?.flow) {
    for (const [i, mw, mix] of snap.flow.lines) out.push({ path: grid.edges[i].path, mw, mix, i });
    snap.flow.links.forEach((l, k) => out.push({ path: [l.from, l.to], mw: l.mw, mix: [[l.fuel, 1]], i: k + 0.5 }));
  }
  // `far` is the other country, so an import runs far -> at.
  (snap?.interconnectors ?? []).forEach((c, k) => { if (c.mw) out.push({ path: [c.far, c.at], mw: c.mw, mix: [['imports', 1]], i: k + 0.25 }); });
  return out;
}
/** Screen positions of each route. Redone only when the view or data changes. */
function project() {
  redraw = false; paths = [];
  if (!snap || !shown('flow')) return;
  const { clientWidth: w, clientHeight: h } = map.getContainer();
  const near = Math.min(1.8, Math.max(0.8, 0.8 + (map.getZoom() - 5) * 0.22));
  for (const { path, mw, mix, i } of routes()) {
    let pts = path.map((p) => map.project(p));
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    if (Math.max(...xs) < -40 || Math.min(...xs) > w + 40 || Math.max(...ys) < -40 || Math.min(...ys) > h + 40) continue;
    if (mw < 0) pts = pts.reverse();
    const at = [0];
    for (let k = 1; k < pts.length; k++) at.push(at[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y));
    // Square root, so small lines still move and big ones do not blur.
    const strength = Math.min(2.2, Math.sqrt(Math.abs(mw) / 1000));
    paths.push({ pts, at, len: at.at(-1), mix, speed: 8 + strength * 15, gap: Math.max(6.5, 17 - strength * 6) * near, size: (2.7 + strength * 1.5) * near, seed: (i * 0.618) % 1 });
  }
}
const pick = (mix, u) => { let s = 0; for (const [f, v] of mix) if (u < (s += v)) return f; return mix[0]?.[0] ?? 'other'; };
function drawFlow(time) {
  ctx.globalCompositeOperation = 'lighter';
  const w = canvas.clientWidth, h = canvas.clientHeight;
  for (const p of paths) {
    if (p.len < 3) continue;
    const shift = (time * p.speed) / p.gap + p.seed;
    const first = Math.floor(shift);
    for (let d = (shift - first) * p.gap, n = first; d < p.len; d += p.gap, n--) {
      let k = 1;
      while (p.at[k] < d) k++;
      const u = (d - p.at[k - 1]) / (p.at[k] - p.at[k - 1] || 1), [a, b] = [p.pts[k - 1], p.pts[k]];
      const x = a.x + (b.x - a.x) * u, y = a.y + (b.y - a.y) * u;
      if (x < -20 || y < -20 || x > w + 20 || y > h + 20) continue;
      ctx.drawImage(LIGHT[pick(p.mix, (((n * 0.618034 + p.seed) % 1) + 1) % 1)] ?? LIGHT.other, x - p.size, y - p.size, p.size * 2, p.size * 2);
    }
  }
  ctx.globalCompositeOperation = 'source-over';
}
/* Wind: streaks that drift with the forecast wind at turbine height. */
let field = null, streaks = [], lastWind = 0;
function readWind(points) {
  const lats = [...new Set(points.map((p) => p.lat))].sort((a, b) => a - b), lons = [...new Set(points.map((p) => p.lon))].sort((a, b) => a - b);
  const at = new Map(points.map((p) => { const a = ((p.from + 180) * Math.PI) / 180; return [`${p.lat},${p.lon}`, [Math.sin(a) * p.speed, Math.cos(a) * p.speed]]; }));
  field = { lats, lons, at };
}
/** Wind [east, north] in m/s between the four nearest forecast points. */
function windAt(lon, lat) {
  const { lats, lons, at } = field;
  const cell = (list, v) => { const k = Math.min(list.length - 2, Math.max(0, list.findIndex((x) => x > v) - 1)); return [k, Math.min(1, Math.max(0, (v - list[k]) / (list[k + 1] - list[k])))]; };
  const [i, u] = cell(lats, lat), [j, v] = cell(lons, lon);
  const g = (a, b) => at.get(`${lats[a]},${lons[b]}`) ?? [0, 0];
  const [p, q, r, s] = [g(i, j), g(i, j + 1), g(i + 1, j), g(i + 1, j + 1)];
  return [0, 1].map((k) => (p[k] * (1 - v) + q[k] * v) * (1 - u) + (r[k] * (1 - v) + s[k] * v) * u);
}
const TRAIL = 16;
function drawWind(ms) {
  const w = canvas.clientWidth, h = canvas.clientHeight, want = Math.min(420, Math.round((w * h) / 3400));
  const step = Math.min(0.06, (ms - lastWind) / 1000); lastWind = ms;
  while (streaks.length < want) streaks.push({ life: 0 });
  streaks.length = want;
  ctx.lineCap = 'round'; ctx.lineWidth = 1.1; ctx.strokeStyle = '#a9d8ea';
  // Three strengths of ink, each drawn in one go: far cheaper than a stroke per segment.
  const ink = [new Path2D(), new Path2D(), new Path2D()];
  for (const s of streaks) {
    if (s.life <= 0) {
      const p = [Math.random() * w, Math.random() * h], g = map.unproject(p);
      Object.assign(s, { trail: [p], life: 1.5 + Math.random() * 3, inside: g.lng > -12 && g.lng < 8 && g.lat > 48 && g.lat < 61.5 });
      if (s.inside) s.v = windAt(g.lng, g.lat);
    }
    s.life -= step || 0.016;
    if (!s.inside) continue;
    const [x, y] = s.trail.at(-1);
    s.trail.push([x + s.v[0] * 3.1 * step, y - s.v[1] * 3.1 * step]);
    if (s.trail.length > TRAIL) s.trail.shift();
    const n = s.trail.length;
    for (let k = 1; k < n; k++) { const path = ink[Math.floor(((k - 1) / TRAIL) * 3)]; path.moveTo(...s.trail[k - 1]); path.lineTo(...s.trail[k]); }
  }
  ink.forEach((path, k) => { ctx.globalAlpha = [0.1, 0.22, 0.42][k]; ctx.stroke(path); });
  ctx.globalAlpha = 1;
}
/** For people who prefer no motion: one still arrow per forecast point. */
function drawArrows() {
  ctx.strokeStyle = '#9fc4d8'; ctx.lineWidth = 1.3; ctx.globalAlpha = 0.5;
  for (const w of snap.weather.points) {
    const p = map.project([w.lon, w.lat]), a = ((w.from + 180) * Math.PI) / 180, l = 5 + w.speed * 1.5;
    const [dx, dy] = [Math.sin(a), -Math.cos(a)], [x, y] = [p.x + dx * l, p.y + dy * l];
    ctx.beginPath();
    ctx.moveTo(p.x - dx * l, p.y - dy * l); ctx.lineTo(x, y);
    ctx.moveTo(x - dx * 7 - dy * 4, y - dy * 7 + dx * 4); ctx.lineTo(x, y); ctx.lineTo(x - dx * 7 + dy * 4, y - dy * 7 - dx * 4);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}
function frame(ms) {
  if (!still.matches || redraw) {
    if (redraw) project();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (field && shown('weather')) { if (still.matches) drawArrows(); else drawWind(ms); }
    drawFlow(still.matches ? 0 : ms / 1000);
  }
  requestAnimationFrame(frame);
}
map.on('move', () => { redraw = true; streaks = []; });
map.on('resize', resize);

/* ---------- panel ---------- */
function mixTable(n) {
  const rows = Object.entries({ ...n.mix, imports: Math.max(0, n.netImports) }).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const total = rows.reduce((s, r) => s + r[1], 0), max = rows[0]?.[1] || 1;
  $('mix').tBodies[0].innerHTML = rows.map(([f, v]) => `<tr style="--c:${COLOUR[f]}"><th scope="row">${icon(f)}${f === 'imports' ? 'Net imports' : FUELS[f]}</th>
    <td class="bar"><i style="width:${(v / max) * 100}%"></i></td><td>${gw(v)}</td><td style="padding-left:12px">${Math.round((v / total) * 100)}%</td></tr>`).join('');
  return { rows, total };
}
function frequencyChart({ series }) {
  const W = 328, H = 84, [t0, t1] = [series[0][0], series.at(-1)[0]];
  const reach = Math.max(0.1, ...series.map((s) => Math.abs(s[1] - 50))) * 1.05;
  const x = (t) => ((t - t0) / (t1 - t0 || 1)) * W, y = (v) => H / 2 - ((v - 50) / reach) * (H / 2 - 14);
  $('freq').innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Frequency between ${Math.min(...series.map((s) => s[1]))} and ${Math.max(...series.map((s) => s[1]))} hertz">
    <line x1="0" x2="${W}" y1="${y(50)}" y2="${y(50)}" stroke="#35506a" vector-effect="non-scaling-stroke"/>
    <polyline points="${series.map((s) => `${x(s[0]).toFixed(1)},${y(s[1]).toFixed(1)}`).join(' ')}" fill="none" stroke="#dfeaf2" stroke-width="1.75" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
    <text x="0" y="${H}">${clock(t0)}</text><text x="${W}" y="${H}" text-anchor="end">${clock(t1)}</text><text x="${W}" y="${y(50) - 4}" text-anchor="end">50 Hz</text></svg><output hidden></output>`;
  const out = $('freq').querySelector('output');
  $('freq').onpointermove = (e) => {
    const r = $('freq').getBoundingClientRect(), u = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const s = series[Math.round(u * (series.length - 1))];
    out.hidden = false; out.style.left = `${Math.min(82, Math.max(18, u * 100))}%`;
    out.textContent = `${clock(s[0])}  ${s[1].toFixed(3)} Hz`;
  };
  $('freq').onpointerleave = () => { out.hidden = true; };
}
/** Sun, shade and solar farms for the moment being shown. */
let lit = 0;
function renderSky(t) {
  if (Math.abs(t - lit) < 240_000) return;
  lit = t;
  map.getSource('sky').updateImage({ url: skyImage(t) });
}
function renderFarms(t) {
  if (!snap.solar || !farms.length) return;
  const fleet = snap.solar.capacity ?? liveSnap?.solar?.capacity;
  map.getSource('farms').setData(points(solarFarms(farms, snap.solar.mw, fleet, t), (f) => ({ name: f.name, size: f.size, mw: f.mw, share: f.mw / f.size })));
}
/** Each city's estimated use at the moment being shown. */
function renderCities() {
  if (!usage || !snap.national) return;
  cities = cityUse(usage, snap.national.demand);
  if (drawBulb) {
    const first = !map.hasImage(`city-${cities[0].id}`);
    cities.forEach(drawBulb);
    if (first) map.getSource('cities').setData(points(cities, (c) => ({ id: c.id, rank: c.rank, from: c.gwh >= 1500 ? 0 : c.gwh >= 1000 ? 6 : 7 })));
  }
  if (stationPage.city) openCity(stationPage.city);
  if (!$('cities').closest('details').open) return;
  const body = $('cities').tBodies[0];
  // Only the figures change after this, so a row can still be clicked during a replay.
  if (!body.rows.length) body.innerHTML = cities.map((c) => `<tr><th scope="row"><button type="button" data-city="${c.id}">${esc(c.name)}</button></th><td></td><td style="padding-left:12px">${(c.share * 100).toFixed(1)}%</td></tr>`).join('');
  cities.forEach((c, i) => { body.rows[i].cells[1].textContent = roughly(c.mw); });
}
function openCity(id) {
  const c = cities.find((x) => x.id === id);
  if (!c) return;
  const find = (s) => s?.carbon?.regions.find((x) => x.id === c.region), r = find(snap), name = find(liveSnap)?.name;
  stationPage.showCity(c, { region: r && { ...r, name: name ?? 'this region' }, count: cities.length, year: usage.year, past: snap.replay });
}
$('cities').closest('details').addEventListener('toggle', () => snap && renderCities());
$('cities').addEventListener('click', (e) => {
  const id = e.target.dataset.city, c = cities.find((x) => x.id === id);
  if (c) { map.flyTo({ center: [c.lon, c.lat], zoom: 8, duration: 2000 }); openCity(id); }
});
function render() {
  const t = snap.t ?? Date.now();
  $('sample').hidden = !(snap.sample ?? liveSnap?.sample);
  renderSky(t); renderFarms(t);
  for (const r of snap.carbon?.regions ?? []) if (r.id <= 14) map.setFeatureState({ source: 'regions', id: r.id }, { colour: carbon(r.intensity) });
  areaPanel.render(snap); renderCities();
  const n = snap.national;
  if (n) {
    const { rows, total } = mixTable(n);
    const [f, v] = rows[0];
    $('headline').textContent = `${f === 'imports' ? 'Imports are' : `${FUELS[f]} is`} meeting ${Math.round((v / total) * 100)}% of Britain’s electricity needs.`;
    $('asof').textContent = snap.replay ? `Replaying ${new Date(t).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' })}, ${clock(t)}` : `Generation at ${clock(n.at)}, UK time`;
    $('demand').textContent = gw(n.demand);
    const net = n.netImports;
    $('net').textContent = `${net >= 0 ? 'importing' : 'exporting'} ${power(Math.abs(net))} net`;
    $('cables').tBodies[0].innerHTML = [...snap.interconnectors].sort((a, b) => b.mw - a.mw).map((c) => `<tr><th scope="row">${c.name}, ${c.country}</th><td>${c.mw > 0 ? '+' : c.mw < 0 ? '−' : ''}${Math.abs(c.mw).toLocaleString('en-GB')} MW</td></tr>`).join('');
  }
  if (!snap.price) $('price').textContent = '–';
  if (snap.price) $('price').textContent = `£${snap.price.gbpPerMWh.toFixed(2)}/MWh`.replace('£-', '−£');
  if (snap.frequency) { $('hz').textContent = `${snap.frequency.hz.toFixed(2)} Hz`; frequencyChart(snap.frequency); }
  if (snap.carbon) {
    const all = snap.carbon.regions;
    $('carbon').textContent = `${all.find((r) => r.id === 18)?.intensity ?? '–'} g/kWh`;
    $('regions').tBodies[0].innerHTML = all.filter((r) => r.id <= 14).map((r) => ({ ...r, name: r.name ?? liveSnap?.carbon?.regions.find((x) => x.id === r.id)?.name })).sort((a, b) => a.intensity - b.intensity).map((r) => `<tr><th scope="row">${esc(r.name)}</th><td>${r.intensity} g/kWh</td></tr>`).join('');
  }
  if (snap.stations) {
    $('held').textContent = power(snap.stations.turnedDownWind);
    $('unplaced').textContent = snap.stations.unplacedMw ? `${power(snap.stations.unplacedMw)} is from units not on the map yet. It is counted in the national figures.` : '';
  }
  if (snap.weather) readWind(snap.weather.points);
  const ie = snap.ireland;
  if (ie) {
    $('ie').textContent = `demand ${power(ie.demand)}`;
    const line = (k, v) => (v == null ? '' : `<tr><th scope="row">${k}</th><td>${v}</td></tr>`);
    $('ireland').tBodies[0].innerHTML = line('Demand', power(ie.demand)) + line('Wind', ie.wind == null ? null : power(ie.wind)) + line('Solar', ie.solar == null ? null : power(ie.solar))
      + line('Carbon intensity', ie.carbon == null ? null : `${ie.carbon} g/kWh`) + line('Balancing price', ie.eurPerMWh == null ? null : `€${ie.eurPerMWh.toFixed(2)}/MWh`);
  }
  const warn = snap.warnings?.[0];
  $('notice').hidden = !warn;
  if (warn) $('notice').textContent = `Notice from the control room: ${warn.type.toLowerCase()}, ${clock(warn.from)} to ${clock(warn.to)}.`;
  map.getSource('stations').setData(points([...(snap.stations?.list ?? []), ...(snap.irishStations ?? [])].filter((s) => s.mw > 0), (s) => ({ id: s.id, mw: s.mw, fuel: s.fuel })));
  map.getSource('idle').setData(points((snap.stations?.list ?? []).filter((s) => s.mw <= 0 && s.capacity >= 40 && s.fuel !== 'other'), (s) => ({ id: s.id, fuel: s.fuel, capacity: s.capacity })));
  map.getSource('cuts').setData(points(snap.cuts ?? [], ({ lat, lon, ...p }) => p));
  map.getSource('cables').setData(lines(snap.interconnectors ?? [], (c) => [c.at, c.far], (c) => ({ name: c.name, country: c.country, mw: c.mw })));
  map.getSource('landings').setData(points((snap.interconnectors ?? []).map((c) => ({ ...c, lon: c.at[0], lat: c.at[1] })), (c) => ({ name: c.name, country: c.country, mw: c.mw })));
  map.getSource('links').setData(lines(snap.flow?.links ?? [], (l) => [l.from, l.to], (l) => ({ fuel: l.fuel })));
  if (grid) {
    const on = new Map((snap.flow?.lines ?? []).map((l) => [l[0], l]));
    map.getSource('lines').setData(lines(grid.edges, (e) => e.path, (e, i) => ({ i, kv: e.kv, mw: Math.abs(on.get(i)?.[1] ?? 0), fuel: on.get(i)?.[2][0]?.[0] ?? 'other' })));
  }
  redraw = true;
}
function renderStatus({ feeds, grid: g, regions: r, farms: f }) {
  const all = [...feeds, { label: 'Transmission lines', source: 'OpenStreetMap', status: g.status, error: g.error }, { label: 'Region borders', source: 'NESO', status: r.status, error: r.error }, { label: `Solar farm list, ${f.release}`, source: 'gov.uk', status: f.status, error: f.error }];
  const bad = all.filter((f) => ['late', 'down'].includes(f.status)).length;
  $('health').textContent = bad ? `${bad} not updating` : all.some((f) => f.status === 'starting') ? 'starting up' : 'all working';
  const age = (s) => (s < 90 ? `${s} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`);
  $('feeds').tBodies[0].innerHTML = all.map((f) => `<tr><th scope="row">${f.label}<small>${f.source}${f.kind ? `, ${f.kind}` : ''}</small></th>
    <td>${f.status === 'ok' ? (f.ageSeconds != null ? `${age(f.ageSeconds)} old` : 'Loaded') : f.status === 'starting' ? 'Starting' : `<span class="bad" title="${esc(f.error)}">${f.status === 'late' ? 'Late' : 'Down'}</span>`}</td></tr>`).join('');
}
/* ---------- replay, station pages, your area ---------- */
let regions = null, home = null;
const renderAlerts = setupAlerts();
const replay = setupReplay({
  cables: new Proxy({}, { get: (_, code) => liveSnap?.interconnectors?.find((c) => c.code === code) ?? { name: code, country: '', at: [0, 0], far: [0, 0] } }),
  show: (s) => { snap = s; render(); },
  live: () => { stationPage.close(); if (liveSnap) { snap = liveSnap; lit = 0; render(); } },
  layout: () => { const c = map.getCenter(); pad(); map.setCenter(c); },
  onDay: () => { stationPage.close(); popup.remove(); },
});
const stationPage = setupStation({ fuels: FUELS, colours: COLOUR, replay: () => replay });
const areaPanel = setupArea({
  colours: COLOUR,
  fly: (center, zoom) => stream || map.flyTo({ center, zoom, duration: 2500 }),
  mark: (a) => {
    home?.remove(); home = null;
    if (!a || stream) return;
    const el = document.createElement('div'); el.className = 'home';
    home = new maplibregl.Marker({ element: el }).setLngLat([a.lon, a.lat]).addTo(map);
  },
});
areaPanel.snap = () => snap;
document.querySelector('#carbon-key i').style.background = gradient;
const setLayer = (name, on) => { const box = document.querySelector(`[data-layer="${name}"]`); if (box.checked !== on) { box.checked = on; box.dispatchEvent(new Event('change', { bubbles: true })); } };

async function refresh() {
  try {
    grid ??= await getJson('/api/grid').catch(() => null);
    const [s, status] = await Promise.all([getJson('/api/snapshot'), getJson('/api/status')]);
    liveSnap = s;
    if (stream && s.alerts) s.alerts.list = s.alerts.list.filter((a) => a.kind !== 'cut');
    renderAlerts(s.alerts);
    renderStatus(status);
    if (!replay.active) { snap = s; render(); }
    if (!regions) { regions = await getJson('/api/regions').catch(() => null); if (regions) map.getSource('regions').setData(regions); }
  } catch (err) {
    console.error(err);
    $('health').textContent = 'cannot reach the server';
    $('asof').textContent = 'Cannot reach the server. Retrying.';
  }
  setTimeout(refresh, liveSnap?.national && liveSnap?.stations ? 60_000 : 5_000);
}
map.on('styleimagemissing', () => {}); // badges arrive a moment after the map does
map.on('load', async () => {
  resize();
  detail = setupDetail(map);
  if (!shown('detail')) detail.set(false);
  const [towns, solar, use] = await Promise.all([getJson('/data/towns.json'), getJson('/api/farms'), getJson('/data/cities.json')]);
  farms = solar.farms; usage = use;
  $('farms-note').textContent = `There are ${farms.length} on the map, from the ${solar.release} list.`;
  const LABEL = ['London', 'Birmingham', 'Manchester', 'Glasgow', 'Cardiff', 'Bristol', 'Newcastle', 'Aberdeen', 'Inverness', 'Plymouth', 'Norwich'];
  for (const t of towns.filter((x) => LABEL.includes(x.name))) {
    const el = document.createElement('div');
    el.className = usage.cities.some((c) => c.name === t.name) ? 'town city' : 'town'; el.textContent = t.name;
    new maplibregl.Marker({ element: el, anchor: t.name === 'Cardiff' ? 'right' : 'left' }).setLngLat([t.lon, t.lat]).addTo(map);
  }
  for (const [name, at] of [['North\nSea', [1.9, 56.1]], ['Irish Sea', [-4.95, 53.75]], ['English Channel', [-2.6, 50.05]], ['Celtic Sea', [-7.2, 50.6]], ['Atlantic\nOcean', [-10.6, 55.6]], ['Norwegian\nSea', [1.5, 61.6]]]) {
    const el = document.createElement('div');
    el.className = 'sea-name'; el.textContent = name;
    new maplibregl.Marker({ element: el }).setLngLat(at).addTo(map);
  }
  if (!wall) {
    document.body.classList.toggle('cities-on', shown('cities'));
    drawBulb = await bulbs(map, css.getPropertyValue('--city').trim(), '#07131f');
  }
  requestAnimationFrame(frame);
  refresh();
  if (wall) import('/wall.js').then(({ startWall }) => startWall({ map, snap: () => liveSnap, area: () => (stream ? null : areaPanel.area), fuels: FUELS, colours: COLOUR, layer: setLayer }));
  // A link such as /?replay=2026-12-28 opens that day.
  const day = new URLSearchParams(location.search).get('replay');
  if (day && !wall) replay.start(day);
  // Blades turn faster when Britain is getting more from the wind (20 GW is a very windy day).
  await addIcons(map, COLOUR, '#0a1320', { pace: () => Math.min(1, (snap?.national?.mix.wind ?? 0) / 20_000), still: () => still.matches });
});
