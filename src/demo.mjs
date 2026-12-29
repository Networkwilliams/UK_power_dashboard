// Made-up readings for working on the interface offline: `npm run demo`.
// Every page served in this mode is labelled as sample data.
import { readFileSync } from 'node:fs';
import { settlement, fromLondon } from './time.mjs';

const stations = JSON.parse(readFileSync(new URL('../data/stations.json', import.meta.url)));
const manual = JSON.parse(readFileSync(new URL('../data/manual.json', import.meta.url)));
const SHUT = /Aberthaw|Cottam|Drax|Eggborough|Ferrybridge|Fiddlers|Longannet|Ratcliffe|Rugeley|Uskmouth|Cockenzie|Drakelow|Marnham|Ironbridge|Kingsnorth|Tilbury B|Bradwell|Dungeness|Hinkley Point B|Hunterston|Oldbury|Wylfa|Didcot/;
const UNIT = { WIND: 60, CCGT: 180, NUCLEAR: 480, BIOMASS: 150, NPSHYD: 25, PS: 0, OCGT: 0 };
const at = (now) => new Date(now).toISOString();
const wobble = (now, k) => Math.sin(now / 97_000 + k) * 0.03 + Math.sin(now / 23_000 + k * 2) * 0.02;

export const fuel = async (now) => ({ at: now - 300_000, values: { WIND: 11800, CCGT: 6900, OCGT: 0, NUCLEAR: 4200, BIOMASS: 1900, NPSHYD: 450, PS: -20, COAL: 0, OIL: 0, OTHER: 310, INTFR: 1500, INTELEC: 990, INTIFA2: 600, INTNED: -480, INTNEM: -300, INTNSL: 1100, INTVKL: 900, INTEW: -320, INTGRNL: -360, INTIRL: -390 } });
export const frequency = async (now) => {
  const series = Array.from({ length: 120 }, (_, i) => { const t = now - 150_000 - (119 - i) * 15_000; return [t, +(50 + wobble(t, 1)).toFixed(3)]; });
  return { at: series.at(-1)[0], series };
};
export const units = async (now) => {
  const plans = [], acceptances = [], s = settlement(now);
  const seg = { settlementDate: s.date, settlementPeriod: s.period, timeFrom: at(now - 1_800_000), timeTo: at(now + 1_800_000) };
  [...stations, ...manual].filter((x) => !SHUT.test(x.name)).forEach((x, k) => x.units.forEach((u, j) => {
    const level = Math.round((UNIT[x.fuel] ?? 0) * (0.5 + ((k * 7 + j * 3) % 10) / 10));
    plans.push({ ...seg, nationalGridBmUnit: u, levelFrom: level, levelTo: level });
    if (x.fuel === 'WIND' && x.lat > 57 && k % 3 === 0) acceptances.push({ ...seg, nationalGridBmUnit: u, levelFrom: level * 0.3, levelTo: level * 0.3, acceptanceNumber: 1 });
  }));
  return { at: now, plans, acceptances };
};
export const register = async (now) => ({ at: now, units: [] });
export const price = async (now) => ({ at: Math.floor(now / 1_800_000) * 1_800_000 - 3_600_000, gbpPerMWh: 61.4, niv: -20 });
const NAMES = ['North Scotland', 'South Scotland', 'North West England', 'North East England', 'Yorkshire', 'North Wales & Merseyside', 'South Wales', 'West Midlands', 'East Midlands', 'East England', 'South West England', 'South England', 'London', 'South East England', 'England', 'Scotland', 'Wales', 'GB'];
const GRAMS = [0, 4, 45, 12, 88, 60, 290, 130, 155, 110, 240, 170, 140, 95, 120, 3, 210, 108];
export const carbon = async (now) => ({ at: now - 600_000, regions: NAMES.map((name, i) => ({ id: i + 1, name, intensity: GRAMS[i], index: '', mix: { wind: 40, gas: 30 } })) });
export const solar = async (now) => ({ at: now - 900_000, mw: 2100, capacity: 23500 });
export const embeddedWind = async (now) => ({ at: now, mw: 2300, capacity: 5900 });
export const weather = async (now) => {
  const points = [];
  for (let lat = 50; lat <= 60; lat += 1.25) for (let lon = -10.5; lon <= 3; lon += 1.5) points.push({ lat, lon, speed: 6 + (lat - 50) * 0.9 + Math.sin(lon), from: 235 + lon * 4, cloud: 60 });
  return { at: now - 600_000, points };
};
export const cutsNationalGrid = async (now) => ({ at: now, cuts: [
  { id: 'SAMPLE-1', source: 'National Grid', lat: 51.13, lon: -2.97, customers: 65, planned: false, since: at(now - 7_200_000), area: 'South West' },
  { id: 'SAMPLE-2', source: 'National Grid', lat: 51.67, lon: -3.2, customers: 7, planned: false, since: at(now - 9_200_000), area: 'South Wales' } ] });
