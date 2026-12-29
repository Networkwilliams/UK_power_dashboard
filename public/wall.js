// Wall display and live stream: the map in the middle, a slow tour of readings
// and charts on the left, and today, this week and this month always in view.
import { stacked, lines, columns, sideways, heat, esc, clock, dayName, token } from '/charts.js';
import { icon } from '/icons.js';
import { carbon } from '/ramp.js';

const $ = (id) => document.getElementById(id);
const SCENE = 16_000;
const gw = (mw) => `${(Math.abs(mw) / 1000).toFixed(Math.abs(mw) < 9950 ? 2 : 1)} GW`;
const pct = (x) => `${Math.round(x * 100)}%`;
const pounds = (v, d = 0) => `${v < 0 ? '−' : ''}£${Math.abs(v).toFixed(d)}`;
const money = (v) => (v >= 1e9 ? `£${(v / 1e9).toFixed(1)} billion` : `£${Math.round(v / 1e6)} million`);
const energy = (gwh) => (gwh >= 9950 ? `${(gwh / 1000).toFixed(1)} TWh` : `${gwh.toLocaleString('en-GB')} GWh`);
const noon = (d) => Date.parse(`${d}T12:00Z`);
const when = (t) => `${clock(t)} on ${dayName(t, { weekday: 'long', day: 'numeric', month: 'long' })}`;
const GB = [[-7.4, 49.9], [1.8, 58.75]];

