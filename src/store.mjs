// Polls every feed on its own schedule and assembles the snapshot the map reads.
import { readFileSync, existsSync } from 'node:fs';
import { mkdir, writeFile, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import * as sources from './sources.mjs';
import { buildIndex, stationOutput } from './stations.mjs';
import { deriveUnits } from './output.mjs';
import { INTERCONNECTORS } from './interconnectors.mjs';
import { prepare, powerFlow, nearest } from './flow.mjs';
import { downloadGrid } from './grid.mjs';
import { downloadRegions } from './regions.mjs';
import { Replay } from './replay.mjs';
import { downloadFarms } from './farms.mjs';
import { Alerts } from './alerts.mjs';
import { stationWeek } from './station.mjs';
import { History } from './history.mjs';
import { dashboard, yearSummary } from './dash.mjs';

const MIN = 60_000;
const read = (f) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url)));
const towns = read('towns.json'), irish = read('ireland.json');
const BUNDLED = { release: 'June 2021', farms: read('solar.json') };

// every: how often to ask. stale: how old the newest reading may get before
// /api/status calls the feed late, allowing for each source's usual delay.
export const FEEDS = {
  fuel: { label: 'Generation and interconnectors', source: 'Elexon', every: 2 * MIN, stale: 20 * MIN, kind: 'measured' },
  frequency: { label: 'Grid frequency', source: 'Elexon', every: MIN, stale: 10 * MIN, kind: 'measured' },
  units: { label: 'Power station output', source: 'Elexon', every: MIN, stale: 10 * MIN, kind: 'derived' },
  register: { label: 'Unit register', source: 'Elexon', every: 24 * 60 * MIN, stale: 72 * 60 * MIN, kind: 'reference' },
  price: { label: 'System price', source: 'Elexon', every: 10 * MIN, stale: 150 * MIN, kind: 'measured' },
  carbon: { label: 'Regional carbon intensity', source: 'Carbon Intensity API', every: 10 * MIN, stale: 90 * MIN, kind: 'estimated' },
  solar: { label: 'Solar output', source: 'Sheffield Solar', every: 10 * MIN, stale: 120 * MIN, kind: 'estimated' },
  embeddedWind: { label: 'Small wind farms', source: 'NESO', every: 30 * MIN, stale: 180 * MIN, kind: 'estimated' },
  weather: { label: 'Wind and cloud', source: 'Open-Meteo', every: 30 * MIN, stale: 120 * MIN, kind: 'modelled' },
  cutsNationalGrid: { label: 'Power cuts: Midlands, South West, S Wales', source: 'National Grid', every: 5 * MIN, stale: 30 * MIN, kind: 'measured' },
  cutsNorthern: { label: 'Power cuts: North East, Yorkshire', source: 'Northern Powergrid', every: 5 * MIN, stale: 30 * MIN, kind: 'measured' },
  cutsSsen: { label: 'Power cuts: north Scotland, central south', source: 'SSEN', every: 5 * MIN, stale: 30 * MIN, kind: 'measured' },
  frequencyDay: { label: 'Frequency, last 24 hours', source: 'Elexon', every: 10 * MIN, stale: 30 * MIN, kind: 'measured' },
  demand: { label: 'Demand and its forecast', source: 'Elexon', every: 10 * MIN, stale: 120 * MIN, kind: 'measured' },
  windForecast: { label: 'Wind forecast', source: 'Elexon', every: 30 * MIN, stale: 12 * 60 * MIN, kind: 'forecast' },
  marketPrice: { label: 'Market price', source: 'Elexon', every: 15 * MIN, stale: 120 * MIN, kind: 'measured' },
  margin: { label: 'Spare power, next day', source: 'Elexon', every: 30 * MIN, stale: 180 * MIN, kind: 'forecast' },
  surplus: { label: 'Spare power, 2 to 14 days', source: 'Elexon', every: 60 * MIN, stale: 36 * 60 * MIN, kind: 'forecast' },
  warnings: { label: 'Control room notices', source: 'Elexon', every: 5 * MIN, stale: 30 * MIN, kind: 'measured' },
  carbonForecast: { label: 'Carbon forecast', source: 'Carbon Intensity API', every: 30 * MIN, stale: 120 * MIN, kind: 'forecast' },
  mixDay: { label: 'Generation mix, last 24 hours', source: 'NESO', every: 15 * MIN, stale: 240 * MIN, kind: 'measured' },
  mixYear: { label: 'Generation mix, past year', source: 'NESO', every: 12 * 60 * MIN, stale: 36 * 60 * MIN, kind: 'measured' },
  constraintCosts: { label: 'Cost of full power lines', source: 'NESO', every: 12 * 60 * MIN, stale: 14 * 24 * 60 * MIN, kind: 'measured' },
  bottlenecks: { label: 'Bottleneck limits', source: 'NESO', every: 60 * MIN, stale: 60 * MIN, kind: 'forecast' },
  neighbours: { label: 'Neighbours’ prices and mix', source: 'Energy-Charts', every: 60 * MIN, stale: 180 * MIN, kind: 'measured' },
  ireland: { label: 'Ireland: demand, wind and carbon', source: 'EirGrid', every: 10 * MIN, stale: 90 * MIN, kind: 'measured' },
  irishUnits: { label: 'Ireland: power station schedules', source: 'SEMO', every: 10 * MIN, stale: 60 * MIN, kind: 'scheduled' },
  irishPrice: { label: 'Ireland: balancing price', source: 'SEMO', every: 15 * MIN, stale: 180 * MIN, kind: 'measured' },
  gusts: { label: 'Wind gusts, next three days', source: 'Open-Meteo', every: 60 * MIN, stale: 180 * MIN, kind: 'forecast' },
  weatherWarnings: { label: 'Weather warnings', source: 'Met Office', every: 15 * MIN, stale: 60 * MIN, kind: 'forecast' },
  allTime: { label: 'Records since 2009', source: 'NESO', every: 24 * 60 * MIN, stale: 72 * 60 * MIN, kind: 'measured' },
  cutsUkpn: { label: 'Power cuts: London, South East, East', source: 'UK Power Networks', every: 5 * MIN, stale: 30 * MIN, kind: 'measured' },
};

