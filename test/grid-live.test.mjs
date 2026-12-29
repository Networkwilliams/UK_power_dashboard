import test from 'node:test';
import assert from 'node:assert/strict';
import { settlement, fromLondon } from '../src/time.mjs';
import { History } from '../src/history.mjs';
import { deriveUnits } from '../src/output.mjs';
import { buildIndex, stationOutput, nameKey } from '../src/stations.mjs';
import { prepare, powerFlow } from '../src/flow.mjs';
import { toNetwork } from '../src/grid.mjs';
import * as sources from '../src/sources.mjs';
import { Store, FEEDS } from '../src/store.mjs';
import * as demo from '../src/demo.mjs';
import { metrics } from '../src/metrics.mjs';
import { createApp } from '../src/server.mjs';

const T = (s) => Date.parse(s);

test('settlement periods follow London time, including clock changes', () => {
  assert.deepEqual(settlement(T('2026-12-28T22:46:00Z')), { date: '2026-12-28', period: 46 });
  assert.deepEqual(settlement(T('2026-07-01T23:10:00Z')), { date: '2026-07-02', period: 1 });
  assert.deepEqual(settlement(T('2026-03-29T22:45:00Z')), { date: '2026-03-29', period: 46 }); // 23 hour day
  assert.deepEqual(settlement(T('2026-10-25T23:45:00Z')), { date: '2026-10-25', period: 50 }); // 25 hour day
});

// Real rows from Elexon for West Burton unit 2 on 28 December 2026.
const seg = (timeFrom, timeTo, levelFrom, levelTo, acceptanceNumber) => ({ nationalGridBmUnit: 'WBURB-2', timeFrom: `2026-12-28T${timeFrom}:00Z`, timeTo: `2026-12-28T${timeTo}:00Z`, levelFrom, levelTo, acceptanceNumber });
const PLAN = [seg('22:30', '23:00', 0, 0)];
const ACCEPT = [seg('22:42', '22:54', 158, 30, 176075), seg('22:38', '22:47', 430, 220, 176079), seg('22:29', '22:49', 430, 430, 176080)];

test('the newest instruction covering the moment replaces the plan', () => {
  const at = (t) => deriveUnits(PLAN, ACCEPT, T(`2026-12-28T${t}Z`)).get('WBURB-2');
  assert.deepEqual(at('22:43:00'), { plan: 0, mw: 430, instructed: true });
  assert.equal(at('22:51:00').mw, 158 - 128 * 9 / 12); // 176080 has ended, 176075 still runs
  assert.deepEqual(at('22:56:00'), { plan: 0, mw: 0, instructed: false });
});

test('units join stations by id, by prefix, then by an exact name', () => {
  const base = [{ id: '1', name: 'Seagreen Offshore Wind Farm', lon: -2, lat: 56.5, fuel: 'WIND', units: ['SGRWO-3'] }];
  const sites = [['Moor Lane Wind Farm', 'WIND', -1, 53, 20], ['Twin Hill Wind Farm', 'WIND', -1, 53, 20], ['Twin Hill Wind Farm', 'WIND', -4, 57, 20]];
  const reg = [
    { id: 'SGRWO-1', name: 'Seagreen 1', fuel: 'WIND', type: 'T', capacity: 300 },
    { id: 'MOORW-1', name: 'Moor Lane Windfarm', fuel: 'WIND', type: 'E', capacity: 20 },
    { id: 'TWINW-1', name: 'Twin Hill Wind Farm', fuel: 'WIND', type: 'E', capacity: 20 },
    { id: 'CABLE-1', name: 'x', fuel: 'INTFR', type: 'I' },
  ];
  const idx = buildIndex(reg, base, [], sites);
  assert.equal(idx.find('SGRWO-1').station.id, '1');
  assert.equal(idx.find('MOORW-1').station.placed, 'name match');
  assert.equal(idx.find('TWINW-1').station, null, 'ambiguous names stay unplaced');
  assert.equal(idx.find('CABLE-1'), null);
  assert.equal(nameKey('Triton Knoll Offshore Wind Farm'), nameKey('Triton Knoll'));
  const derived = new Map([['SGRWO-1', { plan: 300, mw: 100, instructed: true }], ['TWINW-1', { plan: 15, mw: 15, instructed: false }]]);
  const out = stationOutput(derived, idx);
  assert.equal(out.turnedDownWind, 200);
  assert.equal(out.unplaced[0].mw, 15);
});

