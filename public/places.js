// The two "tell me about this" panels: one power station, and your own area.
import { lines, clock, dayName, esc } from '/charts.js';
import { icon } from '/icons.js';
import { googleMaps } from '/detail.js';
import { BULB, ordinal, roughly } from '/usage.js';

const $ = (id) => document.getElementById(id);
const n0 = (v) => Math.round(v).toLocaleString('en-GB');
const power = (mw) => (Math.abs(mw) >= 1000 ? `${(mw / 1000).toFixed(2)} GW` : `${Math.round(mw)} MW`);
const km = (a, b) => { const r = Math.PI / 180; return 6371 * Math.hypot((b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r), (b.lat - a.lat) * r); };
const tip = (k, v) => `<span><em style="font-style:normal">${k}</em>${v}</span>`;

/** Side sheet for one station. */
export function setupStation({ fuels, colours, replay }) {
  let open = null, city = null;
  const close = () => { open = null; city = null; $('station').hidden = true; };
  $('station-close').onclick = close;
  addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  const chart = (rows, label) => {
    const plan = rows.some((r) => r[2] !== undefined);
    lines($('station-chart'), {
      h: 190, label, fmt: n0,
      series: [...(plan ? [{ pts: rows.map((r) => [r[0], r[2]]), colour: '#94a8b9', dash: true, width: 1.3 }] : []), { pts: rows.map((r) => [r[0], r[1]]), colour: colours[open.fuel], fill: true }],
      read: (t, i) => `<b>${dayName(t)}, ${clock(t)}</b>${tip('Output', power(rows[i][1]))}${plan ? tip('Plan', power(rows[i][2])) : ''}`,
    });
  };
  const facts = (rows) => { $('station-facts').innerHTML = rows.filter(Boolean).map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join(''); };
  async function show(s) {
    open = s; city = null;
    $('station').hidden = false;
    $('station').style.setProperty('--c', colours[s.fuel]);
    $('station-name').textContent = s.name;
    $('station-fuel').innerHTML = `${icon(s.fuel)}${fuels[s.fuel]}, ${power(s.mw)} ${s.past ? 'then' : 'now'}`;
    $('station-map').firstElementChild.href = googleMaps(s.lat, s.lon, 16);
    $('station-chart').innerHTML = ''; $('station-note').textContent = ''; $('station-title').textContent = '';
    facts([]);
    if (s.past) {
      const d = replay().day, i = d.stations.findIndex((x) => x.id === s.id), row = d.stations[i], rows = d.times.map((t, k) => [t, row.mw[k], row.plan[k]]);
      const lost = rows.reduce((a, r) => a + Math.max(0, r[2] - r[1]), 0) / 2;
      $('station-title').textContent = `Output on ${dayName(d.times[0], { day: 'numeric', month: 'long', year: 'numeric' })}`;
      chart(rows, `${s.name} that day`);
      facts([['Made that day', `${n0(rows.reduce((a, r) => a + Math.max(0, r[1]), 0) / 2)} MWh`], ['Peak', power(Math.max(...row.mw))], ['Held back', `${n0(lost)} MWh`], s.capacity && ['Capacity', power(s.capacity)]]);
      $('station-note').textContent = 'The dashed line is the plan. A gap below it means the control room asked for less.';
      return;
    }
    $('station-title').textContent = 'Loading its past week…';
    const r = await fetch(`/api/station/${encodeURIComponent(s.id)}`).then((x) => x.json(), () => ({ error: 'offline' }));
    if (open !== s) return;
    if (r.error || !r.series?.length) { $('station-title').textContent = 'Its history could not be loaded. Try again in a minute.'; return; }
    chart(r.series, `${s.name}, output`);
    if (r.irish) {
      $('station-title').textContent = 'Schedule for the next few hours';
      $('station-note').textContent = 'From SEMO’s running schedule, not a meter. The position is approximate, often the substation it connects to.';
      return;
    }
    const w = r.week;
    $('station-title').textContent = 'The last 24 hours';
    facts([s.capacity && ['Capacity', power(s.capacity)], ['Made this week', `${n0(w.made)} MWh`], w.loadFactor !== null && s.capacity && ['Average output', `${Math.round(Math.min(1, w.loadFactor) * 100)}% of capacity`],
      ['Turned down', `${Math.round(w.heldShare * 100)}% of its running time`], ['Lost to that', `${n0(w.lost)} MWh`], ['Peak this week', power(w.peak)]]);
    $('station-note').textContent = `The dashed line is the plan. Facts cover the past seven days.${r.missingUnits ? ` ${r.missingUnits} of its units could not be loaded.` : ''}${s.placed === 'dictionary' ? '' : ` Position set by ${s.placed}.`}`;
  }
  /** The same sheet for a city. Called again whenever the moment being shown changes. */
  function showCity(c, { region, count, year, past }) {
    open = null; city = c.id;
    $('station').hidden = false;
    $('station').style.setProperty('--c', 'var(--city)');
    $('station-name').textContent = c.name;
    $('station-fuel').innerHTML = `<svg class="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${BULB}</svg>Using about ${roughly(c.mw)} ${past ? 'then' : 'now'}`;
    $('station-map').firstElementChild.href = googleMaps(c.lat, c.lon, 12);
    const mix = Object.entries(region?.mix ?? {}).map(([f, v]) => [f in fuels ? f : 'other', v]).filter(([, v]) => v >= 0.5).sort((a, b) => b[1] - a[1]);
    $('station-title').textContent = mix.length ? `Power reaching ${region.name}` : '';
    $('station-chart').innerHTML = mix.length ? `<table class="mix"><tbody>${mix.map(([f, v]) => `<tr style="--c:${colours[f]}"><th scope="row">${icon(f)}${fuels[f]}</th><td class="bar"><i style="width:${(v / mix[0][1]) * 100}%"></i></td><td>${Math.round(v)}%</td></tr>`).join('')}</tbody></table>` : '';
    facts([['Share of Britain’s use', `${(c.share * 100).toFixed(c.share < 0.01 ? 2 : 1)}%`], ['Biggest user', `${ordinal(c.rank)} of ${count} cities`],
      [`Used in ${year}`, `${n0(c.gwh)} GWh`], ['By homes', `${Math.round((c.homes / c.gwh) * 100)}%`], ['By business', `${Math.round((c.business / c.gwh) * 100)}%`], region && ['Regional carbon', `${region.intensity} g/kWh`]]);
    $('station-note').textContent = `An estimate, for the whole ${c.council} area${c.name === 'London' ? '' : ', which may not match the edge of the city'}. It is the area’s share of Britain’s metered use in ${year}, taken from demand ${past ? 'at that moment' : 'now'}.`;
  }
  return { show, showCity, close, get id() { return open?.id; }, get city() { return city; } };
}