export class Store {
  constructor({ gridFile, historyFile, regionsFile, replayDir, farmsFile, alerts, feeds = sources, log = console } = {}) {
    Object.assign(this, { gridFile, regionsFile, farmsFile, fetchers: feeds, log });
    this.alerts = new Alerts({ log, ...alerts });
    this.farms = BUNDLED;
    this.weeks = new Map(); this.areas = new Map();
    this.data = {};
    this.state = Object.fromEntries(Object.keys(FEEDS).map((k) => [k, { ok: null, error: null, tried: null }]));
    this.index = buildIndex();
    this.grid = null; this.net = null; this.gridError = null;
    this.timers = [];
    this.replay = new Replay({ dir: replayDir, fetchers: feeds, store: this, towns, log, workers: feeds === sources ? 4 : 1 });
    this.history = new History({ file: historyFile, fetchers: feeds, log, gap: feeds === sources ? 1500 : 0, isWind: (id) => this.index.find(id)?.fuel === 'WIND' });
  }

  async poll(name) {
    const state = this.state[name];
    state.tried = Date.now();
    try {
      this.data[name] = await this.fetchers[name](Date.now());
      state.ok = true; state.error = null;
      if (name === 'register') this.reindex();
      if (name === 'mixYear') this.year = yearSummary(this.data.mixYear);
      this.cache = null; this.dashCache = null;
    } catch (err) {
      // Keep the last good reading; its age tells the reader how old it is.
      state.ok = false; state.error = err.message;
      this.log.warn(`[${name}] ${err.message}`);
    }
  }

  /** Rebuilt when the register or the planning list changes. */
  reindex() { this.index = buildIndex(this.data.register?.units, undefined, undefined, undefined, this.farms.sites); this.cache = null; }

