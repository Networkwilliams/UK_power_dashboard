// A past day, half hour by half hour: station output, cables, mix, regional
// carbon, wind and the modelled power flow. Built on request, then kept on disk.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { mkdir, writeFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { settlement, fromLondon } from './time.mjs';
import { deriveUnits } from './output.mjs';
import { stationOutput } from './stations.mjs';
import { powerFlow, nearest } from './flow.mjs';
import { INTERCONNECTORS } from './interconnectors.mjs';
import { MIX_COLUMNS } from './sources.mjs';

const HALF = 1_800_000, DAY = 86_400_000, KEEP = 40, VERSION = 1;
const nextDay = (date) => new Date(Date.parse(`${date}T12:00Z`) + DAY).toISOString().slice(0, 10);

/** Why a date cannot be replayed, or null when it can. */
export function refuse(date, now = Date.now()) {
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) return 'Use a date like 2026-12-28';
  if (date >= settlement(now).date) return 'Pick a day before today';
  if (date < settlement(now - 730 * DAY).date) return 'Replay goes back two years';
  return null;
}

export class Replay {
  constructor({ dir, fetchers, store, towns, log = console, workers = 4 }) {
    Object.assign(this, { dir, fetchers, store, towns, log, workers });
    this.jobs = new Map(); // date -> { done, total, error, data }
    this.queue = Promise.resolve(); // one day at a time, to go easy on Elexon
  }

  /** Current state of a day; starts building it if nobody has asked yet. */
  open(date) {
    let job = this.jobs.get(date);
    if (job && !job.error) return job;
    const file = this.dir && join(this.dir, `${date}.json`);
    if (file && existsSync(file)) {
      try {
        const data = JSON.parse(readFileSync(file));
        // Rebuild days saved before the power lines had arrived.
        if (data.version === VERSION && (data.flow || !this.store.net)) { job = { done: 1, total: 1, data }; this.remember(date, job); return job; }
      } catch { /* fall through and rebuild */ }
    }
    job = { done: 0, total: 50, error: null, data: null };
    this.remember(date, job);
    this.queue = this.queue.then(async () => {
      try {
        job.data = await this.build(date, job);
        if (file) {
          await mkdir(this.dir, { recursive: true });
          await writeFile(`${file}.tmp`, JSON.stringify(job.data));
          await rename(`${file}.tmp`, file);
          const old = readdirSync(this.dir).filter((f) => f.endsWith('.json')).sort();
          for (const f of old.slice(0, Math.max(0, old.length - KEEP))) await unlink(join(this.dir, f));
        }
      } catch (err) { job.error = err.message; this.log.warn(`[replay ${date}] ${err.message}`); }
    });
    return job;
  }

  remember(date, job) {
    this.jobs.delete(date); this.jobs.set(date, job);
    for (const [d, j] of this.jobs) if (this.jobs.size > 4 && d !== date && (j.data || j.error)) this.jobs.delete(d);
  }

  async build(date, job) {
    const f = this.fetchers, t0 = fromLondon(`${date}T00:00:00`), t1 = fromLondon(`${nextDay(date)}T00:00:00`);
    const times = [];
    for (let t = t0; t < t1; t += HALF) times.push(t);
    job.total = times.length + 2;

    // Extras: a missing one leaves a gap, it does not spoil the day.
    const extra = Promise.allSettled([f.mixBetween(t0, t1), f.regionsBetween(t0, t1), f.windBetween(t0, t1), f.pricesOn(date)]);
    const cables = await f.fuelDay(date);
    job.done++;

    const orders = new Map(); // each half hour also needs the instructions given in the one before
    const accepted = (t) => { if (!orders.has(t)) orders.set(t, f.acceptancesIn(settlement(t))); return orders.get(t); };
    const frames = Array(times.length);
    let next = 0;
    await Promise.all(Array.from({ length: this.workers }, async () => {
      while (next < times.length) {
        const i = next++, t = times[i];
        const [plans, now, before] = await Promise.all([f.plansIn(settlement(t)), accepted(t), accepted(t - HALF)]);
        frames[i] = stationOutput(deriveUnits(plans, [...now, ...before], t + HALF / 2), this.store.index);
        orders.delete(t - 6 * HALF);
        job.done++;
      }
    }));

    const [mix, regions, wind, prices] = (await extra).map((r) => (r.status === 'fulfilled' ? r.value : null));
    const stations = new Map();
    frames.forEach((fr, i) => {
      for (const s of fr.stations) {
        if (!stations.has(s.id)) stations.set(s.id, { id: s.id, name: s.name, lon: s.lon, lat: s.lat, fuel: s.fuel, placed: s.placed, capacity: s.capacity, mw: Array(times.length).fill(0), plan: Array(times.length).fill(0) });
        const row = stations.get(s.id);
        row.mw[i] = s.mw; row.plan[i] = s.plan;
      }
    });
    const list = [...stations.values()].filter((s) => s.mw.some((v) => v) || s.plan.some((v) => v));
    if (!list.length) throw new Error('Elexon has no station plans for that day');

    const c = Object.fromEntries(MIX_COLUMNS.map((k, i) => [k, i + 1])), at = new Map((mix ?? []).map((r) => [r[0], r]));
    const national = times.map((t) => {
      const e = cables.get(t) ?? {}, r = at.get(t), g = (...k) => k.reduce((s, x) => s + (e[x] ?? 0), 0);
      return {
        mix: { wind: g('WIND') + (r?.[c.WIND_EMB] ?? 0), gas: g('CCGT', 'OCGT'), nuclear: g('NUCLEAR'), solar: r?.[c.SOLAR] ?? 0, biomass: g('BIOMASS'), hydro: g('NPSHYD'), storage: Math.max(0, g('PS')), other: g('COAL', 'OIL', 'OTHER') },
        pumping: Math.max(0, -g('PS')), carbon: r?.[c.CARBON_INTENSITY] || null,
      };
    });
    const codes = Object.keys(INTERCONNECTORS).filter((k) => [...cables.values()].some((v) => k in v));
    const flows = Object.fromEntries(codes.map((k) => [k, times.map((t) => cables.get(t)?.[k] ?? 0)]));
    const out = {
      version: VERSION, date, times, stations: list, cables: flows, national, turnedDown: frames.map((x) => x.turnedDownWind),
      regions: regions && times.map((t) => regions.get(t) ?? null), prices: prices && times.map((t) => prices.find((p) => p[0] === t)?.[1] ?? null),
      wind: wind && { points: wind.points, times: wind.times, speed: wind.speed, from: wind.from }, flow: null, joins: [],
    };
    const net = this.store.net;
    if (net) {
      out.flow = times.map((_, i) => powerFlow(net, [
        ...list.map((s) => ({ lon: s.lon, lat: s.lat, mw: s.mw[i], fuel: s.fuel })),
        ...codes.map((k) => ({ lon: INTERCONNECTORS[k].at[0], lat: INTERCONNECTORS[k].at[1], mw: flows[k][i], fuel: 'imports' })),
      ], this.towns).lines);
      out.joins = list.flatMap((s, i) => { const [node, km] = nearest(net, [s.lon, s.lat]); return km > 6 && km < 250 ? [[i, net.nodes[node]]] : []; });
    }
    job.done = job.total;
    return out;
  }
}