test('two parallel routes share 1,000 MW as 600 and 400', () => {
  const grid = { nodes: [[0, 52], [1, 52]], edges: [{ a: 0, b: 1, kv: 400, km: 200, path: [] }, { a: 1, b: 0, kv: 400, km: 300, path: [] }] };
  const { lines } = powerFlow(prepare(grid), [{ lon: 0, lat: 52, mw: 600, fuel: 'wind' }, { lon: 0, lat: 52, mw: 400, fuel: 'gas' }], [{ lon: 1, lat: 52, pop: 1 }]);
  assert.deepEqual(lines, [[0, 600, [['wind', 0.6], ['gas', 0.4]]], [1, -400, [['wind', 0.6], ['gas', 0.4]]]]);
});

test('OpenStreetMap ways become a network split at tees and joined at substations', () => {
  const way = (nodes, pts, voltage = '400000', extra = {}) => ({ type: 'way', nodes, geometry: pts.map(([lon, lat]) => ({ lon, lat })), tags: { power: 'line', voltage, ...extra } });
  const net = toNetwork([
    way([1, 2, 3], [[-2, 52], [-1.5, 52], [-1, 52]]),
    way([2, 4], [[-1.5, 52], [-1.5, 52.4]], '275000;132000'),
    way([4, 5], [[-1.5, 52.4], [-1.5, 52.8]], '275000'), // continues the last one: merged
    way([6, 7], [[-1.001, 52.001], [-0.5, 52]]), // ends in the same substation as node 3, not the same point
    way([8, 9], [[-6, 54.6], [-6.5, 54.6]], '275000'), // Northern Ireland: dropped
    way([10, 11], [[-3, 53], [-3.5, 54]], '400000', { frequency: '0' }), // HVDC: dropped
    { type: 'way', tags: { power: 'substation', voltage: '400000' }, bounds: { minlon: -1.002, maxlon: -0.998, minlat: 51.999, maxlat: 52.002 } },
  ]);
  assert.equal(net.edges.length, 4);
  assert.equal(net.nodes.length, 5);
  assert.deepEqual(net.edges.map((e) => e.kv).sort(), [275, 400, 400, 400]);
});

test('each feed parser reads the shape its API returns', async () => {
  const now = T('2026-12-28T22:46:00Z');
  const reply = (obj) => async () => obj;
  const f = await sources.fuel(now, reply({ data: [{ startTime: '2026-12-28T22:40:00Z', fuelType: 'WIND', generation: 16798 }, { startTime: '2026-12-28T22:35:00Z', fuelType: 'WIND', generation: 16773 }] }));
  assert.equal(f.values.WIND, 16798);
  const s = await sources.solar(now, reply({ meta: ['gsp_id', 'datetime_gmt', 'generation_mw'], data: [[0, '2026-12-28T22:00:00Z', 0.0]] }));
  assert.deepEqual(s, { at: T('2026-12-28T22:00:00Z'), mw: 0 });
  const rec = (TIME_GMT, mw) => ({ DATE_GMT: '2026-12-28T00:00:00', TIME_GMT, EMBEDDED_WIND_FORECAST: mw, EMBEDDED_WIND_CAPACITY: 5908 });
  assert.equal((await sources.embeddedWind(now, reply({ result: { records: [rec('22:30', 3539), rec('23:00', 3500)] } }))).mw, 3500);
  const cut = await sources.cutsNationalGrid(now, reply({ result: { records: [{ 'Incident ID': 'INCD-1', 'Confirmed Off': 0, 'Predicted Off': 65, Planned: 'false', 'Location Latitude': 51.12756, 'Location Longitude': -2.973794, Region: 'South West' }] } }));
  assert.equal(cut.cuts[0].customers, 65);
  assert.equal((await sources.cutsUkpn(now, reply({ total_count: 1, results: [{ powercuttype: 'Restored', geopoint: { lat: 1, lon: 1 } }] }))).cuts.length, 0);
});