  async start() {
    const loop = (name, every) => {
      const run = async () => {
        await this.poll(name);
        // A failed daily feed should not wait a day to try again.
        const wait = this.state[name].ok ? every : Math.min(every, 5 * MIN);
        this.timers.push(setTimeout(run, wait * (0.95 + Math.random() * 0.1)));
      };
      return run();
    };
    this.first = Object.fromEntries(Object.entries(FEEDS).map(([k, f]) => [k, loop(k, f.every)]));
    this.ready = Promise.all(Object.values(this.first));
    this.startHistory();
    this.ready.then(() => this.watch());
    await Promise.all([this.loadGrid(), this.loadRegions(), this.loadFarms()]);
  }

  async watch() {
    if (this.stopped) return;
    if (await this.alerts.check(this)) this.cache = null;
    if (!this.stopped) this.timers.push(setTimeout(() => this.watch(), MIN));
  }

  async startHistory() {
    await this.first.register; // the register says which units are wind farms
    const run = async () => {
      try { await this.history.update(); this.historyError = null; } catch (err) { this.historyError = err.message; this.log.warn(`[history] ${err.message}`); }
      this.dashCache = null;
      // Keep going while the year is still filling in, then settle down.
      if (!this.stopped) this.timers.push(setTimeout(run, (this.history.complete || this.historyError ? 10 : 1) * MIN));
    };
    run();
  }

  dash(now = Date.now()) {
    if (!this.dashCache || now - this.dashCache.t > 30_000) this.dashCache = { t: now, value: dashboard(this, now) };
    return this.dashCache.value;
  }

  stop() { this.stopped = true; this.history.stopped = true; this.timers.forEach(clearTimeout); }

  setGrid(grid) { this.grid = grid; this.net = prepare(grid); this.cache = null; }

  async loadGrid(force = false) {
    if (!force && this.gridFile && existsSync(this.gridFile)) {
      this.setGrid(JSON.parse(readFileSync(this.gridFile)));
      return;
    }
    try {
      this.log.info('[grid] downloading transmission lines from OpenStreetMap (first start only)…');
      const grid = await downloadGrid();
      this.setGrid(grid); this.gridError = null;
      await mkdir(dirname(this.gridFile), { recursive: true });
      await writeFile(this.gridFile + '.tmp', JSON.stringify(grid));
      await rename(this.gridFile + '.tmp', this.gridFile);
      this.log.info(`[grid] ${grid.edges.length} lines, ${grid.nodes.length} substations and junctions`);
    } catch (err) {
      this.gridError = err.message;
      this.log.warn(`[grid] ${err.message}; retrying in 30 minutes`);
      if (!this.stopped) this.timers.push(setTimeout(() => this.loadGrid(), 30 * MIN));
    }
  }

  async loadRegions() {
    if (this.regionsFile && existsSync(this.regionsFile)) { this.regions = JSON.parse(readFileSync(this.regionsFile)); return; }
    try {
      this.regions = await downloadRegions(); this.regionsError = null;
      await mkdir(dirname(this.regionsFile), { recursive: true });
      await writeFile(this.regionsFile, JSON.stringify(this.regions));
    } catch (err) {
      this.regionsError = err.message;
      this.log.warn(`[regions] ${err.message}; retrying in 30 minutes`);
      if (!this.stopped) this.timers.push(setTimeout(() => this.loadRegions(), 30 * MIN));
    }
  }

  /** Use the newest list of solar farms, and look for a newer one each week. */
  async loadFarms() {
    if (!this.farmsFile) return;
    try {
      if (existsSync(this.farmsFile)) { const f = JSON.parse(readFileSync(this.farmsFile)); if (f.farms?.length) { this.farms = f; this.reindex(); } }
    } catch (err) { this.log.warn(`[farms] ${err.message}`); }
    let wait = 7 * 24 * 60 * MIN;
    try {
      const f = await downloadFarms({ have: this.farms.sites && this.farms.url });
      this.farmsError = null;
      if (f) {
        this.farms = f; this.reindex();
        await mkdir(dirname(this.farmsFile), { recursive: true });
        await writeFile(`${this.farmsFile}.tmp`, JSON.stringify(f));
        await rename(`${this.farmsFile}.tmp`, this.farmsFile);
        this.log.info(`[farms] ${f.farms.length} solar farms, ${f.release} list`);
      }
    } catch (err) { this.farmsError = err.message; wait = 6 * 60 * MIN; this.log.warn(`[farms] ${err.message}; using the ${this.farms.release} list`); }
    if (!this.stopped) this.timers.push(setTimeout(() => this.loadFarms(), wait));
  }