export const cutsUkpn = async (now) => ({ at: now, cuts: [{ id: 'SAMPLE-3', source: 'UK Power Networks', lat: 51.57, lon: 0.24, customers: 40, planned: true, since: at(now - 3_200_000), area: 'Harold Hill' }] });

const H = 3_600_000, D = 24 * H, HALF = H / 2;
const half = (now) => Math.floor(now / HALF) * HALF;
const run = (from, to, step, f) => Array.from({ length: Math.floor((to - from) / step) }, (_, i) => { const t = from + i * step; return [t, f(t)]; });
const hour = (t) => (t % D) / H;
const breeze = (t) => 9500 + 5200 * Math.sin(t / 2.1e8) + 2600 * Math.sin(t / 7.3e7 + 1) + 3000 * Math.cos(((t % (365 * D)) / (365 * D)) * 2 * Math.PI);
const load = (t) => 27000 + 6500 * Math.sin(((hour(t) - 9) / 24) * 2 * Math.PI) + 3500 * Math.cos(((t % (365 * D)) / (365 * D)) * 2 * Math.PI);
const sun = (t) => Math.max(0, Math.sin(((hour(t) - 6) / 12) * Math.PI)) * (hour(t) > 6 && hour(t) < 18 ? 1 : 0) * (5500 - 4300 * Math.cos(((t % (365 * D)) / (365 * D)) * 2 * Math.PI));
const row = (t) => {
  const w = Math.max(900, breeze(t)), s = sun(t), need = load(t) - 4300 - 2100 - 500 - w - s, gas = Math.max(1500, need * 0.75), imports = need > 0 ? need * 0.25 : 0;
  const all = gas + 4300 + 2100 + 500 + w + s + imports;
  return [t, gas, 0, 4300, w * 0.82, w * 0.18, 450, imports, 2100, 320, s, 120, ((gas * 394 + 2100 * 120 + imports * 150) / all)].map(Math.round);
};
export const mixYear = async (now) => ({ at: half(now) - 4 * HALF, rows: run(Math.floor((now - 365 * D) / D) * D, half(now) - 3 * HALF, HALF, row).map((r) => r[1]) });
export const mixDay = async (now) => ({ at: half(now) - 4 * HALF, rows: run(half(now) - 27 * H, half(now) - 3 * HALF, HALF, row).map((r) => r[1]) });
export const carbonForecast = async (now) => ({ at: now, series: run(half(now) - D, half(now) + 2 * D, HALF, (t) => row(t)[12]).map(([t, v]) => [t, v, t >= now ? 1 : 0]) });
export const frequencyDay = async (now) => ({ at: now - 150_000, steady: 0.41, bins: run(now - D, now, 120_000, (t) => { const m = 50 + wobble(t, 1) * 2 + Math.sin(t / 5e6) * 0.05; return [m - 0.03, m + 0.035, m]; }).map(([t, b]) => [t, ...b]) });
export const demand = async (now) => ({ at: half(now) - HALF, actual: run(half(now) - D, half(now), HALF, (t) => Math.round(load(t) - sun(t) * 0.9)), forecast: run(half(now), half(now) + 28 * H, HALF, (t) => Math.round(load(t) - sun(t) * 0.9)) });
export const windForecast = async (now) => ({ at: now - H, series: run(half(now) - D, half(now) + 2 * D, H, (t) => Math.round(breeze(t))) });
export const marketPrice = async (now) => { const series = run(half(now) - D, half(now), HALF, (t) => +(62 + 30 * Math.sin(hour(t) / 3)).toFixed(2)); return { at: series.at(-1)[0], series }; };
export const surplus = async (now) => ({ at: now - H, days: Array.from({ length: 13 }, (_, i) => [settlement(now + (i + 2) * D).date, Math.round(14000 + 6000 * Math.sin(i * 1.3))]) });
export const margin = async (now) => ({ at: now - H / 2, series: run(half(now), half(now) + 24 * H, HALF, (t) => Math.round(21000 - (load(t) - 27000))).map(([t, v]) => [t, v, 0]) });
export const warnings = async (now) => ({ at: now, active: [], recent: [{ type: 'ELECTRICITY MARGIN NOTICE', issued: at(now - 5 * D), from: at(now - 4.5 * D), to: at(now - 4.4 * D), cancelled: true, shortfall: null }] });
export const constraintCosts = async (now) => ({ at: now - 6 * D, days: Array.from({ length: 358 }, (_, i) => { const t = now - (364 - i) * D, w = Math.max(0, breeze(t) - 9000); return [settlement(t).date, Math.round(w * 900), -Math.round(w * 9)]; }) });
export const bottlenecks = async (now) => ({ at: half(now) + 10 * H, rows: [['SSHARN3', 8650, 10590], ['SCOTEX', 6100, 5900], ['SSE_SP2', 3450, 3300], ['FLOWSTH', 10100, 5100], ['ESTEX', 7000, 2300], ['SEIMPPR23', 6850, 1900]].map(([name, limit, flow]) => ({ name, t: half(now), limit, flow })) });
export const neighbours = async (now) => ({ at: half(now), countries: [['France', 41.2, 27, 'Nuclear'], ['Belgium', 78.4, 44, 'Nuclear'], ['Netherlands', 84.1, 52, 'Fossil gas'], ['Denmark', 36.9, 81, 'Wind offshore'], ['Norway', 58.3, 99, 'Hydro water reservoir']].map(([name, price, renewables, top]) => ({ name, price, renewables, top, at: half(now) })) });
export const ireland = async (now) => ({ at: now - 900_000, demand: 4310, wind: 3388, solar: 0, carbon: 131 });
export const irishPrice = async (now) => ({ at: now - H, eurPerMWh: 104.2 });
export const cutsNorthern = async (now) => ({ at: now, cuts: [{ id: 'SAMPLE-4', source: 'Northern Powergrid', lat: 53.78, lon: -1.63, customers: 91, planned: false, since: at(now - 4 * H), area: 'Yorkshire' }] });
export const cutsSsen = async (now) => ({ at: now, cuts: [{ id: 'SAMPLE-5', source: 'SSEN', lat: 57.5, lon: -4.2, customers: 120, planned: false, since: at(now - 2 * H), area: 'Highland' }] });
export const pricesOn = async (date) => run(Date.parse(date), Math.min(Date.parse(date) + D, Date.now() - H), HALF, (t) => +(150 - breeze(t) / 130 + 35 * Math.sin((hour(t) - 11) / 24 * 4 * Math.PI)).toFixed(2));
export const bidsIn = async () => ({ published: true, units: new Map([['SGRWO-3', { mwh: 260 + 180 * Math.random(), paid: 9100 }]]) });

