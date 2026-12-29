import { stacked, lines, bars, sideways, heat, token, esc, clock, dayName } from '/charts.js';
import { icon } from '/icons.js';

const $ = (id) => document.getElementById(id);
const FUELS = { nuclear: 'Nuclear', biomass: 'Biomass', hydro: 'Hydro and storage', wind: 'Wind', solar: 'Solar', gas: 'Gas', other: 'Other', imports: 'Imports' };
const colour = Object.fromEntries(Object.keys(FUELS).map((f) => [f, token(f)]));
const DAY = 86_400_000, HALF = 1_800_000;
const n0 = (v) => Math.round(v).toLocaleString('en-GB');
const gw = (mw, d) => `${(mw / 1000).toFixed(d ?? (Math.abs(mw) < 9950 ? 2 : 1))} GW`;
const money = (v, unit = '£') => `${v < 0 ? '−' : ''}${unit}${Math.abs(v).toFixed(2)}`;
const big = (v) => (v >= 1e9 ? `£${(v / 1e9).toFixed(2)} billion` : v >= 1e6 ? `£${(v / 1e6).toFixed(v >= 1e8 ? 0 : 1)} million` : `£${n0(v)}`);
const when = (t) => `${dayName(t)}, ${clock(t)}`;
const tomorrow = (t) => { const a = dayName(t), now = Date.now(); return a === dayName(now) ? 'today' : a === dayName(now + DAY) ? 'tomorrow' : `on ${dayName(t, { weekday: 'long' })}`; };
const span = (t) => `${clock(t)} to ${clock(t + HALF)}`;
const the = (c) => (c === 'Netherlands' ? 'the Netherlands' : c);
const tipRow = (name, v) => `<span><em style="font-style:normal">${name}</em>${v}</span>`;

/** Carbon: one hue, from dim (clean) to bright (dirty). */
const RAMP = [[0, [22, 44, 62]], [80, [74, 70, 68]], [160, [142, 92, 58]], [260, [214, 128, 58]], [380, [255, 206, 140]]];
function carbon(v) {
  let i = RAMP.findIndex((r) => r[0] > v);
  if (i < 0) return `rgb(${RAMP.at(-1)[1]})`;
  i = Math.max(1, i);
  const [a, p] = RAMP[i - 1], [b, q] = RAMP[i], u = Math.max(0, (v - a) / (b - a));
  return `rgb(${p.map((x, k) => Math.round(x + (q[k] - x) * u))})`;
}
const key = `<ul class="legend"><li><i class="box" style="width:120px;background:linear-gradient(90deg,${RAMP.map((r) => `rgb(${r[1]}) ${(r[0] / 380) * 100}%`)})"></i>0 to 380 g/kWh</li></ul>`;

/** A card: headline that says what the chart shows, then the chart, then its figures as a table. */
const redraw = [];
function card(where, { title, sub, legend = '', wide, draw, note, table, body }) {
  const a = document.createElement('article');
  if (wide) a.className = 'wide';
  a.innerHTML = `<h3>${title}</h3>${sub ? `<p class="sub">${sub}</p>` : ''}${legend}${body ?? ''}${draw ? '<div class="chart"></div>' : ''}${note ? `<p class="note">${note}</p>` : ''}${table ? '<details class="table"><summary>Show the figures</summary><div></div></details>' : ''}`;
  $(where).append(a);
  if (draw) { const el = a.querySelector('.chart'), go = () => draw(el, title.replace(/<[^>]+>/g, '')); go(); redraw.push(go); }
  if (table) {
    const d = a.querySelector('details');
    d.ontoggle = () => { if (d.open) { const [head, rows] = table(); d.querySelector('div').innerHTML = `<table><thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`; } };
  }
}
const waiting = (where, title, sub) => card(where, { title, sub });
const legend = (items) => `<ul class="legend">${items.map(([name, c, kind = '']) => `<li><i class="${kind}" style="--c:${c}"></i>${name}</li>`).join('')}</ul>`;
const fuelLegend = (sources, extra) => `<ul class="legend">${sources.map((f, i) => `<li style="--c:${colour[f]}">${icon(f)}${FUELS[f]}${extra ? ` ${extra[i]}` : ''}</li>`).join('')}</ul>`;
const readMix = (sources, head) => (r) => { const t = r.slice(1, 1 + sources.length).reduce((a, b) => a + b, 0); return `<b>${head(r[0])}</b>${sources.map((f, i) => [f, r[i + 1]]).reverse().filter(([, v]) => v > 0).map(([f, v]) => `<span style="--c:${colour[f]}"><em style="font-style:normal">${icon(f)}${FUELS[f]}</em>${gw(v)}</span>`).join('')}${tipRow('Total', gw(t))}`; };

