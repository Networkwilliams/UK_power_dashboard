// Shapes the stored feeds into what the dashboard page draws.
import { MIX_COLUMNS } from './sources.mjs';
import { INTERCONNECTORS } from './interconnectors.mjs';

const DAY = 86_400_000;
const col = Object.fromEntries(MIX_COLUMNS.map((c, i) => [c, i + 1]));
export const SOURCES = ['nuclear', 'biomass', 'hydro', 'wind', 'solar', 'gas', 'other', 'imports'];
/** A NESO row as MW by source, in SOURCES order. */
export const bySource = (r) => [
  r[col.NUCLEAR], r[col.BIOMASS], r[col.HYDRO] + r[col.STORAGE], r[col.WIND] + r[col.WIND_EMB], r[col.SOLAR], r[col.GAS], r[col.OTHER] + r[col.COAL], Math.max(0, r[col.IMPORTS]),
].map((x) => Math.max(0, x));
const sum = (a) => a.reduce((s, x) => s + x, 0);
const mean = (rows) => rows[0].map((_, i) => Math.round(sum(rows.map((r) => r[i])) / rows.length));
const groupBy = (list, key) => { const m = new Map(); for (const x of list) { const k = key(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };

const more = (a, b) => a > b, less = (a, b) => a < b;
const at = (name) => SOURCES.indexOf(name);
const clean = (r) => { const m = bySource(r), t = sum(m); return t > 10_000 ? ((m[at('wind')] + m[at('solar')] + m[at('hydro')] + m[at('nuclear')] + m[at('biomass')]) / t) * 100 : null; };
/** The records the dashboard lists and the alerts watch. f reads one NESO row. */
export const RECORDS = [
  { name: 'Most wind', unit: 'GW', f: (r) => bySource(r)[at('wind')] / 1000, better: more },
  { name: 'Most solar', unit: 'GW', f: (r) => bySource(r)[at('solar')] / 1000, better: more },
  { name: 'Least gas', unit: 'GW', f: (r) => (sum(bySource(r)) > 10_000 ? r[col.GAS] / 1000 : null), better: less },
  { name: 'Highest low-carbon share', unit: '%', f: clean, better: more },
  { name: 'Cleanest half hour', unit: 'g/kWh', f: (r) => r[col.CARBON_INTENSITY] || null, better: less },
  { name: 'Most power supplied', unit: 'GW', f: (r) => sum(bySource(r)) / 1000, better: more },
];

/** Heavy, slow-changing part: call only when mixYear changes. */
export function yearSummary({ rows }) {
  const days = [...groupBy(rows, (r) => new Date(r[0]).toISOString().slice(0, 10))];
  const months = [...groupBy(rows, (r) => new Date(r[0]).toISOString().slice(0, 7))];
  const total = SOURCES.map((_, i) => sum(rows.map((r) => bySource(r)[i])));
  const all = sum(total) || 1;
  const best = ({ f, better }) => rows.reduce((m, r) => { const v = f(r); return v !== null && (m === null || better(v, m.value)) ? { value: v, at: r[0] } : m; }, null);
  const i = Object.fromEntries(SOURCES.map((s, k) => [s, k]));
  return {
    sources: SOURCES,
    days: days.map(([d, r]) => [d, ...mean(r.map(bySource))]),
    months: months.map(([m, r]) => [m, ...mean(r.map(bySource)), r.length]),
    shares: total.map((x) => x / all),
    lowCarbon: sum(['wind', 'solar', 'hydro', 'nuclear', 'biomass'].map((s) => total[i[s]])) / all,
    // One row per day, 48 half hours each; null where NESO has a gap.
    carbon: days.map(([d, r]) => { const line = Array(48).fill(null); for (const x of r) line[Math.round((x[0] % DAY) / 1_800_000)] = x[col.CARBON_INTENSITY] ?? null; return [d, line]; }),
    records: RECORDS.map((r) => ({ name: r.name, unit: r.unit, ...best(r) })),
  };
}

export function dashboard(store, now = Date.now()) {
  const d = store.data, h = store.history;
  const pick = (name, f) => (d[name] ? { at: d[name].at, ...f(d[name]) } : null);
  const priceDays = Object.entries(h?.prices ?? {}).filter(([, p]) => p.length).sort((a, b) => a[0].localeCompare(b[0]));
  const allPrices = priceDays.flatMap(([, p]) => p);
  const wind = Object.entries(h?.wind ?? {}).map(([t, v]) => [+t, ...v]).filter((x) => x[0] > now - DAY).sort((a, b) => a[0] - b[0]);
  const out = {
    now: store.snapshot(now),
    mix: pick('mixDay', (x) => ({ sources: SOURCES, rows: x.rows.map((r) => [r[0], ...bySource(r)]) })),
    carbon: pick('carbonForecast', (x) => ({ series: x.series })),
    frequency: pick('frequencyDay', (x) => ({ steady: x.steady, bins: x.bins })),
    demand: pick('demand', (x) => ({ actual: x.actual, forecast: x.forecast.filter((r) => r[0] > now - DAY / 48) })),
    windForecast: pick('windForecast', (x) => ({ series: x.series.filter((r) => r[0] > now - DAY / 24) })),
    market: pick('marketPrice', (x) => ({ series: x.series })),
    surplus: pick('surplus', (x) => ({ days: x.days })),
    margin: pick('margin', (x) => ({ series: x.series })),
    warnings: pick('warnings', (x) => ({ active: x.active, recent: x.recent })),
    neighbours: pick('neighbours', (x) => ({ countries: x.countries })),
    ireland: d.ireland ? { ...d.ireland, eurPerMWh: d.irishPrice?.eurPerMWh ?? null } : null,
    costs: pick('constraintCosts', (x) => ({ days: x.days })),
    capacity: Object.fromEntries(Object.entries(INTERCONNECTORS).map(([k, c]) => [k, c.capacity])),
    year: store.year ?? null,
    prices: allPrices.length ? {
      recent: allPrices.filter((p) => p[0] > now - DAY),
      days: priceDays.map(([k, p]) => { const v = p.map((x) => x[1]); return [k, Math.min(...v), +(sum(v) / v.length).toFixed(1), Math.max(...v)]; }),
      belowZero: allPrices.filter((p) => p[1] < 0).length, complete: h.complete,
    } : null,
    windOff: wind.length ? { series: wind, mwh: Math.round(sum(wind.map((w) => w[1]))), paid: sum(wind.map((w) => w[2])) } : null,
  };
  if (d.bottlenecks) {
    const slot = Math.floor(now / 1_800_000) * 1_800_000, at = d.bottlenecks.rows.filter((r) => r.t === slot && r.limit > 0);
    out.bottlenecks = { newest: d.bottlenecks.at, rows: at.map(({ name, limit, flow }) => ({ name, limit, flow })).sort((a, b) => b.flow / b.limit - a.flow / a.limit) };
  }
  return out;
}