/* ---------- replay, station pages and Ireland ---------- */
const irish = JSON.parse(readFileSync(new URL('../data/ireland.json', import.meta.url)));
const live = [...stations, ...manual].filter((x) => !SHUT.test(x.name));
/** Gusts cross the country from the west, so wind farms light up in turn. */
const storm = (t, lon) => 0.12 + 0.88 * Math.max(0, Math.sin(((t / H + 6 - (lon + 8) * 0.9) / 24) * Math.PI)) ** 1.5;
const unitLevel = (x, k, j, t) => (x.fuel === 'WIND' ? 110 * storm(t, x.lon) * (0.7 + ((k * 7 + j * 3) % 10) / 16)
  : x.fuel === 'CCGT' ? 330 * Math.max(0, 1 - storm(t, 0) * 1.05) * (0.5 + ((k + j) % 5) / 5) : (UNIT[x.fuel] ?? 0) * 0.9);
const startOf = ({ date, period }) => fromLondon(`${date}T00:00:00`) + (period - 1) * HALF;
const segment = (u, t, level, extra) => ({ nationalGridBmUnit: u, timeFrom: at(t), timeTo: at(t + HALF), levelFrom: Math.round(level), levelTo: Math.round(level), ...extra });
export const plansIn = async (s) => live.flatMap((x, k) => x.units.map((u, j) => segment(u, startOf(s), unitLevel(x, k, j, startOf(s)))));
export const acceptancesIn = async (s) => live.flatMap((x, k) => (x.fuel === 'WIND' && x.lat > 57 && k % 3 === 0 ? x.units.map((u, j) => segment(u, startOf(s), unitLevel(x, k, j, startOf(s)) * 0.4, { acceptanceNumber: 1 })) : []));
export const fuelDay = async (date) => new Map(run(startOf({ date, period: 1 }), startOf({ date, period: 51 }), HALF, (t) => { const s = storm(t, -1); return { WIND: Math.round(17000 * s), CCGT: Math.round(16500 * (1 - s) + 1500), NUCLEAR: 4300, BIOMASS: 2000, NPSHYD: 500, OTHER: 300, PS: 0, INTFR: Math.round(1500 * (1 - 2 * s)), INTELEC: 600, INTNED: Math.round(900 * (1 - 2 * s)), INTNSL: 1100, INTVKL: Math.round(1200 * (1 - 2 * s)), INTEW: -300, INTIRL: -250 }; }));
export const mixBetween = async (a, b) => run(a, b, HALF, row).map((r) => r[1]);
export const regionsBetween = async (a, b) => new Map(run(a, b, HALF, (t) => Object.fromEntries(GRAMS.map((g, i) => [i + 1, Math.round(g * (1.6 - storm(t, -1)))]))));
export const windBetween = async (a, b) => {
  const points = []; for (let lat = 50; lat <= 60; lat += 1.25) for (let lon = -10.5; lon <= 3; lon += 1.5) points.push([lat, lon]);
  const times = run(a, b, H, (t) => t).map((x) => x[0]);
  return { points, times, speed: points.map((p) => times.map((t) => 4 + 22 * storm(t, p[1]))), from: points.map((p) => times.map((t) => 200 + 60 * storm(t, p[1]))) };
};
export const unitBetween = async (id, a, b) => {
  const u = id.replace(/^T_/, ''), k = live.findIndex((x) => x.units.includes(u)), x = live[k], j = x.units.indexOf(u);
  const plans = run(a, b, HALF, (t) => segment(u, t, unitLevel(x, k, j, t))).map((r) => r[1]);
  return { plans, acceptances: x.fuel === 'WIND' ? plans.filter((_, i) => i % 9 < 3).map((p) => ({ ...p, levelFrom: p.levelFrom * 0.4, levelTo: p.levelTo * 0.4, acceptanceNumber: 1 })) : [] };
};
export const irishUnits = async (now) => ({ at: half(now), units: Object.fromEntries(irish.flatMap((s, k) => s.units.map((u, j) => [u, run(half(now), half(now) + 3.5 * H, HALF / 2, (t) => Math.round({ wind: 26 + ((k * 5 + j) % 9) * 5, gas: k % 3 ? 210 : 0, hydro: 18, biomass: 60, storage: 0, solar: 0, other: 0 }[s.fuel] + Math.sin(t / 4e6 + k) * 4))]))) });
export const area = async (outcode) => { if (outcode !== 'BS1') throw new Error('Sample mode knows only BS1'); return { outcode, name: 'Bristol', lat: 51.45, lon: -2.59, region: 11, regionName: 'South West England' }; };