function top(d) {
  const n = d.now;
  $('sample').hidden = !n.sample;
  if (n.national) {
    const all = Object.entries({ ...n.national.mix, imports: Math.max(0, n.national.netImports) }).sort((a, b) => b[1] - a[1]), t = all.reduce((s, x) => s + x[1], 0), [f, v] = all[0];
    const name = f === 'hydro' ? 'Hydro' : f === 'storage' ? 'Storage' : FUELS[f];
    $('headline').innerHTML = `${name} ${f === 'imports' ? 'are' : 'is'} meeting <span style="color:${colour[f] ?? token(f)}">${Math.round((v / t) * 100)}%</span> of Britain’s electricity needs.`;
    const r = n.carbon?.regions.filter((x) => x.id <= 14).sort((a, b) => a.intensity - b.intensity);
    $('asof').textContent = `${r ? `Power is cleanest in ${r[0].name}, at ${r[0].intensity} grams of CO₂ per kWh, and dirtiest in ${r.at(-1).name}, at ${r.at(-1).intensity}. ` : ''}Generation at ${clock(new Date(n.national.at))}.`;
  }
  const w = d.warnings?.active[0];
  $('notice').hidden = !w;
  if (w) $('notice').textContent = `Notice from the control room: ${w.type.toLowerCase()} for ${when(Date.parse(w.from))} to ${clock(Date.parse(w.to))}. This asks the market for more spare power. It does not mean blackouts are expected.`;
  const tight = d.margin?.series.reduce((a, b) => (b[1] < a[1] ? b : a));
  const tile = (name, v, unit = '', sub = '') => (v === undefined || v === null ? '' : `<div><span>${name}</span><b>${v}${unit ? ` <small>${unit}</small>` : ''}</b>${sub ? `<span>${sub}</span>` : ''}</div>`);
  const off = (n.cuts ?? []).reduce((s, c) => s + (c.planned ? 0 : c.customers), 0);
  $('tiles').innerHTML = tile('Demand', n.national && (n.national.demand / 1000).toFixed(1), 'GW')
    + tile('Carbon intensity', n.carbon?.regions.find((r) => r.id === 18)?.intensity, 'g/kWh')
    + tile('Frequency', n.frequency?.hz.toFixed(2), 'Hz', n.frequency && (Math.abs(n.frequency.hz - 50) <= 0.05 ? 'Steady' : n.frequency.hz > 50 ? 'Supply is just ahead' : 'Demand is just ahead'))
    + tile('System price', n.price && money(n.price.gbpPerMWh), '/MWh', n.price && span(Date.parse(n.price.at)))
    + tile('Market price', d.market && money(d.market.series.at(-1)[1]), '/MWh', d.market && span(d.market.at))
    + tile('Wind turned down', n.stations && (n.stations.turnedDownWind / 1000).toFixed(2), 'GW')
    + tile('Least spare power', tight && (tight[1] / 1000).toFixed(1), 'GW', tight && `${clock(tight[0])} ${tomorrow(tight[0])}`)
    + tile('Without power', n.cuts && n0(off), 'customers', 'As the networks report it');
}

