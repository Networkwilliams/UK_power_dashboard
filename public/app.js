import * as maplibregl from '/vendor/maplibre-gl.mjs';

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

let snap = null, grid = null;

/* ---------- map ---------- */
const byFuel = ['match', ['get', 'fuel'], ...Object.entries(COLOUR).flat(), COLOUR.other];
const map = new maplibregl.Map({
  container: 'map',
  hash: 'view', // links look like #view=zoom/lat/lng
  center: [-2.6, 54.4], zoom: 5.1, minZoom: 4, maxZoom: 12, dragRotate: false,
  attributionControl: false,
  style: {
    version: 8,
    sources: {
      land: { type: 'geojson', data: '/data/land.json' },
      lines: { type: 'geojson', data: none, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' },
      cables: { type: 'geojson', data: none },
      stations: { type: 'geojson', data: none, attribution: 'BMRS data © Elexon Limited' },
      cuts: { type: 'geojson', data: none },
    },
    layers: [
      { id: 'sea', type: 'background', paint: { 'background-color': css.getPropertyValue('--sea').trim() } },
      { id: 'land', type: 'fill', source: 'land', paint: { 'fill-color': ['match', ['get', 'iso'], 'GBR', '#fbfaf5', '#eeefe8'], 'fill-outline-color': '#aab5b0' } },
      { id: 'lines', type: 'line', source: 'lines', layout: { 'line-cap': 'round' }, paint: { 'line-color': ['match', ['get', 'kv'], 400, '#7f8e8a', '#aab5b0'], 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.6, 9, 2], 'line-opacity': 0.75 } },
      { id: 'lines-hit', type: 'line', source: 'lines', paint: { 'line-width': 12, 'line-opacity': 0 } },
      { id: 'cables', type: 'line', source: 'cables', paint: { 'line-color': COLOUR.imports, 'line-width': ['interpolate', ['linear'], ['abs', ['get', 'mw']], 0, 1, 2000, 4], 'line-dasharray': [2, 1.5] } },
      { id: 'cables-hit', type: 'line', source: 'cables', paint: { 'line-width': 14, 'line-opacity': 0 } },
      { id: 'stations', type: 'circle', source: 'stations', paint: { 'circle-color': byFuel, 'circle-opacity': 0.82, 'circle-stroke-color': '#fbfaf5', 'circle-stroke-width': 1, 'circle-radius': ['interpolate', ['exponential', 1.4], ['zoom'], 5, ['*', 0.24, ['sqrt', ['get', 'mw']]], 10, ['*', 0.85, ['sqrt', ['get', 'mw']]]] } },
      { id: 'cuts', type: 'circle', source: 'cuts', layout: { visibility: 'none' }, paint: { 'circle-radius': ['interpolate', ['linear'], ['get', 'customers'], 0, 5, 1000, 16], 'circle-color': '#a3261a', 'circle-opacity': 0.25, 'circle-stroke-color': '#a3261a', 'circle-stroke-width': 2 } },
    ],
  },
});
map.touchZoomRotate.disableRotation();
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
map.addControl(new maplibregl.AttributionControl({ compact: true }));

const popup = new maplibregl.Popup({ closeButton: false, maxWidth: '300px' });
const card = {
  stations: (p) => {
    const s = snap.stations.list.find((x) => x.id === p.id);
    if (!s) return '';
    const told = s.units.some((u) => u.instructed);
    return `<b>${esc(s.name)}</b><p><span class="dot" style="--c:${COLOUR[s.fuel]}"></span>${FUELS[s.fuel]}, ${power(s.mw)} now</p>
      <p class="quiet">Planned ${power(s.plan)}${s.capacity ? `, capacity ${power(s.capacity)}` : ''}</p>
      ${told ? `<p class="quiet">Under control room instruction${s.mw < s.plan ? ': turned down' : s.mw > s.plan ? ': turned up' : ''}</p>` : ''}
      ${s.placed === 'dictionary' ? '' : `<p class="quiet">Position set by ${esc(s.placed)}</p>`}`;
  },
  'cables-hit': (p) => `<b>${esc(p.name)}</b><p>${p.mw >= 0 ? 'Importing' : 'Exporting'} ${power(Math.abs(p.mw))} ${p.mw >= 0 ? 'from' : 'to'} ${esc(p.country)}</p>`,
  cuts: (p) => `<b>${p.planned ? 'Planned work' : 'Power cut'}</b><p>${esc(p.area)}: about ${p.customers} customer${p.customers === 1 ? '' : 's'}</p><p class="quiet">${esc(p.source)}, since ${esc(String(p.since ?? '').slice(0, 16).replace('T', ' '))}</p>`,
  'lines-hit': (p) => {
    const f = snap?.flow?.lines.find((l) => l[0] === p.i);
    return f ? `<b>${p.kv} kV line</b><p>About ${power(Math.abs(f[1]))} in our model</p><p class="quiet">${f[2].map(([k, v]) => `${FUELS[k]} ${Math.round(v * 100)}%`).join(', ')}. An illustration, not a measurement.</p>` : '';
  },
};
const HIT = ['cuts', 'stations', 'cables-hit', 'lines-hit'];
const inspect = (e) => {
  const hits = map.queryRenderedFeatures(e.point, { layers: HIT });
  const hit = HIT.map((id) => hits.find((f) => f.layer.id === id)).find(Boolean);
  map.getCanvas().style.cursor = hit ? 'pointer' : '';
  const html = hit && card[hit.layer.id](hit.properties);
  if (!html) return popup.remove();
  popup.setLngLat(hit.geometry.type === 'Point' ? hit.geometry.coordinates : e.lngLat).setHTML(html).addTo(map);
};
map.on('mousemove', inspect);
map.on('click', inspect);