/** First half of a UK postcode, or null. The second half never leaves the browser. */
export function outcode(text) {
  const s = text.toUpperCase().replace(/\s+/g, '');
  const m = s.match(/^([A-Z]{1,2}\d[A-Z\d]?)(\d[A-Z]{2})$/) ?? s.match(/^([A-Z]{1,2}\d[A-Z\d]?)$/);
  return m?.[1] ?? null;
}
const store = { get: () => { try { return JSON.parse(localStorage.getItem('area')); } catch { return null; } }, set: (v) => { try { if (v) localStorage.setItem('area', JSON.stringify(v)); else localStorage.removeItem('area'); } catch { /* private window */ } } };

export function setupArea({ colours, fly, mark }) {
  let area = store.get();
  const say = (t) => { $('area-note').textContent = t; };
  function render(snap) {
    $('area-body').hidden = !area;
    $('area-clear').hidden = !area;
    if (!area || !snap) return;
    const r = snap.carbon?.regions.find((x) => x.id === area.region), gb = snap.carbon?.regions.find((x) => x.id === 18);
    const top = r?.mix && Object.entries(r.mix).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k} ${Math.round(v)}%`).join(', ');
    const near = (snap.stations?.list ?? []).filter((s) => s.mw > 1).map((s) => ({ ...s, d: km(area, s) })).sort((a, b) => a.d - b.d).slice(0, 4);
    const cuts = (snap.cuts ?? []).map((c) => ({ ...c, d: km(area, c) })).filter((c) => c.d <= 15 && !c.planned).sort((a, b) => a.d - b.d);
    $('area-summary').textContent = `${area.outcode}, ${area.name}`;
    $('area-body').innerHTML = `${r ? `<p><b>${r.intensity} g/kWh</b> in ${esc(area.regionName)}${gb ? `, ${Math.abs(r.intensity - gb.intensity) < 5 ? 'about the same as' : r.intensity < gb.intensity ? 'cleaner than' : 'dirtier than'} Britain’s ${gb.intensity}` : ''}.${top ? ` Powered by ${esc(top)}.` : ''}</p>` : ''}
      <table><tbody>${near.map((s) => `<tr><th scope="row" style="--c:${colours[s.fuel]}">${icon(s.fuel)}${esc(s.name)}</th><td>${Math.round(s.d)} km</td><td>${power(s.mw)}</td></tr>`).join('')}</tbody></table>
      <p>${snap.replay ? '' : cuts.length ? `<span class="bad">${cuts.length} power cut${cuts.length > 1 ? 's' : ''} within 15 km</span>, the nearest ${Math.max(1, Math.round(cuts[0].d))} km away, about ${n0(cuts.reduce((a, c) => a + c.customers, 0))} customers. For your own supply, call 105.` : 'No power cuts reported within 15 km.'}</p>`;
  }
  $('area-form').onsubmit = async (e) => {
    e.preventDefault();
    const code = outcode($('area-input').value);
    if (!code) return say('That does not look like a UK postcode.');
    say('Looking…');
    const r = await fetch(`/api/area/${code}`).then((x) => x.json(), () => ({ error: 'Cannot reach the server' }));
    if (r.error) return say(`${r.error}.`);
    area = r; store.set(r); say(''); $('area-input').value = '';
    mark(area); fly([area.lon, area.lat], 8.2); render(api.snap());
  };
  $('area-clear').onclick = () => { area = null; store.set(null); $('area-summary').textContent = ''; mark(null); render(null); };
  const api = { render, snap: () => null, get area() { return area; } };
  if (area) mark(area);
  return api;
}