function day(d) {
  if (d.mix) {
    const s = d.mix.sources, totals = s.map((_, i) => d.mix.rows.reduce((a, r) => a + r[i + 1], 0)), all = totals.reduce((a, b) => a + b, 0), top = totals.indexOf(Math.max(...totals));
    const rows = d.mix.rows.slice(-49);
    card('day', { wide: true, title: `${FUELS[s[top]]} supplied ${Math.round((totals[top] / all) * 100)}% of the last day’s power`, sub: 'Supply by source each half hour, in gigawatts. NESO publishes this about two hours behind.', legend: fuelLegend(s),
      draw: (el, label) => stacked(el, { rows, colours: s.map((f) => colour[f]), ends: s.map((f) => FUELS[f].split(' ')[0]), fmt: (v) => v / 1000, label, read: readMix(s, when) }),
      table: () => [['Time', ...s.map((f) => FUELS[f])], [...rows].reverse().map((r) => [when(r[0]), ...r.slice(1).map((v) => gw(v))])] });
  } else waiting('day', 'Waiting for the last day’s mix', 'It comes from NESO.');
  if (d.prices?.recent.length) {
    const p = d.prices.recent, lo = p.reduce((a, b) => (b[1] < a[1] ? b : a)), hi = p.reduce((a, b) => (b[1] > a[1] ? b : a)), m = new Map(d.market?.series ?? []);
    card('day', { title: `The system price ran from ${money(lo[1])} to ${money(hi[1])}`, sub: 'Pounds per megawatt-hour, each half hour.', legend: legend([['System price', '#f4d35e'], ...(m.size ? [['Market price', '#8fd0e6', 'dash']] : [])]),
      draw: (el, label) => lines(el, { series: [{ pts: p, colour: '#f4d35e' }, ...(m.size ? [{ pts: d.market.series.filter((x) => x[0] >= p[0][0]), colour: '#8fd0e6', dash: true, width: 1.6 }] : [])], fmt: (v) => `£${v}`.replace('£-', '−£'), refs: [{ v: 0, solid: true }], label, read: (t) => `<b>${when(t)}</b>${tipRow('System', p.find((x) => x[0] === t) ? money(p.find((x) => x[0] === t)[1]) : 'not yet')}${m.has(t) ? tipRow('Market', money(m.get(t))) : ''}` }),
      note: 'The system price settles any mismatch after the event. The market price is what short-term power traded for beforehand.',
      table: () => [['Time', 'System price', 'Market price'], [...p].reverse().map((x) => [when(x[0]), money(x[1]), m.has(x[0]) ? money(m.get(x[0])) : ''])] });
  }
  if (d.frequency) {
    const b = d.frequency.bins, lo = Math.min(...b.map((x) => x[1])), hi = Math.max(...b.map((x) => x[2])), out = lo < 49.8 || hi > 50.2, reach = Math.max(0.22, 50 - lo + 0.02, hi - 50 + 0.02);
    card('day', { title: `Frequency was within 0.05 Hz of 50 for ${Math.round(d.frequency.steady * 100)}% of the time, and ${out ? 'left' : 'stayed inside'} its normal limits`, sub: `Range in each two minutes. Lowest ${lo.toFixed(3)} Hz, highest ${hi.toFixed(3)} Hz.`,
      draw: (el, label) => lines(el, { series: [{ pts: b.map((x) => [x[0], x[3]]), colour: '#dfeaf2', width: 1 }], band: b, bandColour: token('accent'), lo: 50 - reach, hi: 50 + reach, fmt: (v) => v.toFixed(1), refs: [{ v: 49.8, text: 'Normal limit, 49.8 Hz' }, { v: 50.2, text: 'Normal limit, 50.2 Hz' }], label, read: (t, i) => `<b>${when(t)}</b>${tipRow('Highest', `${b[i][2].toFixed(3)} Hz`)}${tipRow('Lowest', `${b[i][1].toFixed(3)} Hz`)}` }),
      note: 'Frequency falls when demand runs ahead of supply, and rises when supply is ahead.',
      table: () => [['Time', 'Lowest', 'Highest'], [...b].reverse().map((x) => [when(x[0]), x[1].toFixed(3), x[2].toFixed(3)])] });
  }
  if (d.windOff) {
    const s = d.windOff.series;
    card('day', { wide: true, title: `${n0(d.windOff.mwh / 1000)} GWh of wind was turned down, for ${big(d.windOff.paid)}`, sub: 'Megawatt-hours wind farms were told not to make, each settled half hour, and the net amount they were paid.',
      draw: (el, label) => bars(el, { items: s.map((x) => ({ value: x[1], paid: x[2], t: x[0], colour: '#5f8796', tick: x[0] % ((el.clientWidth < 560 ? 6 : 3) * 2 * HALF) === 0 ? clock(x[0]) : '' })), fmt: n0, label, read: (x) => `<b>${dayName(x.t)}, ${span(x.t)}</b>${tipRow('Turned down', `${n0(x.value)} MWh`)}${tipRow('Paid', `£${n0(x.paid)}`)}` }),
      note: 'From Elexon’s settled bids, about an hour behind. It leaves out the cost of replacement power elsewhere.',
      table: () => [['Half hour', 'MWh', 'Paid'], [...s].reverse().map((x) => [`${dayName(x[0])}, ${span(x[0])}`, n0(x[1]), `£${n0(x[2])}`])] });
  } else waiting('day', 'Adding up the wind turned down', 'The server reads this from Elexon one half hour at a time. It takes a few minutes after the first start.');
}