  /** Irish stations now, from SEMO's schedule. */
  irishStations(now) {
    const d = this.data.irishUnits;
    if (!d || now - d.at > 4 * 60 * MIN) return [];
    const level = (list) => list?.findLast((x) => x[0] <= now)?.[1] ?? list?.[0]?.[1] ?? 0;
    return irish.map((s) => ({ id: s.id, name: s.name, lon: s.lon, lat: s.lat, fuel: s.fuel, irish: true, mw: Math.round(s.units.reduce((a, u) => a + level(d.units[u]), 0)) }));
  }

  /** Everything a station page shows. Kept for ten minutes. */
  async station(id, now = Date.now()) {
    const ie = irish.find((s) => s.id === id);
    if (ie) {
      const d = this.data.irishUnits, times = [...new Set(ie.units.flatMap((u) => (d?.units[u] ?? []).map((x) => x[0])))].sort((a, b) => a - b);
      return { id, irish: true, series: times.map((t) => [t, Math.round(ie.units.reduce((a, u) => a + (d.units[u]?.find((x) => x[0] === t)?.[1] ?? 0), 0))]) };
    }
    const station = this.snapshot(now).stations?.list.find((s) => s.id === id);
    if (!station) return null;
    let hit = this.weeks.get(id);
    if (!hit || now - hit.t > 10 * MIN) {
      hit = { t: now, value: stationWeek({ station, index: this.index, fetchers: this.fetchers, now }) };
      this.weeks.set(id, hit);
      hit.value.catch(() => this.weeks.delete(id));
      if (this.weeks.size > 100) this.weeks.delete(this.weeks.keys().next().value);
    }
    return hit.value;
  }

  async area(outcode) {
    if (!this.areas.has(outcode)) {
      const p = this.fetchers.area(outcode);
      this.areas.set(outcode, p);
      p.catch(() => this.areas.delete(outcode));
      if (this.areas.size > 500) this.areas.delete(this.areas.keys().next().value);
    }
    return this.areas.get(outcode);
  }