const quiet = { info() {}, warn() {} };
const filled = async (feeds = demo) => {
  const store = new Store({ feeds, log: quiet });
  await Promise.all(Object.keys(FEEDS).map((f) => store.poll(f)));
  return store;
};

test('a failing feed keeps its last reading and is reported', async () => {
  const feeds = { ...demo };
  const store = await filled(feeds);
  feeds.price = async () => { throw new Error('HTTP 503'); };
  await store.poll('price');
  assert.equal(store.snapshot().price.gbpPerMWh, 61.4);
  assert.equal(store.status().feeds.find((f) => f.name === 'price').error, 'HTTP 503');
  assert.equal(store.status(Date.now() + 6 * 3_600_000).feeds.find((f) => f.name === 'price').status, 'late');
});

test('the server answers, and does not serve files outside its folders', async (t) => {
  const store = await filled();
  const app = createApp(store).listen(0);
  t.after(() => app.close());
  const url = `http://127.0.0.1:${app.address().port}`;
  const snap = await (await fetch(`${url}/api/snapshot`)).json();
  assert.ok(snap.stations.list.length > 100);
  assert.equal(snap.national.demand, Object.values(snap.national.mix).reduce((a, b) => a + b, 0) + snap.national.netImports - snap.national.pumping);
  assert.match(await (await fetch(`${url}/metrics`)).text(), /gbgrid_generation_megawatts\{fuel="wind"\} \d+/);
  assert.equal((await fetch(`${url}/`)).status, 200);
  assert.equal((await fetch(`${url}/vendor/maplibre-gl.mjs`)).status, 200);
  assert.equal((await fetch(`${url}/data/..%2fpackage.json`)).status, 404);
  assert.equal((await fetch(`${url}/api/grid`)).status, 503);
  assert.ok(metrics(store.snapshot(), store.status()).endsWith('\n'));
});

test('London wall-clock times convert in winter and summer', () => {
  assert.equal(fromLondon('2026-12-28T22:30:00'), T('2026-12-28T22:30:00Z'));
  assert.equal(fromLondon('2026-07-01T00:30:00'), T('2026-06-30T23:30:00Z'));
});

test('warnings: a cancelled notice is not in force, and routine price notices are ignored', () => {
  // Shortened from Elexon's real notices of 8 December 2026.
  const issue = (publishTime, a, b, cancel = '') => ({ publishTime, warningType: 'ELECTRICITY MARGIN NOTICE', warningText: `${cancel} for the period from ${a} hrs to ${b} hrs on\r\\nTuesday 08/12/2026 System margin shortfall 1304 MW` });
  const rows = [issue('2026-12-08T14:18:00Z', '18:00', '21:00'), { publishTime: '2026-12-08T15:38:00Z', warningType: 'SO-SO TRADES', warningText: 'x' }];
  const now = T('2026-12-08T15:45:00Z');
  const live = sources.readWarnings(rows, now).active;
  assert.equal(live.length, 1);
  assert.deepEqual([live[0].from, live[0].to, live[0].shortfall], ['2026-12-08T18:00:00.000Z', '2026-12-08T21:00:00.000Z', 1304]);
  assert.equal(sources.readWarnings(rows, T('2026-12-08T21:01:00Z')).active.length, 0, 'over');
  assert.equal(sources.readWarnings([...rows, issue('2026-12-08T15:59:00Z', '18:00', '21:00', 'NOTIFICATION CANCELLATION')], now).active.length, 0);
});