function next(d) {
  if (d.carbon) {
    const s = d.carbon.series, past = s.filter((x) => !x[2]), f = s.filter((x) => x[2]);
    let best = null;
    for (let i = 0; i + 6 <= f.length; i++) { const v = f.slice(i, i + 6).reduce((a, x) => a + x[1], 0) / 6; if (!best || v < best.v) best = { v, t: f[i][0] }; }
    card('next', { wide: true, title: best ? `The cleanest three hours start at ${clock(best.t)} ${tomorrow(best.t)}, at about ${Math.round(best.v)} grams per kWh` : 'Carbon intensity', sub: 'Britain’s carbon intensity over the last day, then the forecast for the next two, in grams of CO₂ per kWh.', legend: legend([['So far', '#f0a35a'], ['Forecast', '#f0a35a', 'dash']]),
      draw: (el, label) => lines(el, { series: [{ pts: past, colour: '#f0a35a', fill: true }, { pts: past.length ? [past.at(-1), ...f] : f, colour: '#f0a35a', dash: true }], shade: best && [best.t, best.t + 6 * HALF, 'Cleanest', '#7fe0a0'], fmt: n0, label, read: (t) => { const x = s.find((q) => q[0] === t); return `<b>${when(t)}</b>${tipRow(x[2] ? 'Forecast' : 'Actual', `${x[1]} g/kWh`)}`; } }),
      note: 'A good time to charge a car or run the washing machine, if you can choose.',
      table: () => [['Time', 'g/kWh', ''], s.map((x) => [when(x[0]), x[1], x[2] ? 'Forecast' : ''])] });
  }
  if (d.demand && d.demand.actual.length) {
    const a = d.demand.actual, f = d.demand.forecast, w = d.windForecast?.series.filter((x) => x[0] <= (f.at(-1)?.[0] ?? 0)) ?? [], peak = f.length && f.reduce((p, x) => (x[1] > p[1] ? x : p));
    const wm = new Map(w), dm = new Map([...a, ...f]);
    card('next', { title: peak ? `Demand should peak at ${gw(peak[1], 1)}, around ${clock(peak[0])} ${tomorrow(peak[0])}` : 'Demand', sub: 'Demand on the transmission grid, and NESO’s forecasts, in gigawatts.', legend: legend([['Demand', '#dfeaf2'], ['Demand forecast', '#dfeaf2', 'dash'], ...(w.length ? [['Wind forecast', colour.wind, 'dash']] : [])]),
      draw: (el, label) => lines(el, { series: [{ pts: a, colour: '#dfeaf2' }, { pts: [a.at(-1), ...f], colour: '#dfeaf2', dash: true }, ...(w.length ? [{ pts: w, colour: colour.wind, dash: true }] : [])], fmt: (v) => v / 1000, label, read: (t) => `<b>${when(t)}</b>${dm.has(t) ? tipRow('Demand', gw(dm.get(t))) : ''}${wm.has(t) ? tipRow('Wind forecast', gw(wm.get(t))) : ''}` }),
      note: 'This leaves out demand met by rooftop solar and small wind farms, so it is lower than the figure at the top.',
      table: () => [['Time', 'Demand', 'Wind forecast'], [...dm].map(([t, v]) => [when(t), gw(v), wm.has(t) ? gw(wm.get(t)) : ''])] });
  }
  if (d.surplus) {
    const s = d.surplus.days, low = s.reduce((a, b) => (b[1] < a[1] ? b : a)), long = (x) => dayName(`${x}T12:00Z`, { weekday: 'long', day: 'numeric', month: 'long' });
    card('next', { title: `${long(low[0])} looks tightest, with ${gw(low[1], 1)} to spare`, sub: 'Spare power NESO expects at each day’s peak, in gigawatts.',
      draw: (el, label) => bars(el, { items: s.map((x) => ({ value: Math.max(0, x[1]), day: x[0], colour: x === low ? '#f4d35e' : '#5f8796', tick: dayName(`${x[0]}T12:00Z`, { weekday: 'short', day: 'numeric' }), mark: x === low ? (x[1] / 1000).toFixed(1) : '' })), gap: 6, every: el.clientWidth < 620 ? 3 : 2, fmt: (v) => v / 1000, label, read: (x) => `<b>${long(x.day)}</b>${tipRow('Spare', gw(x.value))}` }),
      note: `Forecasts change with the wind and breakdowns. ${d.warnings && !d.warnings.active.length ? 'NESO has no warnings about spare power in force.' : ''}`,
      table: () => [['Day', 'Spare'], s.map((x) => [long(x[0]), gw(x[1])])] });
  }
}