/* ---------- alerts ---------- */
export const gusts = async (now) => {
  const places = [['Stornoway', -6.39], ['Oban', -5.47], ['Glasgow', -4.25], ['Edinburgh', -3.19], ['Leeds', -1.55], ['Bristol', -2.59]], times = run(half(now) - 3 * H, half(now) + 60 * H, H, (t) => t).map((x) => x[0]);
  const gust = (t, lon) => 30 + 46 * Math.exp(-(((t - half(now)) / H - 14 - (lon + 6) * 0.9) ** 2) / 40);
  return { at: now, times, places: places.map(([name, lon]) => ({ name, lon, lat: 56, gusts: times.map((t) => gust(t, lon)) })) };
};
export const weatherWarnings = async (now) => ({ at: now, active: [{ id: 'sample', colour: 'Yellow', type: 'wind', areas: ['Highlands & Eilean Siar', 'Strathclyde'], valid: null, from: now + 9 * H, to: now + 24 * H, link: null }] });
export const allTime = async (now) => ({ at: now, records: { 'Most wind': { value: 30, at: now - 90 * D }, 'Most solar': { value: 30, at: now - 200 * D }, 'Least gas': { value: 0.1, at: now - 100 * D }, 'Cleanest half hour': { value: 5, at: now - 100 * D } } });
export const pastAlerts = (now) => [
  { id: 'sample-record', kind: 'record', level: 'warning', at: now - 3 * D, issued: now - 3 * D + H, sent: true, title: 'Wind record: 24.02 GW', text: 'Sample alert. The most wind power since this data began in 2009.' },
  { id: 'sample-frequency', kind: 'frequency', level: 'serious', at: now - 5 * D, issued: now - 5 * D, sent: true, title: 'Grid frequency fell to 49.64 Hz', text: 'Sample alert. It normally stays between 49.8 and 50.2 Hz.' },
];
