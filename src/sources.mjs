// One function per upstream feed. Each returns plain data plus `at`, the time
// (ms) of the newest reading, which is what /api/status judges freshness by.
import { getJson } from './http.mjs';
import { settlement, iso, fromLondon } from './time.mjs';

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
      id: u.nationalGridBmUnit, elexon: u.elexonBmUnit, name: u.bmUnitName, fuel: u.fuelType, type: u.bmUnitType,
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
  const { data } = await get('https://api.solar.sheffield.ac.uk/pvlive/api/v4/gsp/0?extra_fields=capacity_mwp');
  const [, at, mw, capacity] = data[0];
  return { at: Date.parse(at), mw: Math.max(0, mw ?? 0), capacity: capacity ?? null };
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
const GRID = [];
for (let lat = 50; lat <= 60; lat += 1.25) for (let lon = -10.5; lon <= 3; lon += 1.5) GRID.push([lat, lon]);
export async function weather(_now, get = getJson) {
  const pts = GRID;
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

/* ---------- forecasts, market and warnings ---------- */
const HOUR = 60 * MIN, DAY = 24 * HOUR;
const latestIssue = (rows) => {
  const newest = rows.reduce((a, r) => (r.publishTime > a ? r.publishTime : a), '');
  return { at: Date.parse(newest), rows: rows.filter((r) => r.publishTime === newest) };
};
const some = (rows, what) => { if (!rows?.length) throw new Error(`${what} returned no rows`); return rows; };

/** Every 15 second frequency reading of the last 24 hours, folded into 2 minute ranges. */
export async function frequencyDay(now = Date.now(), get = getJson) {
  const { data } = await get(`${ELEXON}/system/frequency?from=${iso(now - DAY)}&to=${iso(now)}&format=json`);
  const bins = new Map();
  let steady = 0, at = 0;
  for (const r of some(data, 'FREQ')) {
    const t = Date.parse(r.measurementTime), k = Math.floor(t / (2 * MIN)) * 2 * MIN, f = r.frequency;
    if (Math.abs(f - 50) <= 0.05) steady++;
    const b = bins.get(k);
    if (!b) bins.set(k, [k, f, f, f, t]);
    else { b[1] = Math.min(b[1], f); b[2] = Math.max(b[2], f); if (t >= b[4]) { b[3] = f; b[4] = t; } }
    at = Math.max(at, t);
  }
  return { at, steady: steady / data.length, bins: [...bins.values()].sort((a, b) => a[0] - b[0]).map((b) => b.slice(0, 4)) };
}

/** Elexon demand: what was used (INDO), and NESO's forecast (NDF). Transmission level only. */
export async function demand(now = Date.now(), get = getJson) {
  const [out, ahead] = await Promise.all([
    get(`${ELEXON}/demand/outturn?settlementDateFrom=${settlement(now - DAY).date}&settlementDateTo=${settlement(now).date}&format=json`),
    get(`${ELEXON}/datasets/NDF?publishDateTimeFrom=${iso(now - 3 * HOUR)}&publishDateTimeTo=${iso(now)}&format=json`),
  ]);
  const actual = some(out.data, 'Demand outturn').filter((r) => r.initialDemandOutturn)
    .map((r) => [Date.parse(r.startTime), r.initialDemandOutturn]).sort((a, b) => a[0] - b[0]).filter((r) => r[0] > now - DAY);
  const f = latestIssue(some(ahead.data, 'NDF'));
  return { at: actual.at(-1)?.[0] ?? f.at, actual, forecast: f.rows.map((r) => [Date.parse(r.startTime), r.demand]).sort((a, b) => a[0] - b[0]) };
}

/** Elexon WINDFOR: NESO's hourly forecast for large wind farms, issued several times a day. */
export async function windForecast(now = Date.now(), get = getJson) {
  const { data } = await get(`${ELEXON}/datasets/WINDFOR?publishDateTimeFrom=${iso(now - 12 * HOUR)}&publishDateTimeTo=${iso(now)}&format=json`);
  const f = latestIssue(some(data, 'WINDFOR'));
  return { at: f.at, series: f.rows.map((r) => [Date.parse(r.startTime), r.generation]).sort((a, b) => a[0] - b[0]) };
}

/** Elexon OCNMFD: spare generation expected at each day's peak, 2 to 14 days ahead. */
export async function surplus(_now, get = getJson) {
  const { data } = await get(`${ELEXON}/forecast/surplus/daily?format=json`);
  some(data, 'Surplus forecast');
  return { at: Math.max(...data.map((r) => Date.parse(r.publishTime))), days: data.map((r) => [r.forecastDate, r.surplus]).sort((a, b) => a[0].localeCompare(b[0])) };
}

/** Elexon LOLPDRM: margin and risk of shortfall for the coming half hours. */
export async function margin(now = Date.now(), get = getJson) {
  const { data } = await get(`${ELEXON}/forecast/system/loss-of-load?from=${settlement(now).date}&to=${settlement(now + DAY).date}&format=json`);
  const best = new Map(); // several forecasts per half hour: keep the newest
  for (const r of some(data, 'LOLPDRM')) if (!best.has(r.startTime) || r.publishTime > best.get(r.startTime).publishTime) best.set(r.startTime, r);
  const rows = [...best.values()].sort((a, b) => a.startTime.localeCompare(b.startTime));
  return {
    at: Math.max(...rows.map((r) => Date.parse(r.publishTime))),
    series: rows.filter((r) => Date.parse(r.startTime) > now - 30 * MIN).map((r) => [Date.parse(r.startTime), Math.round(r.deratedMargin), r.lossOfLoadProbability]),
  };
}

/** Elexon MID: what short-term power traded for. */
export async function marketPrice(now = Date.now(), get = getJson) {
  const { data } = await get(`${ELEXON}/balancing/pricing/market-index?from=${iso(now - DAY)}&to=${iso(now)}&dataProviders=APXMIDP&format=json`);
  const series = some(data, 'MID').filter((r) => r.dataProvider === 'APXMIDP' && r.volume > 0).map((r) => [Date.parse(r.startTime), r.price]).sort((a, b) => a[0] - b[0]);
  some(series, 'MID');
  return { at: series.at(-1)[0], series };
}

/** Which of NESO's warnings are still in force. Routine price notices are skipped. */
export function readWarnings(rows, now) {
  const notices = new Map();
  for (const r of [...rows].sort((a, b) => a.publishTime.localeCompare(b.publishTime))) {
    if (/SO-SO TRADES/i.test(r.warningType)) continue;
    const text = r.warningText.replace(/\\n/g, ' '); // Elexon sends some line breaks as a literal \n
    const m = text.match(/from\s+(\d\d):?(\d\d)\s*hrs?\s+to\s+(\d\d):?(\d\d)\s*hrs?\s+on\s+\w+\s+(\d\d)\/(\d\d)\/(\d{4})/i);
    const day = m && `${m[7]}-${m[6]}-${m[5]}`;
    const from = m ? fromLondon(`${day}T${m[1]}:${m[2]}:00`) : Date.parse(r.publishTime);
    let to = m ? fromLondon(`${day}T${m[3] === '24' ? '23:59' : `${m[3]}:${m[4]}`}:00`) : from + DAY;
    if (to <= from) to += DAY; // runs past midnight
    const short = r.warningText.match(/shortfall\s+(\d+)\s*MW/i);
    notices.set(`${r.warningType}|${from}`, {
      type: r.warningType, issued: r.publishTime, from: new Date(from).toISOString(), to: new Date(to).toISOString(),
      cancelled: /cancel/i.test(r.warningText), shortfall: short ? +short[1] : null,
    });
  }
  const all = [...notices.values()].reverse();
  return { active: all.filter((n) => !n.cancelled && Date.parse(n.to) > now), recent: all.slice(0, 5) };
}
export async function warnings(now = Date.now(), get = getJson) {
  const { data } = await get(`${ELEXON}/datasets/SYSWARN?publishDateTimeFrom=${iso(now - 6 * DAY)}&publishDateTimeTo=${iso(now)}&format=json`);
  return { at: now, ...readWarnings(data ?? [], now) };
}

/** Carbon Intensity API: the last day, and the forecast for the next two. */
export async function carbonForecast(now = Date.now(), get = getJson) {
  const { data } = await get(`https://api.carbonintensity.org.uk/intensity/${iso(now - DAY)}/${iso(now + 2 * DAY)}`);
  return { at: now, series: some(data, 'Carbon forecast').map((r) => [Date.parse(r.from), r.intensity.actual ?? r.intensity.forecast, r.intensity.actual === null ? 1 : 0]) };
}

/* ---------- history ---------- */
const sql = (q) => `https://api.neso.energy/api/3/action/datastore_search_sql?sql=${encodeURIComponent(q)}`;
export const MIX_COLUMNS = ['GAS', 'COAL', 'NUCLEAR', 'WIND', 'WIND_EMB', 'HYDRO', 'IMPORTS', 'BIOMASS', 'OTHER', 'SOLAR', 'STORAGE', 'CARBON_INTENSITY'];
const mixQuery = (since) => sql(`SELECT "DATETIME",${MIX_COLUMNS.map((c) => `"${c}"`)} FROM "f93d1835-75bc-43e5-84ad-12472b180a98" WHERE "DATETIME" >= '${new Date(since).toISOString().slice(0, 19)}' ORDER BY "DATETIME" LIMIT 20000`);
const mixRows = ({ result }) => some(result.records, 'Generation mix').map((r) => [Date.parse(`${r.DATETIME}Z`), ...MIX_COLUMNS.map((c) => Math.round(num(r[c]) ?? 0))]);

/** NESO: the whole generation mix and carbon intensity, each half hour, for a year. */
export async function mixYear(now = Date.now(), get = getJson) {
  const rows = mixRows(await get(mixQuery(Math.floor((now - 365 * DAY) / DAY) * DAY), { timeout: 120_000 }));
  return { at: rows.at(-1)[0], rows };
}
/** The same for the last day, asked often. */
/** The highest and lowest readings in NESO's whole series, which starts in 2009. */
export async function allTime(now = Date.now(), get = getJson) {
  const wind = '"WIND"+"WIND_EMB"', records = {};
  for (const [name, what, order, scale] of [['Most wind', wind, 'DESC', 1000], ['Most solar', '"SOLAR"', 'DESC', 1000], ['Least gas', '"GAS"', 'ASC', 1000], ['Cleanest half hour', '"CARBON_INTENSITY"', 'ASC', 1]]) {
    const { result } = await get(sql(`SELECT "DATETIME",${what} AS v FROM "f93d1835-75bc-43e5-84ad-12472b180a98" WHERE ${what} > 0 ORDER BY ${what} ${order} LIMIT 1`), { timeout: 60_000 });
    const [r] = some(result.records, 'Records');
    records[name] = { value: num(r.v) / scale, at: Date.parse(`${r.DATETIME}Z`) };
  }
  return { at: now, records };
}
export async function mixDay(now = Date.now(), get = getJson) {
  const rows = mixRows(await get(mixQuery(now - 27 * HOUR)));
  return { at: rows.at(-1)[0], rows };
}

// NESO starts a new file each April; the newest is first.
const CONSTRAINT_YEARS = ['4136a8e2-07c5-4784-8096-28999447a16e', '6afe1c2b-6d70-4e76-8e74-0952b0a2beab'];
/** NESO: what it cost each day to work around full power lines. */
export async function constraintCosts(now = Date.now(), get = getJson) {
  const since = new Date(now - 365 * DAY).toISOString().slice(0, 10);
  const parts = await Promise.all(CONSTRAINT_YEARS.map((id) => get(sql(`SELECT "Date","Thermal constraints cost","Thermal constraints volume" FROM "${id}" WHERE "Date" >= '${since}' ORDER BY "Date"`))));
  const days = parts.flatMap((p) => p.result.records).map((r) => [String(r.Date).slice(0, 10), Math.round(num(r['Thermal constraints cost']) ?? 0), Math.round(num(r['Thermal constraints volume']) ?? 0)])
    .sort((a, b) => a[0].localeCompare(b[0]));
  some(days, 'Constraint costs');
  return { at: Date.parse(days.at(-1)[0]) + DAY, days };
}

/** NESO: day-ahead flow and limit across the grid's known bottlenecks. */
export async function bottlenecks(now = Date.now(), get = getJson) {
  const since = new Date(now - 7 * DAY).toISOString().slice(0, 10);
  const { result } = await get(sql(`SELECT "Constraint Group" AS name,"Date_ Time GMT_BST" AS t,"Limit_MW" AS cap,"Flow_MW" AS flow FROM "38a18ec1-9e40-465d-93fb-301e80fd1352" WHERE "Date_ Time GMT_BST" >= '${since}' LIMIT 20000`));
  const rows = some(result.records, 'Constraint limits').map((r) => ({ name: r.name, t: fromLondon(r.t), limit: num(r.cap), flow: num(r.flow) }));
  return { at: rows.reduce((m, r) => Math.max(m, r.t), 0), rows };
}

/** One settlement day's system prices as [ms, £/MWh]. */
export async function pricesOn(date, get = getJson) {
  const { data } = await get(`${ELEXON}/balancing/settlement/system-prices/${date}?format=json`);
  return (data ?? []).map((r) => [Date.parse(r.startTime), r.systemSellPrice]).sort((a, b) => a[0] - b[0]);
}

/** Bids accepted in one settled half hour: units turned down, MWh, and what they were paid. */
export async function bidsIn({ date, period }, get = getJson) {
  const [v, c] = await Promise.all(['volumes', 'cashflows'].map((k) => get(`${ELEXON}/balancing/settlement/indicative/${k}/all/bid/${date}/${period}?format=json`, { timeout: 60_000 })));
  const units = new Map();
  const at = (id) => units.get(id) ?? units.set(id, { mwh: 0, paid: 0 }).get(id);
  // "Original" and "Tagged" are separate shares of the same total; the priced rows repeat them.
  for (const r of v.data ?? []) if (r.dataType === 'Original' || r.dataType === 'Tagged') at(r.nationalGridBmUnit).mwh += Math.max(0, -(r.totalVolumeAccepted ?? 0));
  for (const r of c.data ?? []) at(r.nationalGridBmUnit).paid += r.totalCashflow ?? 0;
  return { published: Boolean(v.data?.length), units };
}

/* ---------- neighbours ---------- */
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
export const ZONES = [['FR', 'fr', 'France'], ['BE', 'be', 'Belgium'], ['NL', 'nl', 'Netherlands'], ['DK1', 'dk', 'Denmark'], ['NO2', 'no', 'Norway']];
const SMALL = /load|share|total|cross border|residual|consumption/i;

/** Energy-Charts: price and mix across the Channel and North Sea. Limited to 2 requests a minute. */
export async function neighbours(now = Date.now(), get = getJson, wait = 31_000) {
  const day = settlement(now).date, countries = [];
  for (const [zone, code, name] of ZONES) {
    if (countries.length) await pause(wait);
    const [price, power] = await Promise.allSettled([
      get(`https://api.energy-charts.info/price?bzn=${zone}&start=${day}&end=${day}`, { retries: 0 }),
      get(`https://api.energy-charts.info/public_power?country=${code}&start=${day}&end=${day}`, { retries: 0 }),
    ]);
    const row = { name, price: null, renewables: null, top: null };
    if (price.status === 'fulfilled') {
      const { unix_seconds: s, price: p } = price.value;
      const i = s.findLastIndex((x, k) => x * 1000 <= now && p[k] !== null);
      if (i >= 0) { row.price = p[i]; row.at = s[i] * 1000; }
    }
    if (power.status === 'fulfilled') {
      const last = Object.fromEntries((power.value.production_types ?? []).map((t) => [t.name, t.data.findLast((x) => x !== null) ?? null]));
      row.renewables = last['Renewable share of generation'] ?? null;
      row.top = Object.entries(last).filter(([k, x]) => x > 0 && !SMALL.test(k)).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    }
    countries.push(row);
  }
  const good = countries.filter((c) => c.price !== null);
  if (!good.length) throw new Error('Energy-Charts sent no prices');
  return { at: Math.max(...good.map((c) => c.at)), countries };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** EirGrid: demand, wind, solar and carbon for the island of Ireland, every 15 minutes. */
export async function ireland(now = Date.now(), get = getJson) {
  const day = (t) => { const [y, m, d] = settlement(t).date.split('-'); return `${d}-${MONTHS[m - 1]}-${y}`; };
  const read = async (t) => {
    const { Rows } = await get(`https://www.smartgriddashboard.com/api/chart/?region=ALL&chartType=default&dateRange=day&dateFrom=${day(t)}&dateTo=${day(t)}&areas=demandactual,windactual,solaractual,co2intensity`);
    const out = {};
    for (const r of Rows ?? []) {
      if (r.Value === null) continue;
      const [d, m, rest] = r.EffectiveTime.split('-');
      const at = fromLondon(`${rest.slice(0, 4)}-${String(MONTHS.indexOf(m) + 1).padStart(2, '0')}-${d}T${rest.slice(5)}`);
      if (!(out[r.FieldName]?.at > at)) out[r.FieldName] = { at, value: r.Value };
    }
    return out;
  };
  let r = await read(now);
  if (!r.SYSTEM_DEMAND) r = await read(now - 3 * HOUR); // just after midnight
  if (!r.SYSTEM_DEMAND) throw new Error('EirGrid sent no demand');
  return { at: r.SYSTEM_DEMAND.at, demand: r.SYSTEM_DEMAND.value, wind: r.WIND_ACTUAL?.value ?? null, solar: r.SOLAR_ACTUAL?.value ?? null, carbon: r.CO2_INTENSITY?.value ?? null };
}

/** SEMO: the balancing price in the all-island market, in euros. */
export async function irishPrice(_now, get = getJson) {
  const base = 'https://reports.sem-o.com/api/v1/documents';
  const { items } = await get(`${base}/static-reports?DPuG_ID=BM-026&page_size=1&sort_by=PublishTime&order_by=DESC`);
  const { rows } = await get(`${base}/${some(items, 'SEMO')[0]._id}`);
  const r = some(rows, 'SEMO price').at(-1);
  return { at: fromLondon(r.StartTime), eurPerMWh: r.ImbalanceSettlementPrice };
}

/* ---------- more power cuts ---------- */
/** Power cuts: Northern Powergrid (North East, Yorkshire, northern Lincolnshire). */
export async function cutsNorthern(now = Date.now(), get = getJson) {
  const cuts = [];
  for (let offset = 0, total = 1; offset < total && offset < 1000; offset += 100) {
    const page = await get(`https://northernpowergrid.opendatasoft.com/api/explore/v2.1/catalog/datasets/live-power-cuts-data/records?limit=100&offset=${offset}`);
    total = page.total_count;
    for (const r of page.results) {
      if (!r.lat || !r.lng) continue;
      cuts.push({ id: r.reference, source: 'Northern Powergrid', lat: r.lat, lon: r.lng, customers: Math.max(r.totalconfirmedpowercut ?? 0, r.totalpredictedpowercut ?? 0), planned: /planned work/i.test(r.natureofoutage ?? ''), since: r.loggedtime, area: r.area });
    }
  }
  return { at: now, cuts };
}
/** Power cuts: SSEN (north of Scotland, central southern England). */
export async function cutsSsen(now = Date.now(), get = getJson) {
  const reply = await get('https://api.sse.com/powerdistribution/network/v3/api/faults');
  const list = Array.isArray(reply) ? reply : reply.faults ?? reply.Faults;
  if (!Array.isArray(list)) throw new Error('SSEN changed its reply format');
  return {
    at: now,
    cuts: list.filter((r) => !r.resolved).map((r) => ({
      id: r.reference ?? r.UUID, source: 'SSEN', lat: num(r.location?.latitude ?? r.latitude), lon: num(r.location?.longitude ?? r.longitude),
      customers: num(r.affectedCustomerCount) ?? r.affectedAreas?.length ?? 0, planned: /psi|planned/i.test(r.type ?? ''), since: r.loggedAtUtc ?? r.loggedAt ?? '', area: r.name ?? r.networkRegion ?? 'SSEN area',
    })).filter((c) => c.lat && c.lon),
  };
}

/* ---------- Irish power stations ---------- */
/** SEMO BM-163: each unit's running schedule, issued every 15 minutes for the next few hours. */
export function readSchedule(xml) {
  const units = new Map();
  for (const [row] of xml.matchAll(/<PUB_RTCOperationalSchedule\s[^>]*>/g)) {
    // eslint-disable-next-line security/detect-non-literal-regexp -- k is always a name written below
    const a = (k) => row.match(new RegExp(`\\b${k}="([^"]*)"`))?.[1];
    const id = a('ResourceName'), mw = num(a('ScheduledQuantity')), start = a('StartTime');
    if (!id?.startsWith('GU_') || mw === null || !start) continue;
    const at = fromLondon(start.length > 10 ? start.slice(0, 19) : `${a('DeliveryDate')}T${start}`);
    if (!units.has(id)) units.set(id, []);
    units.get(id).push([at, Math.round(mw * 10) / 10]);
  }
  for (const list of units.values()) list.sort((x, y) => x[0] - y[0]);
  return units;
}
export async function irishUnits(now = Date.now(), get = getJson) {
  const { items } = await get('https://reports.sem-o.com/api/v1/documents/static-reports?DPuG_ID=BM-163&page_size=6&sort_by=PublishTime&order_by=DESC');
  const starts = (name) => { const m = name.match(/_(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)\.xml$/); return m ? fromLondon(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00`) : 0; };
  // Issued half an hour early: use the newest one that has already begun.
  const list = some(items, 'SEMO schedule').map((i) => ({ name: i.ResourceName, t: starts(i.ResourceName) })).filter((i) => i.t);
  const pick = list.filter((i) => i.t <= now).sort((a, b) => b.t - a.t)[0] ?? list.at(-1);
  if (!pick || !/^[\w.-]+$/.test(pick.name)) throw new Error('SEMO sent no usable schedule');
  const units = readSchedule(await get(`https://reports.sem-o.com/documents/${pick.name}`, { as: 'text', timeout: 60_000 }));
  if (!units.size) throw new Error('SEMO schedule was empty');
  return { at: pick.t, units: Object.fromEntries(units) };
}

/* ---------- one past day, for replay ---------- */
const spQuery = (s) => `settlementDate=${s.date}&settlementPeriod=${s.period}&format=json`;
export const plansIn = async (s, get = getJson) => (await get(`${ELEXON}/balancing/physical/all?dataset=PN&${spQuery(s)}`, { timeout: 60_000 })).data ?? [];
export const acceptancesIn = async (s, get = getJson) => (await get(`${ELEXON}/balancing/acceptances/all?${spQuery(s)}`, { timeout: 60_000 })).data ?? [];

/** Half-hourly output by fuel and flow on each cable, keyed by start time. */
export async function fuelDay(date, get = getJson) {
  const { data } = await get(`${ELEXON}/datasets/FUELHH?settlementDateFrom=${date}&settlementDateTo=${date}&format=json`);
  const out = new Map();
  for (const r of some(data, 'FUELHH')) { const t = Date.parse(r.startTime); if (!out.has(t)) out.set(t, {}); out.get(t)[r.fuelType] = r.generation; }
  return out;
}
/** NESO's mix between two times, as rows in MIX_COLUMNS order. */
export async function mixBetween(from, to, get = getJson) {
  return mixRows(await get(mixQuery(from).replace(encodeURIComponent('ORDER BY'), encodeURIComponent(`AND "DATETIME" < '${new Date(to).toISOString().slice(0, 19)}' ORDER BY`))));
}
/** Carbon intensity in each region through a day, keyed by start time. */
export async function regionsBetween(from, to, get = getJson) {
  const { data } = await get(`https://api.carbonintensity.org.uk/regional/intensity/${iso(from + MIN)}/${iso(to)}`);
  return new Map(some(data, 'Regional carbon').map((s) => [Date.parse(s.from), Object.fromEntries(s.regions.map((r) => [r.regionid, r.intensity.forecast]))]));
}
/** Hourly wind through a past day. Recent days and older ones live in different archives. */
export async function windBetween(from, to, now = Date.now(), get = getJson) {
  const day = (t) => new Date(t).toISOString().slice(0, 10);
  const base = now - from < 80 * DAY ? 'https://api.open-meteo.com/v1/forecast' : 'https://archive-api.open-meteo.com/v1/archive';
  const list = await get(`${base}?latitude=${GRID.map((p) => p[0])}&longitude=${GRID.map((p) => p[1])}&start_date=${day(from)}&end_date=${day(to - 1)}&hourly=wind_speed_100m,wind_direction_100m&wind_speed_unit=ms&timezone=GMT`, { timeout: 60_000 });
  return {
    points: GRID,
    times: list[0].hourly.time.map((t) => Date.parse(`${t}Z`)),
    speed: list.map((r) => r.hourly.wind_speed_100m), from: list.map((r) => r.hourly.wind_direction_100m),
  };
}

/* ---------- one unit's past week, for station pages ---------- */
export async function unitBetween(elexonId, from, to, get = getJson) {
  const q = `bmUnit=${encodeURIComponent(elexonId)}&from=${iso(from)}&to=${iso(to)}&format=json`;
  const [p, b] = await Promise.all([get(`${ELEXON}/balancing/physical?${q}&dataset=PN`), get(`${ELEXON}/balancing/acceptances?${q}`)]);
  return { plans: p.data ?? [], acceptances: b.data ?? [] };
}

/* ---------- your area ---------- */
/** Only the first half of a postcode is ever sent, which covers thousands of homes. */
export async function area(outcode, get = getJson) {
  const [place, carbon] = await Promise.all([get(`https://api.postcodes.io/outcodes/${outcode}`), get(`https://api.carbonintensity.org.uk/regional/postcode/${outcode}`)]);
  const p = place.result, r = carbon.data?.[0];
  if (!p?.latitude || !r) throw new Error('No such postcode area in Great Britain');
  return { outcode, name: (p.admin_district?.[0] ?? outcode).replace(/, (City|County) of$/, ''), lat: p.latitude, lon: p.longitude, region: r.regionid, regionName: r.shortname };
}

/* ---------- storms ---------- */
export const PLACES = [['Lerwick', 60.15, -1.14], ['Stornoway', 58.21, -6.39], ['Inverness', 57.48, -4.22], ['Aberdeen', 57.15, -2.09], ['Oban', 56.42, -5.47], ['Glasgow', 55.86, -4.25], ['Edinburgh', 55.95, -3.19], ['Newcastle', 54.97, -1.61], ['Carlisle', 54.89, -2.93], ['Leeds', 53.8, -1.55], ['Liverpool', 53.41, -2.98], ['Hull', 53.74, -0.33], ['Holyhead', 53.31, -4.63], ['Nottingham', 52.95, -1.15], ['Birmingham', 52.48, -1.9], ['Norwich', 52.63, 1.3], ['Aberystwyth', 52.42, -4.08], ['Cardiff', 51.48, -3.18], ['Bristol', 51.45, -2.59], ['London', 51.51, -0.13], ['Southampton', 50.9, -1.4], ['Plymouth', 50.37, -4.14], ['Penzance', 50.12, -5.54], ['Dover', 51.13, 1.31]];
/** Open-Meteo: hourly gusts, in mph, for towns around Britain over the next three days. */
export async function gusts(now = Date.now(), get = getJson) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${PLACES.map((p) => p[1])}&longitude=${PLACES.map((p) => p[2])}&hourly=wind_gusts_10m&wind_speed_unit=mph&forecast_days=3&timeformat=unixtime&timezone=GMT`;
  const list = some([].concat(await get(url)), 'Gust forecast');
  return { at: now, times: list[0].hourly.time.map((t) => t * 1000), places: list.map((p, i) => ({ name: PLACES[i][0], lat: PLACES[i][1], lon: PLACES[i][2], gusts: p.hourly.wind_gusts_10m })) };
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Met Office times such as "1000 Wed 03 Sep" carry no year, so take the nearest one. */
export function metTime(text, now) {
  const m = text?.match(/(\d\d)(\d\d)\s+\w+\s+(\d\d?)\s+(\w{3})/), month = m ? SHORT_MONTHS.indexOf(m[4]) + 1 : 0;
  if (!month) return null;
  const year = new Date(now).getUTCFullYear(), pad = (x) => String(x).padStart(2, '0');
  return [year - 1, year, year + 1].map((y) => fromLondon(`${y}-${pad(month)}-${pad(m[3])}T${m[1]}:${m[2]}:00`)).sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0];
}
/** The Met Office's warnings in force. One warning can appear once for each region it touches. */
export function readWeatherWarnings(xml, now) {
  if (!/<rss|<channel/i.test(xml)) throw new Error('Weather warnings: not an RSS feed');
  const plain = (s = '') => s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  const found = new Map();
  for (const [, item] of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    // eslint-disable-next-line security/detect-non-literal-regexp -- n is always a name written below
    const tag = (n) => plain(item.match(new RegExp(`<${n}\\b[^>]*>([\\s\\S]*?)</${n}>`, 'i'))?.[1]);
    const title = tag('title').match(/^(yellow|amber|red) warning of (.+?) affecting (.+)$/i);
    if (!title) continue;
    const link = tag('link') || tag('guid'), body = tag('description');
    const times = body.match(/valid from (.+?) to (\d{4}\s+\w+\s+\d+\s+\w+)/i);
    const id = link.match(/[?&]id=([\w-]+)/)?.[1] ?? `${title[1]}-${title[2]}-${times?.[1] ?? ''}`;
    const to = metTime(times?.[2], now);
    if (to && to < now) continue;
    const w = found.get(id) ?? { id, colour: title[1][0].toUpperCase() + title[1].slice(1).toLowerCase(), type: title[2].toLowerCase(), areas: [], valid: times ? `${times[1]} to ${times[2]}` : null, from: metTime(times?.[1], now), to, link: /^https:\/\/(www\.|weather\.)?metoffice\.gov\.uk\//.test(link) ? link.replace(/ /g, '%20') : null };
    if (!w.areas.includes(title[3])) w.areas.push(title[3]);
    found.set(id, w);
  }
  return [...found.values()];
}
export async function weatherWarnings(now = Date.now(), get = getJson) {
  return { at: now, active: readWeatherWarnings(await get('https://www.metoffice.gov.uk/public/data/PWSCache/WarningsRSS/Region/UK', { as: 'text' }), now) };
}