const LIMITS = { SSHARN3: 'Scotland to N. England', SCOTEX: 'Scotland to England', SSE_SP2: 'North to south Scotland', SSEN_S: 'Northern Scotland', FLOWSTH: 'Into southern England', ESTEX: 'East Anglia', SEIMPPR23: 'South East, importing' };
function place(d) {
  const n = d.now;
  if (n.carbon) {
    const r = n.carbon.regions.filter((x) => x.id <= 14).sort((a, b) => a.intensity - b.intensity), max = Math.max(80, r.at(-1).intensity);
    card('place', { title: `Power is ${r.at(-1).intensity - r[0].intensity} grams per kWh cleaner in ${r[0].name} than in ${r.at(-1).name}`, sub: 'Carbon intensity by region this half hour, in grams of CO₂ per kWh.', legend: key,
      draw: (el, label) => sideways(el, { items: r.map((x) => ({ name: x.name, value: x.intensity, limit: max, text: x.intensity, colour: carbon(Math.max(40, x.intensity)), mix: x.mix })), max, label, read: (x) => `<b>${x.name}</b>${Object.entries(x.mix).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => tipRow(k[0].toUpperCase() + k.slice(1), `${v}%`)).join('')}` }),
      table: () => [['Region', 'g/kWh', 'Main source'], r.map((x) => { const m = Object.entries(x.mix).sort((a, b) => b[1] - a[1])[0]; return [x.name, x.intensity, `${m[0]}, ${m[1]}%`]; })] });
  }
  if (n.interconnectors) {
    const c = n.interconnectors, net = n.national.netImports, most = c.reduce((a, b) => (Math.abs(b.mw) > Math.abs(a.mw) ? b : a));
    card('place', { title: `Britain is ${net >= 0 ? 'importing' : 'exporting'} ${gw(Math.abs(net))} overall, with ${most.name} the busiest cable`, sub: 'Flow on each cable abroad now. The pale bar is what it can carry.',
      draw: (el, label) => sideways(el, { two: true, row: 31, max: 2000, items: c.map((x) => ({ name: `${x.name}, ${x.country}`.replace('Northern Ireland', 'N. Ireland'), value: x.mw, limit: d.capacity[x.code], text: `${n0(Math.abs(x.mw))} MW`, colour: x.mw >= 0 ? token('imports') : '#e8a04e', x })), label, read: ({ x }) => `<b>${x.name}</b>${tipRow(x.mw >= 0 ? `From ${x.country}` : `To ${x.country}`, `${n0(Math.abs(x.mw))} MW`)}${tipRow('Capacity', `${n0(d.capacity[x.code])} MW`)}` }),
      table: () => [['Cable', 'Country', 'MW (import is positive)'], c.map((x) => [x.name, x.country, n0(x.mw)])] });
  }
  if (d.neighbours || d.ireland) {
    const rows = [...(d.neighbours?.countries ?? []).map((c) => [c.name, c.price === null ? '–' : `€${c.price.toFixed(2)}`, c.renewables === null ? '–' : `${Math.round(c.renewables)}%`, c.top ?? '–'])];
    if (d.ireland) rows.push(['Island of Ireland', d.ireland.eurPerMWh === null ? '–' : `€${d.ireland.eurPerMWh.toFixed(2)}*`, d.ireland.wind === null ? '–' : `${Math.round((((d.ireland.wind ?? 0) + (d.ireland.solar ?? 0)) / d.ireland.demand) * 100)}%*`, `Carbon ${d.ireland.carbon ?? '–'} g/kWh`]);
    const ok = (d.neighbours?.countries ?? []).filter((c) => c.price !== null).sort((a, b) => a.price - b.price);
    card('place', { title: ok.length > 1 ? `Power is cheapest in ${the(ok[0].name)} and dearest in ${the(ok.at(-1).name)}` : 'The neighbours', sub: 'Prices are per megawatt-hour, for now.', body: `<div class="scroll"><table class="plain"><thead><tr><th scope="col">Country</th><th scope="col">Price</th><th scope="col">Renewable</th><th scope="col">Main source</th></tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`, note: d.ireland ? '* Ireland’s price is its balancing price, not day-ahead, and its share is wind and solar against demand.' : '' });
  } else waiting('place', 'Waiting for the neighbours', 'Energy-Charts allows two requests a minute, so this takes a few minutes after a start.');
  const b = d.bottlenecks;
  if (b?.rows.length) {
    const r = b.rows.slice(0, 9), full = b.rows.filter((x) => x.flow >= x.limit);
    card('place', { title: full.length ? `${full.length} of ${b.rows.length} bottlenecks ${full.length === 1 ? 'was' : 'were'} forecast to be over ${full.length === 1 ? 'its' : 'their'} limit now` : 'No bottleneck was forecast to be full now', sub: 'Flow as a share of the limit, from NESO’s day-ahead forecast, before it steps in.',
      draw: (el, label) => sideways(el, { items: r.map((x) => ({ name: LIMITS[x.name] ?? x.name, value: Math.max(0, x.flow / x.limit), limit: 1, text: `${Math.round((x.flow / x.limit) * 100)}%`, colour: x.flow >= x.limit ? '#e8604f' : '#5f8796', x })), max: Math.max(1, ...r.map((x) => x.flow / x.limit)), label, read: ({ name, x }) => `<b>${name}</b>${tipRow('Flow', gw(x.flow))}${tipRow('Limit', gw(x.limit))}${tipRow('NESO code', x.name)}` }),
      note: 'Plain names are our reading of NESO’s codes. Codes without one are shown as they are.', table: () => [['Code', 'Flow', 'Limit'], b.rows.map((x) => [x.name, gw(x.flow), gw(x.limit)])] });
  } else if (b) waiting('place', 'NESO has not published today’s bottleneck limits', `The newest are for ${dayName(b.newest)}. This will fill in when they arrive.`);
}

