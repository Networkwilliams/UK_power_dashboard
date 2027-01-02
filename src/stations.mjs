// Joins balancing mechanism units to places on the map.
import { readFileSync } from 'node:fs';

const load = (f) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url)));
const prefix = (id) => id.replace(/-[^-]*$/, '');
const tidy = (name) => name.split(',')[0].replace(/\s+(generator|generation|power station)?\s*-?\s*$/i, '').replace(/\s+\d+$/, '').trim();

/** Elexon's fuel codes, folded into the groups the map colours. */
export const GROUP = {
  WIND: 'wind', CCGT: 'gas', OCGT: 'gas', NUCLEAR: 'nuclear', BIOMASS: 'biomass', NPSHYD: 'hydro', PS: 'storage',
  BATTERY: 'storage', SOLAR: 'solar', COAL: 'other', OIL: 'other', OTHER: 'other', RECIPROCATING: 'gas', CHP: 'gas', TIDAL: 'hydro',
};

/** Closed for good, though their units still send empty plans. */
const CLOSED = /^(Hinkley Point B|Dungeness B|Hunterston|Baglan Bay|Barking|Fiddlers Ferry)/;

const NOISE = /\b(offshore|onshore|wind|farms?|windfarms?|solar|park|bess|battery|storage|energy|power|station|generation|generator|limited|ltd|plc|unit|bmu|wf|extension|phase|resubmission|the|project|\d+|[a-d])\b/g;
export const nameKey = (s) => s.toLowerCase().replace(/\(.*?\)/g, ' ').replace(/windfarm/g, 'wind farm')
  .replace(/[^a-z0-9]+/g, ' ').replace(NOISE, ' ').replace(/\s+/g, ' ').trim();

/** Returns a lookup: unit id -> { station, fuel } plus the unplaced ones by id. */
export function buildIndex(register = [], base = load('stations.json'), manual = load('manual.json'), sites = load('repd-sites.json'), fresh = []) {
  const stations = new Map();
  const byUnit = new Map();
  const byPrefix = new Map();
  const add = (s, how) => {
    const station = { id: s.id, name: how === 'hand' ? s.name : tidy(s.name), lon: s.lon, lat: s.lat, fuel: s.fuel, placed: how };
    for (const k of ['capacity', 'show', 'building', 'unmetered']) if (s[k]) station[k] = s[k];
    stations.set(s.id, station);
    for (const u of s.units) byUnit.set(u, station);
    // A place set by hand corrects the dictionary's.
    for (const p of new Set(s.units.map(prefix))) if (p.length >= 4 && (how === 'hand' || !byPrefix.has(p))) byPrefix.set(p, station);
    return station;
  };
  base.forEach((s) => add(s, 'dictionary'));
  manual.forEach((s) => add(s, 'hand'));

  // Exact match on the distinctive part of the name AND the same technology.
  const keyed = (list) => {
    const keys = new Map();
    for (const [name, fuel, lon, lat] of list) {
      const k = nameKey(name);
      if (k.length < 4) continue;
      const key = `${fuel}|${k}`;
      if (!keys.has(key)) keys.set(key, []);
      keys.get(key).push({ name, fuel, lon, lat });
    }
    return keys;
  };
  // The newest planning list wins; the bundled one fills in what it lacks.
  const siteKeys = new Map([...keyed(sites), ...keyed(fresh)]);
  const units = new Map();
  for (const u of register) {
    if (u.interconnector || u.type === 'I' || String(u.fuel).startsWith('INT')) continue;
    let station = byUnit.get(u.id) ?? byPrefix.get(prefix(u.id));
    const named = `${u.name ?? ''}`;
    const fuel = u.fuel && u.fuel !== 'OTHER' ? u.fuel
      : /\b(bess|battery|storage)\b/i.test(named) ? 'BATTERY' : /\bsolar\b/i.test(named) ? 'SOLAR' : (station?.placed === 'hand' ? station.fuel : null) ?? u.fuel ?? station?.fuel ?? null;
    if (!station && fuel && u.name) {
      const hits = siteKeys.get(`${fuel}|${nameKey(u.name)}`) ?? [];
      const spread = hits.some((h) => Math.abs(h.lat - hits[0]?.lat) > 0.2 || Math.abs(h.lon - hits[0]?.lon) > 0.3);
      // Two sites of the same name far apart is ambiguous: leave it unplaced.
      if (hits.length && !spread) station = add({ id: `repd-${prefix(u.id)}`, ...hits[0], units: [u.id] }, 'name match');
    }
    units.set(u.id, { station: station ?? null, fuel: fuel ?? station?.fuel ?? null, name: u.name, capacity: u.capacity, elexon: u.elexon });
  }
  // Works without the register too (first start, or Elexon down).
  for (const [id, station] of byUnit) if (!units.has(id)) units.set(id, { station, fuel: station.fuel, name: station.name, capacity: null });
  const find = (id) => {
    const hit = units.get(id);
    if (hit) return hit;
    const station = byPrefix.get(prefix(id));
    return station ? { station, fuel: station.fuel, name: station.name, capacity: null } : null;
  };
  // Generators of 30 MW and up that still have no place on the map: the list to work through.
  const gaps = register.filter((u) => ['T', 'E'].includes(u.type) && u.capacity >= 30 && !units.get(u.id)?.station && !u.interconnector)
    .map((u) => ({ id: u.id, name: u.name, fuel: u.fuel, mw: u.capacity })).sort((a, b) => b.mw - a.mw);
  return { find, gaps, always: [...stations.values()].filter((s) => s.show) };
}