export function startWall({ map, snap, area, fuels, colours, layer }) {
  document.body.classList.add('wall');
  $('wall').hidden = false;
  $('wall').style.setProperty('--scene', `${SCENE}ms`);
  layer('detail', false);
  const names = { ...fuels, hydro: 'Hydro and storage' }, short = { ...fuels };
  const upright = () => innerHeight > innerWidth;
  let u = 1, dash = null, step = -1, timer, turn = 0, facts = '';

  function measure() {
    u = upright() ? Math.min(innerWidth / 1080, innerHeight / 1920) : Math.min(innerWidth / 1920, innerHeight / 1080);
    $('wall').style.setProperty('--u', `${u}px`);
    map.setPadding(upright() ? { left: 0, right: 0, top: 210 * u, bottom: innerHeight - 1000 * u } : { left: 730 * u, right: 480 * u, top: 110 * u, bottom: 118 * u });
  }

  /* ---------- pieces a scene can use ---------- */
  const say = (kicker, title) => { $('wall-kicker').textContent = kicker; $('wall-title').textContent = title; };
  const big = (colour, v, sub) => { $('wall-card').innerHTML = `<p class="wall-big${v.length > 6 ? ' long' : ''}" style="color:${colour}">${esc(v)}</p><p>${esc(sub)}</p>`; };
  /** Charts are drawn small and enlarged, so their text can be read from across a room or on a phone. */
  function plot(h, draw, under = '') {
    $('wall-card').innerHTML = `<div class="plot"><div class="chart"></div></div>${under ? `<p class="under">${esc(under)}</p>` : ''}`;
    const box = $('wall-card').firstChild, el = box.firstChild, k = u * (upright() ? 1.72 : 1.55), room = box.clientWidth - 36 * u;
    el.style.width = `${room / k}px`;
    draw(el, h);
    el.style.transform = `scale(${k})`;
    box.style.height = `${h * k + 34 * u}px`;
  }
  const tiles = (list) => { $('wall-card').innerHTML = `<div class="wall-tiles">${list.filter(Boolean).map(([name, v, sub, colour, fuel]) => `<div style="--c:${colour ?? 'var(--accent)'}"><span>${fuel ? icon(fuel) : ''}${esc(name)}</span><b>${esc(v)}</b><span>${esc(sub ?? '')}</span></div>`).join('')}</div>`; };
  const look = (carbonOn = false) => layer('carbon', carbonOn);
  const britain = (carbonOn) => { look(carbonOn); map.fitBounds(GB, { duration: 6000, essential: true }); };
  const go = (center, zoom) => { look(); map.flyTo({ center, zoom: zoom + 0.15 + Math.log2(Math.max(0.35, u)), duration: 7000, essential: true }); };

  /* ---------- the week and the month ---------- */
  const P = () => dash?.periods;
  const until = () => `${dayName(noon(P().to), { weekday: 'long', day: 'numeric', month: 'long' })}`;
  const span = { week: ['Last 7 days', '7 days'], month: ['Last 30 days', '30 days'] };
  const share = (p, f) => p.shares[P().sources.indexOf(f)], mean = (p, f) => p.mw[P().sources.indexOf(f)];
  const verb = (f) => (f === 'imports' ? 'Imports' : names[f]);
  function supply(which) {
    const p = P()?.[which];
    if (!p) return false;
    const s = P().sources, top = s[p.shares.indexOf(Math.max(...p.shares))], b = p.before;
    britain();
    say(`${span[which][0]}, to ${until()}`, `${verb(top)} supplied ${pct(share(p, top))} of Britain’s power`);
    plot(265, (el, h) => columns(el, { h, gap: which === 'week' ? 8 : 3, colours: s.map((f) => token(f)), ends: s.map((f) => short[f]), fmt: (v) => v / 1000, label: `${span[which][0]} by source, average gigawatts each day`,
      rows: p.days.map(([d, ...v], i) => [which === 'week' ? dayName(noon(d), { weekday: 'short' }) : i % 6 === 2 ? dayName(noon(d), { day: 'numeric', month: 'short' }) : '', ...v]) }),
    `Average gigawatts each day.${b ? ` ${verb(top)} supplied ${pct(share(b, top))} in the ${span[which][1]} before.` : ''}`);
    return true;
  }
  function compare(which) {
    const p = P()?.[which], b = p?.before;
    if (!b) return false;
    britain();
    say(`${span[which][0]}, to ${until()}`, `What changed from the ${span[which][1]} before`);
    tiles(['wind', 'gas', 'nuclear', 'solar', 'imports', 'biomass'].map((f) => {
      const a = mean(p, f), c = mean(b, f), d = c > 50 ? Math.round((a / c - 1) * 100) : 0;
      return [names[f], gw(a), Math.abs(d) < 1 ? 'about the same' : `${d > 0 ? '▲' : '▼'} ${Math.abs(d)}% on average`, colours[f], f];
    }));
    return true;
  }
  function highlights(which) {
    const p = P()?.[which];
    if (!p) return false;
    britain();
    say(`${span[which][0]}, to ${until()}`, which === 'week' ? 'The week’s highlights' : 'The month’s highlights');
    const day = (t) => `${clock(t)}, ${dayName(t)}`;
    tiles([
      ['Windiest half hour', `${p.windiest.value.toFixed(1)} GW`, day(p.windiest.at), colours.wind, 'wind'],
      p.cleanest && ['Cleanest half hour', `${Math.round(p.cleanest.value)} g/kWh`, day(p.cleanest.at), '#7fe0a0'],
      p.sunniest && ['Sunniest half hour', `${p.sunniest.value.toFixed(1)} GW`, day(p.sunniest.at), colours.solar, 'solar'],
      p.leastGas && ['Least gas', `${p.leastGas.value.toFixed(1)} GW`, day(p.leastGas.at), colours.gas, 'gas'],
      p.price && ['Highest price', `${pounds(p.price.high[1])}/MWh`, day(p.price.high[0]), '#f4d35e'],
      p.price && ['Lowest price', `${pounds(p.price.low[1])}/MWh`, p.price.belowZero ? `Below zero for ${p.price.belowZero / 2} hours` : day(p.price.low[0]), '#f4d35e'],
    ]);
    return true;
  }

  /* ---------- the tour ---------- */
  const readings = (s) => Object.entries({ ...s.national.mix, imports: Math.max(0, s.national.netImports) }).sort((a, b) => b[1] - a[1]);
  // Each scene moves the map, then says one thing. A scene with nothing to say is skipped.
  const scenes = [
    (s) => { const r = readings(s), t = r.reduce((a, x) => a + x[1], 0), [f, v] = r[0]; britain(); say('Right now', `${fuels[f]} ${f === 'imports' ? 'are' : 'is'} meeting`); big(colours[f], pct(v / t), 'of Britain’s electricity needs'); return true; },
    (s) => { const a = s.alerts?.list.find((x) => Date.now() - x.issued < 864e5 || (x.until ?? 0) > Date.now()); if (!a) return false; britain(); say('Alert', a.title); $('wall-card').innerHTML = `<p>${esc(a.text)}</p>`; return true; },
    () => supply('week'),
    (s) => { go([1.2, 54.2], 6); say('Right now', 'Wind farms are making'); big(colours.wind, gw(s.national.mix.wind), s.stations?.turnedDownWind > 50 ? `${gw(s.stations.turnedDownWind)} more was turned down` : 'None of it is being turned down'); return true; },
    () => { if (!dash?.mix) return false; const m = dash.mix, rows = m.rows.slice(-49); britain(); say('Last 24 hours', 'Where the power came from'); plot(270, (el, h) => stacked(el, { rows, h, colours: m.sources.map((f) => token(f)), ends: m.sources.map((f) => short[f]), fmt: (v) => v / 1000, read: () => '', label: 'Last 24 hours by source' }), 'Gigawatts, each half hour.'); return true; },
    () => highlights('week'),
    (s) => { const r = s.carbon?.regions.filter((x) => x.id <= 14).sort((a, b) => a.intensity - b.intensity); if (!r?.length) return false; britain(true); say('Right now', 'How clean is each region’s power?'); const q = [...r.slice(0, 4), ...r.slice(-4)]; plot(235, (el) => sideways(el, { row: 28, max: Math.max(100, r.at(-1).intensity), items: q.map((x) => ({ name: x.name, value: x.intensity, text: x.intensity, colour: carbon(Math.max(60, x.intensity)) })), read: () => '', label: 'Carbon by region' }), 'The four cleanest and four dirtiest, in grams of CO₂ per kWh.'); return true; },
    () => compare('week'),
    () => { if (!dash?.carbon) return false; const c = dash.carbon.series, past = c.filter((x) => !x[2]), next = c.filter((x) => x[2]); if (!next.length) return false; go([-2, 52.8], 6); const best = next.reduce((a, b) => (b[1] < a[1] ? b : a)); say('Next two days', `Cleanest power is forecast for ${when(best[0])}`); plot(260, (el, h) => lines(el, { h, series: [{ pts: past, colour: '#f0a35a', fill: true }, { pts: [past.at(-1) ?? next[0], ...next], colour: '#f0a35a', dash: true }], fmt: String, read: () => '', label: 'Carbon forecast' }), 'Grams of CO₂ per kWh. The dashed line is the forecast.'); return true; },
    () => supply('month'),
    (s) => { const c = s.interconnectors?.filter((x) => Math.abs(x.mw) > 5).sort((a, b) => Math.abs(b.mw) - Math.abs(a.mw)).slice(0, 8); if (!c?.length) return false; const n = s.national.netImports; go([1.3, 51.6], 6.1); say('Right now', `Cables abroad are ${n >= 0 ? 'bringing in' : 'sending out'} ${gw(n)}`); plot(26 * c.length + 24, (el) => sideways(el, { two: true, row: 26, max: Math.max(...c.map((x) => Math.abs(x.mw))), items: c.map((x) => ({ name: x.name, value: x.mw, text: gw(x.mw), colour: x.mw >= 0 ? token('imports') : '#e8a04e' })), read: () => '', label: 'Cables abroad' })); return true; },
    () => highlights('month'),
    () => { const y = dash?.year, p = P()?.month; if (!y || !p || p.carbon === null) return false; britain(); say(`${span.month[0]}, to ${until()}`, `Power averaged ${p.carbon} grams of CO₂ per kWh`); plot(250, (el, h) => heat(el, { h, rows: y.carbon.filter((r) => r[0] <= P().to).slice(-30), colour: carbon, read: () => '', label: 'Carbon every half hour for 30 days' }), 'One column a day, midnight at the top. Darker is cleaner.'); return true; },
    (s) => { const t = [...(s.stations?.list ?? [])].sort((a, b) => b.mw - a.mw).slice(0, 8); if (t.length < 5) return false; britain(); say('Right now', 'The eight stations making the most'); plot(232, (el) => sideways(el, { row: 28, max: t[0].mw, items: t.map((x) => ({ name: x.name.slice(0, 26), value: x.mw, text: gw(x.mw), colour: colours[x.fuel] })), read: () => '', label: 'Biggest stations' })); return true; },
    () => { const d = dash?.prices?.days.filter((x) => x[0] <= (P()?.to ?? '9')).slice(-30), p = P()?.month?.price; if (!p || d.length < 30) return false; britain(); say(`${span.month[0]}, to ${until()}`, `The system price averaged ${pounds(p.mean)} per MWh`); plot(255, (el, h) => lines(el, { h, series: [{ pts: d.map((x) => [Date.parse(x[0]), x[2]]), colour: '#f4d35e' }], band: d.map((x) => [Date.parse(x[0]), x[1], x[3]]), bandColour: '#f4d35e', refs: [{ v: 0, solid: true }], fmt: (v) => pounds(v), read: () => '', label: 'System price for 30 days' }), 'Each day’s average, with its highest and lowest shaded.'); return true; },
    () => { if (!dash?.frequency) return false; const b = dash.frequency.bins; go([-2.4, 53.6], 6); say('Last 24 hours', `The grid stayed close to 50 Hz for ${pct(dash.frequency.steady)} of the time`); const reach = Math.max(0.24, ...b.map((x) => Math.max(50 - x[1], x[2] - 50) + 0.02)); plot(245, (el, h) => lines(el, { h, series: [{ pts: b.map((x) => [x[0], x[3]]), colour: '#dfeaf2', width: 1 }], band: b, bandColour: token('accent'), lo: 50 - reach, hi: 50 + reach, fmt: (v) => v.toFixed(1), refs: [{ v: 49.8, text: 'Normal limit' }, { v: 50.2, text: 'Normal limit' }], read: () => '', label: 'Frequency' }), 'Close means within 0.05 Hz. It dips when demand runs ahead of supply.'); return true; },
    () => compare('month'),
    (s) => { const w = s.stations?.list.filter((x) => x.fuel === 'wind' && x.lat > 55).reduce((a, x) => a + x.mw, 0); if (!w) return false; go([-3.9, 57.2], 6.2); say('Right now', 'Scotland’s big wind farms are making'); big(colours.wind, gw(w), 'at or near transmission connections'); return true; },
    (s) => { if (!s.ireland) return false; go([-7.8, 53.5], 6.1); say('Right now', 'The island of Ireland is using'); big('#7fe0a0', gw(s.ireland.demand), s.ireland.wind === null ? '' : `Wind is making enough for ${pct(s.ireland.wind / s.ireland.demand)} of it`); return true; },
    () => { const y = dash?.year; if (!y) return false; britain(); say('Past year', `Low-carbon sources made ${pct(y.lowCarbon)} of Britain’s power`); plot(265, (el, h) => stacked(el, { h, rows: y.days.map((r) => [Date.parse(r[0]), ...r.slice(1)]), colours: y.sources.map((f) => token(f)), ends: y.sources.map((f) => short[f]), fmt: (v) => v / 1000, read: () => '', label: 'Past year by source' }), 'Average gigawatts each day.'); return true; },
    (s) => { const a = area(), r = a && s.carbon?.regions.find((x) => x.id === a.region); if (!r) return false; go([a.lon, a.lat], 7.2); say('Your area', a.name); big('#f0a35a', `${r.intensity} g/kWh`, `in ${a.regionName}`); return true; },
  ];
  function show(by) {
    const s = snap();
    if (!s?.national) return false;
    for (let k = 0; k < scenes.length; k++) { step = (step + by + scenes.length) % scenes.length; if (scenes[step](s)) return true; by ||= 1; }
    return false;
  }
  const restart = (el, name) => { el.classList.remove(name); void el.offsetWidth; el.classList.add(name); };
  function next(by = 1) {
    clearTimeout(timer);
    const shown = show(by);
    if (shown) { restart($('wall-scene'), 'in'); restart($('wall-time'), 'run'); period(turn++ % 4 < 2 ? 'week' : 'month'); }
    timer = setTimeout(next, shown ? SCENE : 2000);
  }

  /* ---------- always in view ---------- */
  function bar() {
    const s = snap(), t = Date.now(), cell = (k, v) => (v ? `<div><span>${k}</span><b>${v}</b></div>` : '');
    $('wall-clock').innerHTML = `<b>${clock(t)}</b><span>${dayName(t, { weekday: 'long', day: 'numeric', month: 'long' })}</span>`;
    if (!s) return;
    // Never claim to be live when the figures have stopped arriving.
    const late = !s.national || t - Date.parse(s.national.at) > 35 * 60_000, live = $('wall-live');
    live.textContent = s.sample ? 'Sample data' : late ? 'Delayed' : 'Live'; live.classList.toggle('late', late || Boolean(s.sample));
    const grams = s.carbon?.regions.find((r) => r.id === 18)?.intensity;
    $('wall-now').innerHTML = cell('Demand', s.national && gw(s.national.demand)) + cell('Carbon', grams !== undefined && `${grams} g/kWh`) + cell('Frequency', s.frequency && `${s.frequency.hz.toFixed(2)} Hz`) + cell('System price', s.price && `${pounds(s.price.gbpPerMWh)}/MWh`);
  }
  function mix() {
    const s = snap();
    if (!s?.national) return;
    const r = readings(s).filter((x) => x[1] > 0), t = r.reduce((a, x) => a + x[1], 0);
    $('wall-mix').innerHTML = `<h3>Supply now <span>${clock(new Date(s.national.at))}</span></h3><ul>${r.map(([f, v]) => `<li style="--c:${colours[f]};--w:${(v / r[0][1]) * 92}%"><span>${icon(f)}${fuels[f]}</span><i></i><b>${gw(v)}</b><em>${v / t < 0.005 ? '<1%' : pct(v / t)}</em></li>`).join('')}</ul>`;
  }
  function period(which) {
    const p = P()?.[which] ?? P()?.week, b = p?.before, name = p === P()?.week ? 'week' : 'month';
    $('wall-period').hidden = !p;
    if (!p) return;
    // want: 1 when more is better for the climate or for bills, -1 when less is, 0 for neither.
    const line = (k, v, now, was, unit, want) => {
      const d = was === undefined || was === null ? null : Math.round(now - was);
      return `<li><span>${k}</span><b>${v}</b><em class="${d && want ? (d * want > 0 ? 'good' : 'bad') : ''}">${d === null ? '' : d ? `${d > 0 ? '▲' : '▼'} ${Math.abs(d)}${Math.abs(d) === 1 ? unit.replace('pts', 'pt') : unit}` : 'same'}</em></li>`;
    };
    const change = (f) => (b && mean(b, f) > 50 ? [(mean(p, f) / mean(b, f)) * 100, 100] : [0, null]);
    $('wall-period').innerHTML = `<h3>${span[name][0]} <span>to ${dayName(noon(P().to))}</span></h3><ul>`
      + line('Low-carbon', pct(p.lowCarbon), p.lowCarbon * 100, b && b.lowCarbon * 100, ' pts', 1)
      + (p.carbon === null ? '' : line('Carbon', `${p.carbon} g/kWh`, p.carbon, b?.carbon, ' g', -1))
      + line('Wind', gw(mean(p, 'wind')), ...change('wind'), '%', 0) + line('Gas', gw(mean(p, 'gas')), ...change('gas'), '%', 0)
      + (p.price ? line('System price', `${pounds(p.price.mean)}/MWh`, p.price.mean, b?.price?.mean, '', -1) : '')
      + line('Supplied', energy(p.gwh), b ? (p.gwh / b.gwh) * 100 : 0, b ? 100 : null, '%', 0)
      + `</ul>${b ? `<p>Averages, compared with the ${span[name][1]} before.</p>` : '<p>Averages for the period.</p>'}`;
    restart($('wall-period'), 'in');
  }
  /** A line of facts along the bottom. Changed only when the words change, so it does not jump. */
  function ticker() {
    const s = snap(), out = [], w = P()?.week, m = P()?.month, y = dash?.year;
    const add = (k, v) => out.push(`<span><b>${esc(k)}</b>${esc(v)}</span>`);
    for (const a of (s?.alerts?.list ?? []).filter((x) => Date.now() - x.issued < 2 * 864e5).slice(0, 2)) add('Alert', `${a.title}. ${a.text}`);
    if (w) {
      add('Last 7 days', `Low-carbon sources made ${pct(w.lowCarbon)} of Britain’s power`);
      add('Last 7 days', `Wind peaked at ${w.windiest.value.toFixed(1)} GW at ${when(w.windiest.at)}`);
      if (w.price?.belowZero) add('Last 7 days', `The system price was below zero for ${w.price.belowZero / 2} hours`);
    }
    if (m) {
      add('Last 30 days', `Britain was supplied with ${energy(m.gwh)}, ${pct(share(m, 'gas'))} of it from gas and ${pct(share(m, 'wind'))} from wind`);
      if (m.cleanest) add('Last 30 days', `The cleanest half hour was ${Math.round(m.cleanest.value)} grams of CO₂ per kWh, at ${when(m.cleanest.at)}`);
      if (m.cost) add('Last 30 days', `Working around full power lines cost ${money(m.cost.total)} over ${m.cost.days} days`);
    }
    for (const r of y?.records ?? []) if (['Most wind', 'Most solar', 'Least gas'].includes(r.name) && r.value !== undefined) add('Past year', `${r.name}: ${r.value.toFixed(1)} GW on ${dayName(r.at, { day: 'numeric', month: 'long', year: 'numeric' })}`);
    const html = out.join('');
    if (!html || html === facts) return;
    facts = html;
    const p = $('wall-ticker').firstElementChild;
    p.innerHTML = html + html; // twice over, so it can loop without a gap
    $('wall-ticker').style.setProperty('--ticker', `${Math.max(30, p.scrollWidth / 2 / (75 * u))}s`);
  }
  const get = async () => {
    try { const r = await fetch('/api/dash'); if (r.ok) dash = await r.json(); } catch { /* keep the last one */ }
    mix(); ticker();
    setTimeout(get, dash?.periods ? 60_000 : 8000);
  };

  // Keep the screen awake, where the browser allows it.
  const awake = () => navigator.wakeLock?.request('screen').catch(() => {});
  awake(); document.addEventListener('visibilitychange', () => { if (!document.hidden) awake(); });
  $('wall-full').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.());
  let idle, settle;
  const stir = () => { document.body.classList.add('stirred'); clearTimeout(idle); idle = setTimeout(() => document.body.classList.remove('stirred'), 3000); };
  addEventListener('pointermove', stir);
  addEventListener('keydown', (e) => { stir(); if (e.key === 'ArrowRight') next(1); if (e.key === 'ArrowLeft') next(-1); if (e.key === 'Escape' && !document.fullscreenElement) location.href = '/'; });
  addEventListener('resize', () => { clearTimeout(settle); settle = setTimeout(() => { measure(); facts = ''; ticker(); if (step >= 0) next(0); }, 250); });
  measure(); bar(); setInterval(bar, 1000); setInterval(mix, 15_000);
  get().then(() => next());
}