function year(d) {
  const y = d.year;
  if (y) {
    const s = y.sources, rows = y.days.map((r) => [Date.parse(r[0]), ...r.slice(1)]), best = y.shares.indexOf(Math.max(...y.shares)), long = (t) => dayName(t, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    card('year', { wide: true, title: `${FUELS[s[best]]} was the biggest source, with ${Math.round(y.shares[best] * 100)}% of the year’s power. Low-carbon sources made ${Math.round(y.lowCarbon * 100)}%`, sub: 'Average supply each day, in gigawatts.', legend: fuelLegend(s, y.shares.map((v) => `${Math.round(v * 100)}%`)),
      draw: (el, label) => stacked(el, { rows, colours: s.map((f) => colour[f]), ends: s.map((f) => FUELS[f].split(' ')[0]), fmt: (v) => v / 1000, label, read: readMix(s, long) }), note: 'Low-carbon here means wind, solar, hydro, nuclear and biomass.',
      table: () => [['Day', ...s.map((f) => FUELS[f])], [...rows].reverse().map((r) => [dayName(r[0]), ...r.slice(1).map((v) => gw(v))])] });
    const r = y.records.find((x) => x.name === 'Cleanest half hour');
    card('year', { wide: true, title: `The cleanest half hour was ${Math.round(r.value)} grams per kWh, on ${long(r.at)}`, sub: 'Every half hour of the year: one column a day, midnight at the top. Darker is cleaner.', legend: key,
      draw: (el, label) => heat(el, { rows: y.carbon, colour: carbon, label, read: ([dd, line], k) => `<b>${dayName(dd)}, ${String(k >> 1).padStart(2, '0')}:${k % 2 ? '30' : '00'} GMT</b>${line[k] === null ? 'No data' : tipRow('Carbon', `${line[k]} g/kWh`)}` }),
      note: 'Dark columns are windy spells. The darker middle of the day in summer is solar.' });
    const m = y.months, name = (x, o) => new Date(`${x}-15`).toLocaleDateString('en-GB', o);
    card('year', { wide: true, title: 'Each source has its own season', sub: 'Average output by month, in gigawatts. Each source has its own scale, and its highest month is labelled.', body: `<div class="multi">${s.map((f) => `<div style="--c:${colour[f]}"><h4>${icon(f)}${FUELS[f]}</h4><div class="chart" data-f="${f}"></div></div>`).join('')}</div>`,
      table: () => [['Month', ...s.map((f) => FUELS[f])], m.map((x) => [name(x[0], { month: 'long', year: 'numeric' }), ...x.slice(1, -1).map((v) => gw(v))])] });
    const go = () => document.querySelectorAll('[data-f]').forEach((el) => {
      const i = s.indexOf(el.dataset.f) + 1, max = Math.max(...m.map((x) => x[i]));
      bars(el, { bare: true, h: 104, items: m.map((x, k) => ({ value: x[i], m: x[0], colour: colour[el.dataset.f], faint: x.at(-1) < 1200, tick: name(x[0], { month: 'narrow' }), mark: k === m.findIndex((q) => q[i] === max) ? (max / 1000).toFixed(1) : '' })), label: `${FUELS[el.dataset.f]} by month`, read: (x) => `<b>${name(x.m, { month: 'long', year: 'numeric' })}</b>${tipRow(FUELS[el.dataset.f], gw(x.value))}` });
    });
    go(); redraw.push(go);
    $('records').innerHTML = y.records.map((x) => `<div><span>${x.name}</span><b>${x.unit === 'GW' ? x.value.toFixed(1) : Math.round(x.value)} <small>${x.unit}</small></b><span>${dayName(x.at, { day: 'numeric', month: 'long', year: 'numeric' })}, ${clock(x.at)}</span></div>`).join('');
  } else waiting('year', 'Waiting for the year’s figures', 'It is one large download from NESO.');
  const p = d.prices;
  if (p?.days.length > 6) {
    const rows = p.days.map((x) => [Date.parse(x[0]), x[1], x[3]]), avg = p.days.map((x) => [Date.parse(x[0]), x[2]]), mean = avg.reduce((a, x) => a + x[1], 0) / avg.length;
    const sorted = p.days.map((x) => x[3]).sort((a, b) => a - b), hi = sorted[Math.floor(sorted.length * 0.95)], lo = Math.min(0, [...p.days.map((x) => x[1])].sort((a, b) => a - b)[Math.floor(p.days.length * 0.02)]);
    card('year', { title: `The system price averaged ${money(mean)}, and fell below zero in ${n0(p.belowZero)} half hours`, sub: `Daily average, and each day’s range, in pounds per megawatt-hour${p.complete ? '' : `. Still loading: ${p.days.length} days so far`}.`,
      draw: (el, label) => lines(el, { series: [{ pts: avg, colour: '#f4d35e', width: 1.6 }], band: rows, bandColour: '#f4d35e', lo, hi, fmt: (v) => `£${v}`.replace('£-', '−£'), refs: [{ v: 0, solid: true }], label, read: (t, i) => `<b>${dayName(t)}</b>${tipRow('Highest', money(p.days[i][3]))}${tipRow('Average', money(p.days[i][2]))}${tipRow('Lowest', money(p.days[i][1]))}` }),
      note: 'The rarest spikes are cut off so they do not flatten the rest. The table has them.', table: () => [['Day', 'Lowest', 'Average', 'Highest'], [...p.days].reverse().map((x) => [dayName(x[0]), money(x[1]), money(x[2]), money(x[3])])] });
  } else waiting('year', 'Collecting the year’s prices', 'The server asks Elexon for one day at a time and saves each one. The first year takes about 20 minutes.');
  if (d.costs) {
    const c = d.costs.days, total = c.reduce((a, x) => a + x[1], 0), worst = c.reduce((a, b) => (b[1] > a[1] ? b : a));
    card('year', { title: `Working around full power lines cost ${big(total)}`, sub: `NESO’s daily cost, in millions of pounds. The dearest day was ${dayName(worst[0])}, at ${big(worst[1])}.`,
      draw: (el, label) => lines(el, { series: [{ pts: c.map((x) => [Date.parse(x[0]), x[1]]), colour: '#e8604f', width: 1.5, fill: true }], fmt: (v) => `£${v / 1e6}m`, label, read: (t, i) => `<b>${dayName(t)}</b>${tipRow('Cost', big(c[i][1]))}` }),
      note: `Paying some stations to turn down and others, past the bottleneck, to turn up. The newest day is ${dayName(c.at(-1)[0])}.`, table: () => [['Day', 'Cost', 'Net MWh'], [...c].reverse().map((x) => [dayName(x[0]), big(x[1]), n0(x[2])])] });
  }
}

async function load() {
  let ok = false;
  try {
    const r = await fetch('/api/dash');
    if (!r.ok) throw new Error(r.status);
    const d = await r.json();
    // Leave the page alone while someone is reading a table or a value.
    if (!document.querySelector('.table[open]') && !document.activeElement?.classList.contains('chart')) {
      redraw.length = 0;
      const y = scrollY;
      for (const id of ['day', 'next', 'place', 'year']) $(id).innerHTML = '';
      top(d); day(d); next(d); place(d); year(d);
      scrollTo(0, y);
    } else top(d);
    ok = Boolean(d.mix && d.year && d.now.national);
  } catch (err) { console.error(err); $('asof').textContent = 'Cannot reach the server. Retrying.'; }
  setTimeout(load, ok ? 60_000 : 8_000);
}
let wait, width = innerWidth;
addEventListener('resize', () => { if (innerWidth === width) return; width = innerWidth; clearTimeout(wait); wait = setTimeout(() => redraw.forEach((f) => f()), 150); });
load();
