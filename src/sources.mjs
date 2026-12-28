// One function per upstream feed. Each returns plain data plus `at`, the time
// (ms) of the newest reading, which is what /api/status judges freshness by.
import { getJson } from './http.mjs';
import { settlement, iso } from './time.mjs';

const ELEXON = 'https://data.elexon.co.uk/bmrs/api/v1';
const MIN = 60_000;
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(+v) ? null : +v);

/** Elexon FUELINST: transmission output by fuel and each interconnector, every 5 minutes. */
export async function fuel(now = Date.now(), get = getJson) {
  const { data } = await get(`${ELEXON}/datasets/FUELINST?publishDateTimeFrom=${iso(now - 40 * MIN)}&publishDateTimeTo=${iso(now)}&format=json`);
  if (!data?.length) throw new Error('FUELINST returned no rows');
  const latest = data.reduce((a, r) => (r.startTime > a ? r.startTime : a), '');
  const values = {};
  for (const r of data) if (r.startTime === latest) values[r.fuelType] = r.generation;
  return { at: Date.parse(latest), values };
}

/** Elexon FREQ: system frequency every 15 seconds; we keep the last 30 minutes. */
export async function frequency(now = Date.now(), get = getJson) {
  const { data } = await get(`${ELEXON}/system/frequency?from=${iso(now - 30 * MIN)}&to=${iso(now)}&format=json`);
  if (!data?.length) throw new Error('FREQ returned no rows');
  const series = data.map((r) => [Date.parse(r.measurementTime), r.frequency]).sort((a, b) => a[0] - b[0]);
  return { at: series.at(-1)[0], series };
}

/** Elexon PN + BOALF: each unit's declared plan, and NESO's instructions to change it. */
export async function units(now = Date.now(), get = getJson) {
  const q = (t) => { const s = settlement(t); return `settlementDate=${s.date}&settlementPeriod=${s.period}`; };
  const [pn, boNow, boPrev] = await Promise.all([
    get(`${ELEXON}/balancing/physical/all?dataset=PN&${q(now)}&format=json`),
    get(`${ELEXON}/balancing/acceptances/all?${q(now)}&format=json`),
    get(`${ELEXON}/balancing/acceptances/all?${q(now - 30 * MIN)}&format=json`),
  ]);
  if (!pn.data?.length) throw new Error('PN returned no rows');
  return { at: now, plans: pn.data, acceptances: [...boNow.data, ...boPrev.data] };
}

/** Elexon's register of balancing mechanism units. Large (about 2 MB), so fetched daily. */
export async function register(_now, get = getJson) {
  const list = await get(`${ELEXON}/reference/bmunits/all`, { timeout: 90_000 });
  if (!Array.isArray(list) || !list.length) throw new Error('BM unit register was empty');
  return {
    at: Date.now(),
    units: list.filter((u) => u.nationalGridBmUnit).map((u) => ({
      id: u.nationalGridBmUnit, name: u.bmUnitName, fuel: u.fuelType, type: u.bmUnitType,
      capacity: num(u.generationCapacity), interconnector: u.interconnectorId,
    })),
  };
}

/** Elexon system price for the latest settled half hour (published some time after it ends). */
export async function price(now = Date.now(), get = getJson) {
  for (let back = 1; back <= 6; back++) {
    const s = settlement(now - back * 30 * MIN);
    const { data } = await get(`${ELEXON}/balancing/settlement/system-prices/${s.date}/${s.period}?format=json`);
    if (data?.length) return { at: Date.parse(data[0].startTime), gbpPerMWh: data[0].systemSellPrice, niv: data[0].netImbalanceVolume };
  }
  throw new Error('No system price in the last three hours');
}

/** NESO/National Energy: carbon intensity by region, per half hour. */
export async function carbon(_now, get = getJson) {
  const { data } = await get('https://api.carbonintensity.org.uk/regional');
  const slot = data?.[0];
  if (!slot) throw new Error('Carbon Intensity API returned nothing');
  const regions = slot.regions.map((r) => ({
    id: r.regionid, name: r.shortname, intensity: r.intensity.forecast, index: r.intensity.index,
    mix: Object.fromEntries(r.generationmix.map((m) => [m.fuel, m.perc])),
  }));
  return { at: Date.parse(slot.from), regions };
}