  snapshot(now = Date.now()) {
    if (this.cache && now - this.cache.t < 20_000) return this.cache.value;
    const d = this.data;
    const value = { time: new Date(now).toISOString(), sample: this.sample ?? false };
    const when = (x) => (x ? new Date(x.at).toISOString() : null);

    if (d.fuel) {
      const v = d.fuel.values;
      const g = (...codes) => codes.reduce((s, c) => s + (v[c] ?? 0), 0);
      const cables = Object.entries(INTERCONNECTORS).filter(([c]) => c in v).map(([code, i]) => ({ code, ...i, mw: v[code] }));
      const net = cables.reduce((s, c) => s + c.mw, 0);
      const mix = {
        wind: g('WIND') + (d.embeddedWind?.mw ?? 0), gas: g('CCGT', 'OCGT'), nuclear: g('NUCLEAR'), solar: d.solar?.mw ?? 0,
        biomass: g('BIOMASS'), hydro: g('NPSHYD'), storage: Math.max(0, g('PS')), other: g('COAL', 'OIL', 'OTHER'),
      };
      for (const k in mix) mix[k] = Math.round(mix[k]);
      const generation = Object.values(mix).reduce((a, b) => a + b, 0);
      value.national = {
        at: when(d.fuel), mix, generation, netImports: net, pumping: Math.max(0, -g('PS')),
        demand: Math.round(generation + net - Math.max(0, -g('PS'))),
        embeddedWind: d.embeddedWind ? Math.round(d.embeddedWind.mw) : null,
      };
      value.interconnectors = cables;
    }
    if (d.frequency) value.frequency = { at: when(d.frequency), hz: d.frequency.series.at(-1)[1], series: d.frequency.series };
    if (d.price) value.price = { at: when(d.price), gbpPerMWh: d.price.gbpPerMWh };
    if (d.carbon) value.carbon = { at: when(d.carbon), regions: d.carbon.regions };
    if (d.ireland) value.ireland = { ...d.ireland, at: when(d.ireland), eurPerMWh: d.irishPrice?.eurPerMWh ?? null };
    value.irishStations = this.irishStations(now);
    if (d.solar) value.solar = { at: when(d.solar), mw: d.solar.mw, capacity: d.solar.capacity };
    value.alerts = this.alerts.view();
    if (d.warnings) value.warnings = d.warnings.active;
    if (d.weather) value.weather = { at: when(d.weather), points: d.weather.points };
    const cuts = [d.cutsNationalGrid, d.cutsUkpn, d.cutsNorthern, d.cutsSsen].filter(Boolean);
    if (cuts.length) value.cuts = cuts.flatMap((c) => c.cuts);

    // Plans cover one half hour; never read them past their end.
    if (d.units && now - d.units.at < 30 * MIN) {
      const t = Math.min(now, d.units.at + 5 * MIN);
      const { stations, unplaced, turnedDownWind } = stationOutput(deriveUnits(d.units.plans, d.units.acceptances, t), this.index);
      value.stations = { at: new Date(t).toISOString(), list: stations, unplaced: unplaced.slice(0, 50), unplacedMw: unplaced.reduce((s, u) => s + u.mw, 0), turnedDownWind };
      if (this.net) {
        const feed = [
          ...stations.map((s) => ({ lon: s.lon, lat: s.lat, mw: s.mw, fuel: s.fuel })),
          ...(value.interconnectors ?? []).map((c) => ({ lon: c.at[0], lat: c.at[1], mw: c.mw, fuel: 'imports' })),
        ];
        value.flow = powerFlow(this.net, feed, towns);
        // Stations well away from the grid (mostly offshore wind) get a straight
        // line to the substation the model feeds them into. Not a real route.
        value.flow.links = stations.filter((s) => s.mw >= 5).flatMap((s) => {
          const [node, km] = nearest(this.net, [s.lon, s.lat]);
          return km > 6 && km < 250 ? [{ from: [s.lon, s.lat], to: this.net.nodes[node], mw: s.mw, fuel: s.fuel }] : [];
        });
      }
    }
    this.cache = { t: now, value };
    return value;
  }

  extraMetrics(now = Date.now()) {
    const d = this.data, next = (s) => s?.find((r) => r[0] > now)?.[1];
    return { market: d.marketPrice?.series.at(-1)[1], neighbours: d.neighbours?.countries, forecast: { demand: next(d.demand?.forecast) ?? NaN, wind: next(d.windForecast?.series) ?? NaN } };
  }

  status(now = Date.now()) {
    const feeds = Object.entries(FEEDS).map(([name, f]) => {
      const at = this.data[name]?.at ?? null;
      const age = at === null ? null : Math.max(0, now - at);
      const status = this.state[name].tried === null || (at === null && this.state[name].ok === null) ? 'starting'
        : at === null ? 'down' : age > f.stale ? 'late' : 'ok';
      return { name, label: f.label, source: f.source, kind: f.kind, status, newest: at && new Date(at).toISOString(), ageSeconds: age === null ? null : Math.round(age / 1000), error: this.state[name].error };
    });
    return { feeds, grid: this.grid ? { status: 'ok', built: this.grid.built, lines: this.grid.edges.length } : { status: this.gridError ? 'down' : 'starting', error: this.gridError }, regions: { status: this.regions ? 'ok' : this.regionsError ? 'down' : 'starting', error: this.regionsError ?? null }, farms: { status: this.farmsError ? 'late' : 'ok', error: this.farmsError ?? null, release: this.farms.release, count: this.farms.farms.length } };
  }
}