/** Sum units into stations; report generation that could not be placed. */
export function stationOutput(derived, index) {
  const out = new Map();
  const unplaced = [];
  let turnedDownWind = 0;
  for (const [id, u] of derived) {
    const hit = index.find(id);
    if (!hit?.fuel) continue; // suppliers and demand units
    const group = GROUP[hit.fuel] ?? 'other';
    if (group === 'wind' && u.instructed) turnedDownWind += Math.max(0, u.plan - u.mw);
    if (!hit.station) {
      if (u.mw > 0.5) unplaced.push({ id, name: hit.name, fuel: group, mw: Math.round(u.mw) });
      continue;
    }
    const s = hit.station;
    // A site can hold two technologies (Keadby gas and wind), so key on both.
    const key = `${s.id}:${group}`;
    const row = out.get(key) ?? { id: key, name: s.name, lon: s.lon, lat: s.lat, fuel: group, placed: s.placed, mw: 0, plan: 0, capacity: 0, units: [] };
    row.mw += u.mw; row.plan += u.plan; row.capacity += hit.capacity ?? 0;
    row.units.push({ id, mw: Math.round(u.mw), plan: Math.round(u.plan), instructed: u.instructed });
    out.set(key, row);
  }
  // The big offshore farms stay on the map when they are still, or not yet reporting.
  for (const s of index.always ?? []) {
    const key = `${s.id}:${GROUP[s.fuel]}`, row = out.get(key);
    if (!row) out.set(key, { id: key, name: s.name, lon: s.lon, lat: s.lat, fuel: GROUP[s.fuel], placed: s.placed, mw: 0, plan: 0, capacity: s.capacity, units: [], ...(s.unmetered && { unmetered: true }), ...(s.building && { building: true }) });
    else row.capacity ||= s.capacity;
  }
  const stations = [...out.values()].filter((s) => s.mw || !CLOSED.test(s.name)).map((s) => ({ ...s, mw: Math.round(s.mw), plan: Math.round(s.plan), capacity: Math.round(s.capacity) }));
  stations.sort((a, b) => b.mw - a.mw);
  unplaced.sort((a, b) => b.mw - a.mw);
  return { stations, unplaced, turnedDownWind: Math.round(turnedDownWind) };
}
