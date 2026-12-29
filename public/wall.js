// Wall display: a slow tour of the map with big readings and charts, for a spare screen.
import { stacked, lines, esc, clock, dayName, token } from '/charts.js';

const $ = (id) => document.getElementById(id);
const gw = (mw) => `${(Math.abs(mw) / 1000).toFixed(Math.abs(mw) < 9950 ? 2 : 1)} GW`;
const SCENE = 18_000;

export function startWall({ map, snap, area, fuels, colours, layer }) {
  document.body.classList.add('wall');
  $('wall').hidden = false;
  let dash = null, step = -1, timer;
  const get = async () => { try { const r = await fetch('/api/dash'); if (r.ok) dash = await r.json(); } catch { /* keep the last one */ } setTimeout(get, 60_000); };
  const big = (f, v, sub) => { $('wall-card').innerHTML = `<p class="wall-big" style="color:${f}">${v}</p><p>${sub}</p>`; };
  const chart = (title, draw) => { $('wall-card').innerHTML = '<div class="chart"></div>'; $('wall-title').textContent = title; draw($('wall-card').firstChild); };
  const go = (center, zoom, on = {}) => {
    layer('carbon', Boolean(on.carbon));
    map.flyTo({ center, zoom: zoom + Math.log2(Math.max(0.6, Math.min(innerWidth, innerHeight * 1.3) / 1200)), duration: 7000, essential: true });
  };
  const readings = (s) => Object.entries({ ...s.national.mix, imports: Math.max(0, s.national.netImports) }).sort((a, b) => b[1] - a[1]);

  // Each scene moves the map, then says one thing. A scene with nothing to say is skipped.
  const scenes = [
    (s) => { const r = readings(s), t = r.reduce((a, x) => a + x[1], 0), [f, v] = r[0]; go([-3.2, 54.8], 5.35); $('wall-title').textContent = `${fuels[f]} ${f === 'imports' ? 'are' : 'is'} meeting`; big(colours[f], `${Math.round((v / t) * 100)}%`, 'of Britain’s electricity needs'); return true; },
    (s) => { const a = s.alerts?.list.find((x) => Date.now() - x.issued < 864e5 || (x.until ?? 0) > Date.now()); if (!a) return false; go([-3.2, 54.8], 5.35); $('wall-title').textContent = a.title; $('wall-card').innerHTML = `<p>${esc(a.text)}</p>`; return true; },
    (s) => { go([1.6, 54.4], 6.5); $('wall-title').textContent = 'Wind is making'; big(colours.wind, gw(s.national.mix.wind), s.stations?.turnedDownWind > 50 ? `${gw(s.stations.turnedDownWind)} more was turned down` : 'None of it is being turned down'); return true; },
    () => { if (!dash?.mix) return false; go([-3.2, 54.8], 5.35); const m = dash.mix, rows = m.rows.slice(-49); chart('The last 24 hours, in gigawatts', (el) => stacked(el, { rows, h: Math.min(430, innerHeight * 0.45), colours: m.sources.map((f) => token(f)), ends: m.sources.map((f) => fuels[f]), fmt: (v) => v / 1000, read: () => '', label: 'Last 24 hours by source' })); return true; },
    (s) => { const r = s.carbon?.regions.filter((x) => x.id <= 14).sort((a, b) => a.intensity - b.intensity); if (!r?.length) return false; go([-3.2, 54.8], 5.35, { carbon: true }); $('wall-title').textContent = 'Carbon by region'; big('#f0a35a', `${r[0].intensity} to ${r.at(-1).intensity}`, `grams per kWh, from ${r[0].name} to ${r.at(-1).name}`); return true; },
    () => { if (!dash?.carbon) return false; go([-2, 52.6], 6.4); const c = dash.carbon.series, past = c.filter((x) => !x[2]), next = c.filter((x) => x[2]); chart('Carbon intensity: the last day, and the next two', (el) => lines(el, { h: Math.min(360, innerHeight * 0.4), series: [{ pts: past, colour: '#f0a35a', fill: true }, { pts: [past.at(-1) ?? next[0], ...next], colour: '#f0a35a', dash: true }], fmt: String, read: () => '', label: 'Carbon forecast' })); return true; },
    (s) => { if (!s.national) return false; go([0.9, 51.3], 7); const n = s.national.netImports; $('wall-title').textContent = n >= 0 ? 'Cables abroad are bringing in' : 'Cables abroad are sending out'; big(token('imports'), gw(n), n >= 0 ? 'from Britain’s neighbours' : 'to Britain’s neighbours'); return true; },
    () => { if (!dash?.frequency) return false; go([-2.4, 53.6], 6.2); const b = dash.frequency.bins; chart('Grid frequency over the last 24 hours', (el) => lines(el, { h: Math.min(340, innerHeight * 0.38), series: [{ pts: b.map((x) => [x[0], x[3]]), colour: '#dfeaf2', width: 1 }], band: b, bandColour: token('accent'), lo: 49.76, hi: 50.24, fmt: (v) => v.toFixed(1), refs: [{ v: 49.8, text: 'Normal limit' }, { v: 50.2, text: 'Normal limit' }], read: () => '', label: 'Frequency' })); return true; },
    (s) => { go([-4.2, 57.2], 6.6); const w = s.stations?.list.filter((x) => x.fuel === 'wind' && x.lat > 55).reduce((a, x) => a + x.mw, 0); if (!w) return false; $('wall-title').textContent = 'Scotland’s big wind farms are making'; big(colours.wind, gw(w), 'at or near transmission connections'); return true; },
    (s) => { if (!s.ireland) return false; go([-7.8, 53.5], 6.6); $('wall-title').textContent = 'The island of Ireland is using'; big('#7fe0a0', gw(s.ireland.demand), s.ireland.wind === null ? '' : `${Math.round((s.ireland.wind / s.ireland.demand) * 100)}% of it matched by wind`); return true; },
    (s) => { const a = area(), r = a && s.carbon?.regions.find((x) => x.id === a.region); if (!r) return false; go([a.lon, a.lat], 7.8); $('wall-title').textContent = a.name; big('#f0a35a', `${r.intensity} g/kWh`, `in ${a.regionName}`); return true; },
    () => { const y = dash?.year; if (!y) return false; go([-3.2, 54.8], 5.35); chart('The past year, in gigawatts', (el) => stacked(el, { rows: y.days.map((r) => [Date.parse(r[0]), ...r.slice(1)]), h: Math.min(430, innerHeight * 0.45), colours: y.sources.map((f) => token(f)), ends: y.sources.map((f) => fuels[f]), fmt: (v) => v / 1000, read: () => '', label: 'Past year by source' })); return true; },
  ];
  function next(by = 1) {
    clearTimeout(timer);
    const s = snap();
    if (s?.national) {
      $('wall-card').classList.remove('in'); void $('wall-card').offsetWidth; $('wall-card').classList.add('in');
      for (let k = 0; k < scenes.length; k++) { step = (step + by + scenes.length) % scenes.length; if (scenes[step](s)) break; }
    }
    timer = setTimeout(next, s?.national ? SCENE : 2000);
  }
  const strip = () => {
    const s = snap(), t = Date.now(), cell = (k, v) => (v ? `<div><span>${k}</span><b>${v}</b></div>` : '');
    $('wall-strip').innerHTML = `<div class="wall-clock"><b>${clock(t)}</b><span>${dayName(t, { weekday: 'long', day: 'numeric', month: 'long' })}</span></div>`
      + cell('Demand', s?.national && gw(s.national.demand)) + cell('Carbon', s?.carbon && `${s.carbon.regions.find((r) => r.id === 18)?.intensity ?? '–'} g/kWh`)
      + cell('Frequency', s?.frequency && `${s.frequency.hz.toFixed(2)} Hz`) + cell('System price', s?.price && `£${s.price.gbpPerMWh.toFixed(0)}/MWh`.replace('£-', '−£'));
  };
  setInterval(strip, 1000); strip();
  // Keep the screen awake, where the browser allows it.
  const awake = () => navigator.wakeLock?.request('screen').catch(() => {});
  awake(); document.addEventListener('visibilitychange', () => { if (!document.hidden) awake(); });
  $('wall-full').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.());
  let idle;
  const stir = () => { document.body.classList.add('stirred'); clearTimeout(idle); idle = setTimeout(() => document.body.classList.remove('stirred'), 3000); };
  addEventListener('pointermove', stir);
  addEventListener('keydown', (e) => { stir(); if (e.key === 'ArrowRight') next(1); if (e.key === 'ArrowLeft') next(-1); if (e.key === 'Escape' && !document.fullscreenElement) location.href = '/'; });
  get(); next();
}