/** Sheffield Solar PV_Live: estimated national solar output, which Elexon cannot see. */
export async function solar(_now, get = getJson) {
  const { data } = await get('https://api.solar.sheffield.ac.uk/pvlive/api/v4/gsp/0');
  const [, at, mw] = data[0];
  return { at: Date.parse(at), mw: Math.max(0, mw ?? 0) };
}

/** NESO: estimated output of small wind farms on local networks, per half hour. */
export async function embeddedWind(now = Date.now(), get = getJson) {
  const { result } = await get('https://api.neso.energy/api/3/action/datastore_search?resource_id=db6c038f-98af-4570-ab60-24d71ebd0ae5&limit=12&sort=_id');
  const slots = result.records
    .map((r) => ({ at: Date.parse(`${r.DATE_GMT.slice(0, 10)}T${r.TIME_GMT}Z`), mw: num(r.EMBEDDED_WIND_FORECAST), capacity: num(r.EMBEDDED_WIND_CAPACITY) }))
    .filter((r) => r.at && r.mw !== null);
  if (!slots.length) throw new Error('NESO embedded forecast was empty');
  return slots.reduce((a, b) => (Math.abs(b.at - now) < Math.abs(a.at - now) ? b : a));
}

/** Open-Meteo: wind at turbine height and cloud on a coarse grid (free tier is non-commercial). */
export async function weather(_now, get = getJson) {
  const pts = [];
  for (let lat = 50; lat <= 60; lat += 1.25) for (let lon = -7.5; lon <= 3; lon += 1.5) pts.push([lat, lon]);
  const list = await get('https://api.open-meteo.com/v1/forecast'
    + `?latitude=${pts.map((p) => p[0])}&longitude=${pts.map((p) => p[1])}`
    + '&current=wind_speed_100m,wind_direction_100m,cloud_cover&wind_speed_unit=ms&timezone=GMT');
  return {
    at: Date.parse(list[0].current.time + 'Z'),
    points: list.map((r, i) => ({ lat: pts[i][0], lon: pts[i][1], speed: r.current.wind_speed_100m, from: r.current.wind_direction_100m, cloud: r.current.cloud_cover })),
  };
}

/** Power cuts: National Grid (Midlands, South West, South Wales). */
export async function cutsNationalGrid(now = Date.now(), get = getJson) {
  const { result } = await get('https://connecteddata.nationalgrid.co.uk/api/3/action/datastore_search?resource_id=292f788f-4339-455b-8cc0-153e14509d4d&limit=1000');
  return {
    at: now,
    cuts: result.records
      .map((r) => ({
        id: r['Incident ID'], source: 'National Grid', lat: num(r['Location Latitude']), lon: num(r['Location Longitude']),
        customers: Math.max(num(r['Confirmed Off']) ?? 0, num(r['Predicted Off']) ?? 0),
        planned: String(r.Planned).toLowerCase() === 'true', since: r['Start Time'], area: r.Region,
      }))
      .filter((c) => c.lat && c.lon),
  };
}

/** Power cuts: UK Power Networks (London, South East, East). Restored incidents are dropped. */
export async function cutsUkpn(now = Date.now(), get = getJson) {
  const base = 'https://ukpowernetworks.opendatasoft.com/api/explore/v2.1/catalog/datasets/ukpn-live-faults/records?limit=100';
  const cuts = [];
  for (let offset = 0, total = 1; offset < total && offset < 1000; offset += 100) {
    const page = await get(`${base}&offset=${offset}`);
    total = page.total_count;
    for (const r of page.results) {
      if (r.powercuttype === 'Restored' || !r.geopoint) continue;
      cuts.push({
        id: r.incidentreference, source: 'UK Power Networks', lat: r.geopoint.lat, lon: r.geopoint.lon,
        customers: r.nocustomeraffected ?? 0, planned: r.powercuttype === 'Planned', since: r.receiveddate, area: r.operatingzone,
      });
    }
  }
  return { at: now, cuts };
}