test('new feed parsers read the shapes their APIs return', async () => {
  const now = T('2026-12-28T23:50:00Z');
  const by = (routes) => async (url) => { const k = Object.keys(routes).find((r) => url.includes(r)); if (!k) throw new Error(`unexpected ${url}`); return routes[k]; };
  const bids = await sources.bidsIn({ date: '2026-12-28', period: 44 }, by({
    volumes: { data: [['Original', 0], ['Original-Priced', 0], ['Re-priced', 0], ['Tagged', -138.0083]].map(([dataType, totalVolumeAccepted]) => ({ nationalGridBmUnit: 'SGRWO-1', dataType, totalVolumeAccepted })) },
    cashflows: { data: [{ nationalGridBmUnit: 'SGRWO-1', totalCashflow: 1772.27 }] },
  }));
  assert.deepEqual(bids.units.get('SGRWO-1'), { mwh: 138.0083, paid: 1772.27 });
  const mix = await sources.mixDay(now, by({ neso: { result: { records: [{ DATETIME: '2026-12-28T22:00:00', GAS: '4965.0', WIND: '16987.0', WIND_EMB: '3532.0', CARBON_INTENSITY: '68.0' }] } } }));
  assert.equal(mix.at, T('2026-12-28T22:00:00Z'));
  assert.deepEqual([mix.rows[0][1], mix.rows[0][4], mix.rows[0].at(-1)], [4965, 16987, 68]);
  const nd = await sources.demand(now, by({
    outturn: { data: [{ startTime: '2026-12-28T21:30:00Z', initialDemandOutturn: 26962 }] },
    NDF: { data: [{ publishTime: '2026-12-28T23:43:00Z', startTime: '2026-12-29T00:00:00Z', demand: 23478 }, { publishTime: '2026-12-28T23:13:00Z', startTime: '2026-12-29T00:00:00Z', demand: 1 }] },
  }));
  assert.deepEqual(nd.forecast, [[T('2026-12-29T00:00:00Z'), 23478]], 'only the newest forecast');
  const ie = await sources.ireland(now, by({ smartgrid: { Rows: [
    { EffectiveTime: '28-Dec-2026 23:15:00', FieldName: 'SYSTEM_DEMAND', Value: 4310 }, { EffectiveTime: '28-Dec-2026 23:30:00', FieldName: 'SYSTEM_DEMAND', Value: null }, { EffectiveTime: '28-Dec-2026 23:15:00', FieldName: 'CO2_INTENSITY', Value: 129 }] } }));
  assert.deepEqual([ie.at, ie.demand, ie.carbon, ie.solar], [T('2026-12-28T23:15:00Z'), 4310, 129, null]);
  const price = { unix_seconds: [now / 1000 - 900, now / 1000 + 900], price: [110, 999] };
  const eu = await sources.neighbours(now, by({ '/price?bzn=NL': price }), 0);
  assert.equal(eu.countries.find((c) => c.name === 'Netherlands').price, 110, 'the current price, not a later one');
  assert.equal(eu.countries.find((c) => c.name === 'France').price, null, 'one failure does not lose the rest');
  assert.equal((await sources.irishPrice(now, by({ 'static-reports': { items: [{ _id: 'abc' }] }, '/abc': { rows: [{ StartTime: '2026-12-28T22:30:00', ImbalanceSettlementPrice: 189.83 }] } }))).eurPerMWh, 189.83);
});

test('history asks for each old day once', async () => {
  const asked = [];
  const h = new History({ gap: 0, log: quiet, fetchers: { pricesOn: async (d) => { asked.push(d); return [[1, 2]]; } } });
  const now = T('2026-12-29T12:00:00Z');
  await h.update(now, 3);
  assert.deepEqual(asked, ['2026-12-29', '2026-12-28', '2026-12-27', '2026-12-26', '2026-12-25']);
  asked.length = 0;
  await h.update(now, 2);
  assert.deepEqual(asked, ['2026-12-29', '2026-12-28', '2026-12-24', '2026-12-23']);
});

test('the dashboard endpoint has every section', async () => {
  const store = await filled();
  await store.history.update(Date.now(), 400);
  const d = JSON.parse(JSON.stringify(store.dash()));
  for (const k of ['mix', 'carbon', 'frequency', 'demand', 'windForecast', 'market', 'surplus', 'margin', 'warnings', 'neighbours', 'ireland', 'costs', 'year', 'prices', 'windOff', 'bottlenecks']) assert.ok(d[k], k);
  assert.ok(Math.abs(d.year.shares.reduce((a, b) => a + b, 0) - 1) < 1e-9);
  assert.ok(d.year.days.length >= 365 && d.year.carbon[5][1].length === 48);
  assert.equal(d.prices.complete, true);
});