/* ---------- layer switches ---------- */
const shown = (name) => document.querySelector(`[data-layer="${name}"]`).checked;
$('layers').addEventListener('change', (e) => {
  const { layer } = e.target.dataset;
  if (layer === 'stations' || layer === 'cuts') map.setLayoutProperty(layer, 'visibility', e.target.checked ? 'visible' : 'none');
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
/** Screen positions of each line that carries power. Redone only when the view or data changes. */
function project() {
  redraw = false; paths = [];
  if (!grid || !snap?.flow || !shown('flow')) return;
  const { clientWidth: w, clientHeight: h } = map.getContainer();
  for (const [i, mw, mix] of snap.flow.lines) {
    let pts = grid.edges[i].path.map((p) => map.project(p));
    if (!pts.some((p) => p.x > -60 && p.x < w + 60 && p.y > -60 && p.y < h + 60)) continue;
    if (mw < 0) pts = pts.reverse();
    const at = [0];
    for (let k = 1; k < pts.length; k++) at.push(at[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y));
    const len = at.at(-1);
    // Square root, so small lines still move and big ones do not blur.
    const strength = Math.sqrt(Math.abs(mw) / 1000);
    const gap = Math.max(9, 26 - strength * 9);
    paths.push({ pts, at, len, mix, speed: 9 + strength * 16, gap, size: 1.1 + strength * 0.7, seed: (i * 0.618) % 1 });
  }
}
const pick = (mix, u) => { let s = 0; for (const [f, v] of mix) if (u < (s += v)) return f; return mix[0]?.[0] ?? 'other'; };
function drawFlow(time) {
  for (const p of paths) {
    if (p.len < 3) continue;
    const shift = (time * p.speed) / p.gap + p.seed;
    const first = Math.floor(shift);
    for (let d = (shift - first) * p.gap, n = first; d < p.len; d += p.gap, n--) {
      let k = 1;
      while (p.at[k] < d) k++;
      const u = (d - p.at[k - 1]) / (p.at[k] - p.at[k - 1] || 1), [a, b] = [p.pts[k - 1], p.pts[k]];
      ctx.fillStyle = COLOUR[pick(p.mix, (((n * 0.618034 + p.seed) % 1) + 1) % 1)];
      ctx.beginPath();
      ctx.arc(a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u, p.size, 0, 7);
      ctx.fill();
    }
  }
}
function drawWind() {
  ctx.strokeStyle = '#2f5f58'; ctx.lineWidth = 1.6; ctx.globalAlpha = 0.65;
  for (const w of snap.weather.points) {
    const p = map.project([w.lon, w.lat]), a = ((w.from + 180) * Math.PI) / 180, l = 5 + w.speed * 2;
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
    drawFlow(still.matches ? 0 : ms / 1000);
    if (snap?.weather && shown('weather')) drawWind();
  }
  requestAnimationFrame(frame);
}
map.on('move', () => { redraw = true; });
map.on('resize', resize);

/* ---------- panel ---------- */
function mixTable(n) {
  const rows = Object.entries({ ...n.mix, imports: Math.max(0, n.netImports) }).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const total = rows.reduce((s, r) => s + r[1], 0), max = rows[0]?.[1] || 1;
  $('mix').tBodies[0].innerHTML = rows.map(([f, v]) => `<tr style="--c:${COLOUR[f]}"><th scope="row"><span class="dot"></span>${f === 'imports' ? 'Net imports' : FUELS[f]}</th>
    <td class="bar"><i style="width:${(v / max) * 100}%"></i></td><td>${gw(v)}</td><td style="padding-left:12px">${Math.round((v / total) * 100)}%</td></tr>`).join('');
  return { rows, total };
}
function frequencyChart({ series }) {
  const W = 328, H = 84, [t0, t1] = [series[0][0], series.at(-1)[0]];
  const reach = Math.max(0.1, ...series.map((s) => Math.abs(s[1] - 50))) * 1.05;
  const x = (t) => ((t - t0) / (t1 - t0 || 1)) * W, y = (v) => H / 2 - ((v - 50) / reach) * (H / 2 - 14);
  $('freq').innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Frequency between ${Math.min(...series.map((s) => s[1]))} and ${Math.max(...series.map((s) => s[1]))} hertz">
    <line x1="0" x2="${W}" y1="${y(50)}" y2="${y(50)}" stroke="#aab5b0" vector-effect="non-scaling-stroke"/>
    <polyline points="${series.map((s) => `${x(s[0]).toFixed(1)},${y(s[1]).toFixed(1)}`).join(' ')}" fill="none" stroke="#1d5c52" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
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
function render() {
  $('sample').hidden = !snap.sample;
  const n = snap.national;
  if (n) {
    const { rows, total } = mixTable(n);
    const [f, v] = rows[0];
    $('headline').textContent = `${f === 'imports' ? 'Imports are' : `${FUELS[f]} is`} meeting ${Math.round((v / total) * 100)}% of Britain’s electricity needs.`;
    $('asof').textContent = `Generation at ${clock(n.at)}, UK time`;
    $('demand').textContent = gw(n.demand);
    const net = n.netImports;
    $('net').textContent = `${net >= 0 ? 'importing' : 'exporting'} ${power(Math.abs(net))} net`;
    $('cables').tBodies[0].innerHTML = [...snap.interconnectors].sort((a, b) => b.mw - a.mw).map((c) => `<tr><th scope="row">${c.name}, ${c.country}</th><td>${c.mw > 0 ? '+' : c.mw < 0 ? '−' : ''}${Math.abs(c.mw).toLocaleString('en-GB')} MW</td></tr>`).join('');
  }
  if (snap.price) $('price').textContent = `£${snap.price.gbpPerMWh.toFixed(2)}/MWh`.replace('£-', '−£');
  if (snap.frequency) { $('hz').textContent = `${snap.frequency.hz.toFixed(2)} Hz`; frequencyChart(snap.frequency); }
  if (snap.carbon) {
    const all = snap.carbon.regions;
    $('carbon').textContent = `${all.find((r) => r.id === 18)?.intensity ?? '–'} g/kWh`;
    $('regions').tBodies[0].innerHTML = all.filter((r) => r.id <= 14).sort((a, b) => a.intensity - b.intensity).map((r) => `<tr><th scope="row">${esc(r.name)}</th><td>${r.intensity} g/kWh</td></tr>`).join('');
  }
  if (snap.stations) {
    $('held').textContent = power(snap.stations.turnedDownWind);
    $('unplaced').textContent = snap.stations.unplacedMw ? `${power(snap.stations.unplacedMw)} is from units not on the map yet. It is counted in the national figures.` : '';
  }
  map.getSource('stations').setData(points((snap.stations?.list ?? []).filter((s) => s.mw > 0), (s) => ({ id: s.id, mw: s.mw, fuel: s.fuel })));
  map.getSource('cuts').setData(points(snap.cuts ?? [], ({ lat, lon, ...p }) => p));
  map.getSource('cables').setData({ type: 'FeatureCollection', features: (snap.interconnectors ?? []).map((c) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: [c.at, c.far] }, properties: { name: c.name, country: c.country, mw: c.mw } })) });
  redraw = true;
}
function renderStatus({ feeds, grid: g }) {
  const all = [...feeds, { label: 'Transmission lines', source: 'OpenStreetMap', status: g.status, error: g.error }];
  const bad = all.filter((f) => ['late', 'down'].includes(f.status)).length;
  $('health').textContent = bad ? `${bad} not updating` : all.some((f) => f.status === 'starting') ? 'starting up' : 'all working';
  const age = (s) => (s < 90 ? `${s} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`);
  $('feeds').tBodies[0].innerHTML = all.map((f) => `<tr><th scope="row">${f.label}<small>${f.source}${f.kind ? `, ${f.kind}` : ''}</small></th>
    <td>${f.status === 'ok' ? (f.ageSeconds != null ? `${age(f.ageSeconds)} old` : 'Loaded') : f.status === 'starting' ? 'Starting' : `<span class="bad" title="${esc(f.error)}">${f.status === 'late' ? 'Late' : 'Down'}</span>`}</td></tr>`).join('');
}
async function refresh() {
  try {
    if (!grid) {
      grid = await getJson('/api/grid').catch(() => null);
      if (grid) map.getSource('lines').setData({ type: 'FeatureCollection', features: grid.edges.map((e, i) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: e.path }, properties: { i, kv: e.kv } })) });
    }
    const [s, status] = await Promise.all([getJson('/api/snapshot'), getJson('/api/status')]);
    snap = s;
    render(); renderStatus(status);
  } catch (err) {
    console.error(err);
    $('health').textContent = 'cannot reach the server';
    $('asof').textContent = 'Cannot reach the server. Retrying.';
  }
  setTimeout(refresh, snap?.national && snap?.stations ? 60_000 : 5_000);
}
map.on('load', async () => {
  resize();
  const towns = await getJson('/data/towns.json');
  const LABEL = ['London', 'Birmingham', 'Manchester', 'Glasgow', 'Cardiff', 'Bristol', 'Newcastle', 'Aberdeen', 'Inverness', 'Plymouth', 'Norwich'];
  for (const t of towns.filter((x) => LABEL.includes(x.name))) {
    const el = document.createElement('div');
    el.className = 'town'; el.textContent = t.name;
    new maplibregl.Marker({ element: el, anchor: t.name === 'Cardiff' ? 'right' : 'left' }).setLngLat([t.lon, t.lat]).addTo(map);
  }
  requestAnimationFrame(frame);
  refresh();
});
