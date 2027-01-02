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

import { readFileSync } from 'node:fs';
import { cityUse, ordinal, roughly } from '../public/usage.js';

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

test('every big North Sea wind farm is on the map, working or not', () => {
  const reg = [['DBBWO-1', 'Dogger Bank B Offshore WF 1'], ['DBBWO-4', 'Dogger Bank B Offshore WF 4'], ['EACWO-1', 'T_EACWO-1'], ['INCWO-1', 'T_INCWO-1'], ['HOWAO-2', 'HORNSEA_1B'], ['HOWBO-2', 'HORNSEA_WF_2B'], ['SOFWO-22', 'Sofia'], ['BENBW-1', 'Benbrack WF']]
    .map(([id, name]) => ({ id, name, fuel: 'WIND', type: 'T', capacity: 300 }));
  const idx = buildIndex(reg), at = (id) => idx.find(id).station.name;
  assert.deepEqual(['DBBWO-4', 'EACWO-1', 'INCWO-1', 'HOWAO-2', 'HOWBO-2', 'SOFWO-22', 'BENBW-1'].map(at), ['Dogger Bank B', 'East Anglia Three', 'Inch Cape', 'Hornsea 1', 'Hornsea 2', 'Sofia', 'Benbrack']);
  const { stations, unplaced } = stationOutput(new Map([['DBBWO-1', { plan: 126, mw: 126 }], ['DBBWO-4', { plan: 34, mw: 34 }]]), idx);
  const get = (n) => stations.find((s) => s.name === n);
  assert.equal(get('Dogger Bank B').mw, 160);
  assert.deepEqual([get('Sofia').mw, get('Sofia').capacity], [0, 1400]);
  assert.equal(get('Scroby Sands').unmetered, true);
  assert.deepEqual(stations.map((s) => s.name).filter((n) => n.startsWith('Hornsea')).sort(), ['Hornsea 1', 'Hornsea 2', 'Hornsea 3']);
  assert.equal(unplaced.length, 0);
});

test('a newer planning list places units the bundled one does not know', () => {
  const reg = [{ id: 'SHILB-1', name: 'Shilton Lane BESS', fuel: 'OTHER', type: 'E', capacity: 49 }];
  assert.equal(buildIndex(reg).find('SHILB-1').station, null);
  assert.equal(buildIndex(reg, undefined, undefined, undefined, [['Shilton Lane Battery Storage', 'BATTERY', -4.1, 55.88]]).find('SHILB-1').station.lon, -4.1);
});

test('big batteries and peaking plants are placed, closed stations are not, and gaps are listed', () => {
  const u = (id, name, fuel, capacity = 100) => ({ id, name, fuel, type: 'T', capacity });
  const idx = buildIndex([u('COALB-3', 'COALBURN1 BMU-3', 'OTHER'), u('HAMHB-2', 'T_HAMHB-2', 'OTHER'), u('THUPG-1', 'T_THUPG-1', 'OTHER'), u('BURGH-1', 'Burghfield Power Station', null), u('NEWBY-1', 'Newby', 'OTHER'), u('TINY-1', 'Tiny', null, 5)]);
  assert.deepEqual(['COALB-3', 'HAMHB-2', 'THUPG-1', 'BURGH-1'].map((id) => [idx.find(id).station.name, idx.find(id).fuel]),
    [['Coalburn 1 battery', 'BATTERY'], ['Hams Hall battery', 'BATTERY'], ['Thurrock flexible generation', 'RECIPROCATING'], ['Burghfield', 'RECIPROCATING']]);
  assert.deepEqual(idx.gaps.map((g) => g.id), ['NEWBY-1']);
  const { stations } = stationOutput(new Map([['HINB-7', { plan: 0, mw: 0 }], ['COALB-3', { plan: -90, mw: -90 }]]), idx);
  assert.equal(stations.some((s) => s.name === 'Hinkley Point B'), false);
  assert.equal(stations.find((s) => s.name === 'Coalburn 1 battery').mw, -90);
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
  assert.deepEqual(s, { at: T('2026-12-28T22:00:00Z'), mw: 0, capacity: null });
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

test('National Grid coordinates convert to within a few metres', async () => {
  const { fromOsgb, toRegions, regionId } = await import('../src/regions.mjs');
  // Reference values from PROJ.
  for (const [e, n, lon, lat] of [[361441, 182991, -2.557424, 51.544488], [530000, 180000, -0.128354, 51.503991], [259000, 665000, -4.254221, 55.857507], [447000, 1141000, -1.155329, 60.150796], [135000, 25000, -5.704407, 50.065936]]) {
    const [x, y] = fromOsgb(e, n);
    assert.ok(Math.hypot((x - lon) * 111320 * Math.cos(lat * Math.PI / 180), (y - lat) * 111320) < 8, `${e},${n} -> ${x},${y}`);
  }
  assert.equal(regionId({ ID: 22, Name: '_L' }), 11);
  assert.equal(regionId({ Area: 'South Wales', DNO: 'NGED' }), 7);
  assert.equal(regionId({ Area: 'South West England' }), 11);
  assert.equal(regionId({ Area: 'South England' }), 12);
  assert.equal(regionId({ OBJECTID: 3, Name: 'Atlantis' }), null);
  const sq = [[350000, 150000], [400000, 150000], [400000, 200000], [350000, 200000], [350000, 150000]];
  const out = toRegions({ features: [{ type: 'Feature', properties: { ID: 22 }, geometry: { type: 'Polygon', coordinates: [sq] } }] });
  assert.equal(out.features[0].properties.id, 11);
  assert.ok(out.features[0].geometry.coordinates[0][0].length >= 4);
});

test('SEMO schedules: the right units at the right time', async () => {
  // Attributes as in SEMO's real file of 29 December 2026.
  const row = (id, start, q) => `<PUB_RTCOperationalSchedule ROW="1" PublishTime="2026-12-29T00:47:01" ParticipantName="PT_400021" ResourceName="${id}" ResourceType="GEN" DeliveryDate="2026-12-29" TradeDate="2026-12-29" StartTime="2026-12-29T${start}" EndTime="x" ScheduledQuantity="${q}" RunType="RTC"/>`;
  const xml = `<OutboundData>${row('GU_400020', '01:30:00', '6.2')}${row('GU_400020', '01:15:00', '5.715')}${row('I_ROIEWIC', '01:15:00', '4.769')}</OutboundData>`;
  assert.deepEqual([...sources.readSchedule(xml)], [['GU_400020', [[T('2026-12-29T01:15:00Z'), 5.7], [T('2026-12-29T01:30:00Z'), 6.2]]]]);
  const asked = [];
  const get = async (url) => { asked.push(url); return url.includes('static-reports') ? { items: ['202612290130', '202612290115', '202612290100'].map((t) => ({ ResourceName: `PUB_RTCOperationalSchedule_${t}.xml` })) } : xml; };
  const got = await sources.irishUnits(T('2026-12-29T01:20:00Z'), get);
  assert.equal(got.at, T('2026-12-29T01:15:00Z'));
  assert.ok(asked[1].endsWith('_202612290115.xml'), 'not one that has yet to begin');
});

test('replay refuses bad dates and rebuilds a past day', async () => {
  const { refuse } = await import('../src/replay.mjs');
  const now = T('2026-12-29T01:00:00Z');
  assert.equal(refuse('2026-12-28', now), null);
  for (const bad of ['2026-12-29', '2026-02-30', '../../etc', '2020-01-01', '']) assert.ok(refuse(bad, now), bad);
  const store = await filled();
  store.setGrid({ nodes: [[-4, 57], [-2, 53], [0, 51.5]], edges: [{ a: 0, b: 1, kv: 400, km: 450, path: [[-4, 57], [-2, 53]] }, { a: 1, b: 2, kv: 400, km: 220, path: [[-2, 53], [0, 51.5]] }] });
  const day = settlement(Date.now() - 3 * 86_400_000).date;
  const job = store.replay.open(day);
  await store.replay.queue;
  assert.equal(job.error, null);
  const d = job.data;
  assert.equal(d.times.length, d.stations[0].mw.length);
  assert.equal(d.flow.length, d.times.length);
  assert.ok(d.regions[10][11] > 0 && d.wind.speed.length === d.wind.points.length && d.turnedDown[20] > 0);
  // One missing extra must not lose the day.
  store.replay.fetchers = { ...demo, windBetween: async () => { throw new Error('x'); } };
  store.replay.jobs.clear();
  const again = store.replay.open(day);
  await store.replay.queue;
  assert.equal(again.data.wind, null);
  assert.ok(again.data.stations.length > 50);
});

test('replay covers the 46 and 50 half hour days', async () => {
  const store = await filled();
  const slots = async (date) => { const job = { done: 0 }; return (await store.replay.build(date, job)).times; };
  const spring = await slots('2026-03-29'), autumn = await slots('2026-10-25');
  assert.equal(spring.length, 46);
  assert.equal(autumn.length, 50);
  assert.equal(new Date(autumn[0]).toISOString(), '2026-10-24T23:00:00.000Z');
});

test('station pages, area lookup and their routes', async (t) => {
  const store = await filled();
  const app = createApp(store).listen(0);
  t.after(() => app.close());
  const get = async (p) => { const r = await fetch(`http://127.0.0.1:${app.address().port}${p}`); return [r.status, await r.json()]; };
  const wind = store.snapshot().stations.list.find((s) => s.fuel === 'wind' && s.mw > 0);
  const [code, page] = await get(`/api/station/${encodeURIComponent(wind.id)}`);
  assert.equal(code, 200);
  assert.equal(page.series.length, 48);
  assert.ok(page.week.heldShare > 0.2 && page.week.heldShare < 0.5 && page.week.lost > 0, JSON.stringify(page.week));
  assert.equal((await get('/api/station/nope'))[0], 404);
  assert.equal((await get('/api/station/ie-poolbeg'))[1].series.length, 14);
  assert.equal((await get('/api/area/bs1'))[1].region, 11);
  assert.equal((await get('/api/area/BS1%202AA'))[0], 400, 'a full postcode is refused');
  assert.equal((await get('/api/area/ZZ9'))[0], 404);
  assert.equal((await get('/api/replay/2026-13-01'))[0], 400);
  const [first] = await get(`/api/replay/${settlement(Date.now() - 86_400_000).date}`);
  assert.equal(first, 202);
  await store.replay.queue;
  assert.ok(store.snapshot().irishStations.length > 150);
});

/* ---------- alerts and the solar farm list ---------- */
const H = 3_600_000, NOW = T('2026-12-29T12:00:00Z'), hush = { warn() {}, info() {} };
const gustsFrom = (rows) => ({ at: NOW, times: rows.map((_, i) => NOW + i * H), places: ['Stornoway', 'Oban', 'Glasgow', 'Leeds'].map((name, k) => ({ name, gusts: rows.map((r) => r[k]) })) });
const fakeStore = (data, extra = {}) => ({ data, history: { complete: false }, ...extra });

test('a storm is announced once, again when it worsens, and again when it arrives', async () => {
  const { Alerts, findStorms } = await import('../src/alerts.mjs');
  const calm = [20, 20, 20, 20], gale = [60, 58, 56, 30], severe = [82, 75, 71, 40];
  assert.equal(findStorms(gustsFrom([calm, [90, 40, 40, 40], calm]), NOW).length, 0, 'one windy place is not a storm');
  const a = new Alerts({ log: hush }), titles = () => a.list.map((x) => x.title);
  const data = { gusts: gustsFrom([calm, calm, calm, gale, gale, calm, gale, calm]) };
  await a.check(fakeStore(data), NOW);
  assert.deepEqual(titles(), ['Storm on the way']);
  assert.match(a.list[0].text, /60 mph, strongest near Stornoway.*15:00 on Tuesday to 19:00 on Tuesday/);
  const issued = a.list[0].issued;
  await a.check(fakeStore(data), NOW + 60_000);
  assert.equal(a.list[0].issued, issued, 'the same forecast is not news');
  data.gusts = gustsFrom([calm, calm, calm, gale, severe, calm, gale, calm]);
  await a.check(fakeStore(data), NOW + 2 * 60_000);
  assert.deepEqual([titles(), a.list[0].level], [['The storm forecast has worsened'], 'serious']);
  await a.check(fakeStore(data), NOW + 3.5 * H);
  assert.deepEqual(titles(), ['The storm has arrived']);
  await a.check(fakeStore(data), NOW + 4.5 * H);
  assert.equal(a.list.length, 1);
});

test('records start quietly, then report what they beat, and climb without repeating', async () => {
  const { Alerts } = await import('../src/alerts.mjs');
  const { yearSummary } = await import('../src/dash.mjs');
  const row = (t, wind) => [t, 5000, 0, 4000, wind, 0, 400, 2000, 2000, 300, 0, 100, 90];
  const old = [row(NOW - 40 * 24 * H, 18000), row(NOW - 30 * 24 * H, 9000)];
  const day = [row(NOW - 3 * H, 12000)];
  const sent = [];
  const store = fakeStore({ mixDay: { rows: day }, allTime: { records: { 'Most wind': { value: 20, at: NOW - 900 * 24 * H } } } }, { year: yearSummary({ rows: old }) });
  const a = new Alerts({ log: hush, send: async (x) => sent.push(x.title) }), wind = () => a.list.filter((x) => /^Wind/.test(x.title));
  await a.check(store, NOW);
  assert.equal(a.list.length, 0, 'nothing on the first look');
  day.push(row(NOW - 2 * H, 19000));
  await a.check(store, NOW);
  assert.equal(wind()[0].title, 'Wind record: 19.00 GW');
  assert.match(wind()[0].text, /in the past year.*It beat 18\.00 GW on 19 November 2026/);
  day.push(row(NOW - H, 19500));
  await a.check(store, NOW);
  assert.deepEqual([wind().length, wind()[0].title], [1, 'Wind record: 19.50 GW']);
  assert.match(wind()[0].text, /beat 18\.00 GW/, 'still names the record that stood before');
  assert.equal(sent.filter((x) => /^Wind/.test(x)).length, 1);
  day.push(row(NOW, 21000));
  await a.check(store, NOW);
  assert.match(wind()[0].text, /since this data began in 2009.*beat 20\.00 GW/);
  assert.equal(sent.filter((x) => /^Wind/.test(x)).length, 2, 'an all-time record is fresh news');
});

test('frequency swings, notices and nearby power cuts are raised once each', async () => {
  const { Alerts } = await import('../src/alerts.mjs');
  const store = fakeStore({
    frequency: { series: [[NOW - 60_000, 49.99], [NOW - 45_000, 49.66]] },
    warnings: { active: [{ type: 'ELECTRICITY MARGIN NOTICE', issued: '2026-12-29T10:00:00Z', from: '2026-12-29T16:00:00Z', to: '2026-12-29T19:00:00Z' }] },
    cutsNationalGrid: { cuts: [{ id: 'A', source: 'National Grid', lat: 51.47, lon: -2.59, customers: 1200 }, { id: 'B', source: 'National Grid', lat: 52.5, lon: -2.59, customers: 5 }, { id: 'C', source: 'National Grid', lat: 51.45, lon: -2.59, customers: 5, planned: true }] },
  }, { area: async () => ({ lat: 51.45, lon: -2.59 }) });
  const a = new Alerts({ log: hush, area: 'BS1' });
  await a.check(store, NOW); await a.check(store, NOW + 60_000);
  assert.deepEqual(a.list.map((x) => x.kind).sort(), ['cut', 'frequency', 'notice']);
  assert.match(a.list.find((x) => x.kind === 'cut').text, /1,200 customers/);
  assert.match(a.list.find((x) => x.kind === 'frequency').title, /fell to 49\.66 Hz/);
});

test('phone messages retry, respect the chosen kinds and never leak the address', async () => {
  const { Alerts, ntfy, alertSettings } = await import('../src/alerts.mjs');
  const calls = [];
  const send = ntfy('https://ntfy.sh/my-topic', { fetchImpl: async (url, o) => { calls.push([url, JSON.parse(o.body)]); return { ok: calls.length > 1, status: 503 }; } });
  const a = new Alerts({ log: hush, send, push: ['frequency'] });
  a.raise({ id: 'r', kind: 'record', title: 'R', text: '' }, NOW);
  a.raise({ id: 'f', kind: 'frequency', level: 'serious', title: 'F', text: 'x' }, NOW);
  const store = fakeStore({});
  await a.check(store, NOW); await a.check(store, NOW + 60_000); await a.check(store, NOW + 120_000);
  assert.equal(calls.length, 2, 'failed once, then sent once');
  assert.deepEqual(calls[1], ['https://ntfy.sh/', { topic: 'my-topic', title: 'F', message: 'x', tags: ['zap'], priority: 4 }]);
  assert.ok(!JSON.stringify(a.view()).includes('my-topic') && a.view().phone);
  assert.throws(() => ntfy('https://ntfy.sh/'));
  assert.equal(alertSettings({ ALERT_AREA: 'bs32 8aa' }, hush).area, 'BS32');
  assert.deepEqual(alertSettings({ ALERTS: 'storm, nonsense' }, hush).push, ['storm']);
});

test('Met Office warnings are read, with one entry for a warning in several regions', () => {
  const item = (area, id) => `<item><title>Amber warning of wind affecting ${area}</title><description>Amber warning of wind affecting ${area}: Here, There valid from 2100 Thu 31 Dec to 0900 Fri 01 Jan</description><guid isPermaLink="false">https://www.metoffice.gov.uk/weather/warnings-and-advice/uk-warnings#?date=2026-12-31&amp;id=${id}&amp;referrer=rss&amp;region=West Midlands</guid></item>`;
  const [w, ...rest] = sources.readWeatherWarnings(`<rss><channel>${item('Grampian', 'abc-1')}${item('Orkney &amp; Shetland', 'abc-1')}</channel></rss>`, NOW);
  assert.equal(rest.length, 0);
  assert.deepEqual([w.id, w.colour, w.type, w.areas], ['abc-1', 'Amber', 'wind', ['Grampian', 'Orkney & Shetland']]);
  assert.deepEqual([w.from, w.to], [T('2026-12-31T21:00:00Z'), T('2027-01-01T09:00:00Z')], 'the year rolls over');
  assert.deepEqual(sources.readWeatherWarnings('<rss><channel></channel></rss>', NOW), []);
  assert.throws(() => sources.readWeatherWarnings('<html>sorry</html>', NOW));
});

test('the solar farm list is read from the planning database', async () => {
  const { toFarms, toSites, downloadFarms } = await import('../src/farms.mjs');
  const csv = '\ufeffSite Name,Technology Type,Installed Capacity (MWelec),Development Status (short),Country,X-coordinate,Y-coordinate\r\n'
    + '"Big ""Sun"" Farm,\nphase 2",Solar Photovoltaics,49.9,Operational,England,361441,\t182991\r\nTiny,Solar Photovoltaics,1,Operational,England,361441,182991\r\n'
    + 'Planned,Solar Photovoltaics,50,Awaiting Construction,England,361441,182991\r\nBlowy,Wind Onshore,50,Operational,England,361441,182991\r\nNo place,Solar Photovoltaics,50,Operational,England,,\r\n';
  assert.deepEqual(toFarms(csv), [['Big "Sun" Farm, phase 2', -2.557, 51.544, 49.9]]);
  assert.deepEqual(toSites(csv).map((s) => s.slice(0, 2)), [['Big "Sun" Farm, phase 2', 'SOLAR'], ['Blowy', 'WIND']]);
  const page = { details: { attachments: [{ title: 'Renewable Energy Planning Database (REPD): October 2026 (CSV)', url: 'https://x/a.csv', content_type: 'text/csv' }] } };
  const get = async (url) => (url.endsWith('.csv') ? new TextEncoder().encode(csv).buffer : page);
  const f = await downloadFarms({ get, least: 1 });
  assert.deepEqual([f.release, f.farms.length], ['October 2026', 1]);
  assert.equal(await downloadFarms({ get, have: 'https://x/a.csv' }), null);
  await assert.rejects(downloadFarms({ get }), /only 1/, 'a broken file never replaces a good list');
});

/* ---------- HTTPS ---------- */
test('HTTPS settings are checked before anything starts', async () => {
  const { tlsSettings, siteUrl } = await import('../src/cert.mjs');
  assert.equal(tlsSettings({}, 'd'), null);
  const s = tlsSettings({ TLS_DOMAIN: ' Grid.Example.com ', CLOUDFLARE_API_TOKEN: 't', TLS_PORT: '443' }, 'd');
  assert.equal(siteUrl(s), 'https://grid.example.com');
  assert.equal(siteUrl({ ...s, port: 8443 }), 'https://grid.example.com:8443');
  assert.throws(() => tlsSettings({ TLS_DOMAIN: 'grid.example.com' }, 'd'), /CLOUDFLARE_API_TOKEN/);
  assert.throws(() => tlsSettings({ TLS_DOMAIN: 'https://grid.example.com', CLOUDFLARE_API_TOKEN: 't' }, 'd'), /just a name/);
  assert.throws(() => tlsSettings({ TLS_CERT: 'a' }, 'd'), /both/);
});

test('the Cloudflare helper finds the right zone and explains a refusal', async () => {
  const { cloudflare } = await import('../src/cert.mjs');
  const seen = [];
  const dns = cloudflare('tok', { fetchImpl: async (url, o) => {
    seen.push([o.method, url.replace(/.*v4/, ''), o.headers.authorization]);
    return { ok: true, json: async () => ({ success: true, result: url.includes('name=') ? (url.endsWith('=example.co.uk') ? [{ id: 'z', name: 'example.co.uk' }] : []) : { id: 'r1' } }) };
  } });
  const zone = await dns.zone('grid.example.co.uk');
  assert.deepEqual([zone.id, await dns.add(zone, '_acme-challenge.grid.example.co.uk', 'abc')], ['z', 'r1']);
  await dns.remove(zone, 'r1');
  assert.deepEqual(seen.at(-1), ['DELETE', '/zones/z/dns_records/r1', 'Bearer tok']);
  await assert.rejects(dns.zone('grid.other.org'), /Zone Read and DNS Edit/);
  const bad = cloudflare('tok', { fetchImpl: async () => ({ ok: false, status: 403, json: async () => ({ success: false, errors: [{ message: 'Invalid API Token' }] }) }) });
  await assert.rejects(bad.zone('grid.example.co.uk'), /Invalid API Token/);
});

test('plain HTTP sends other computers to HTTPS, but not this one, health checks or Prometheus', async (t) => {
  const { request } = await import('node:http');
  const secure = {}, app = createApp(new Store({ log: { warn() {}, info() {} } }), secure).listen(0);
  t.after(() => app.close());
  await new Promise((r) => app.once('listening', r));
  const ask = (path, host) => new Promise((ok) => request({ port: app.address().port, path, headers: { host }, agent: false }, (r) => { r.resume(); ok([r.statusCode, r.headers.location]); }).end());
  assert.deepEqual(await ask('/healthz', 'mac.local:8050'), [200, undefined]);
  assert.equal((await ask('/dash', 'mac.local:8050'))[0], 200, 'no redirect until there is a certificate');
  secure.url = 'https://grid.example.com';
  assert.deepEqual(await ask('/?replay=2026-12-01', 'mac.local:8050'), [307, 'https://grid.example.com/?replay=2026-12-01']);
  assert.deepEqual(await ask('//evil.example/x', 'mac.local'), [307, 'https://grid.example.com//evil.example/x']);
  assert.equal((await ask('/dash', 'localhost:8050'))[0], 200);
  assert.equal((await ask('/metrics', 'mac.local:8050'))[0], 200);
});


test('the week and month use whole UK days, compare like with like, and admit gaps', async () => {
  const { periods } = await import('../src/dash.mjs');
  const start = T('2026-05-01T23:00:00Z'), HALF = H / 2; // midnight on 2 May, in summer time
  const wind = (t) => (t >= start + 53 * 24 * H ? 20000 : 10000);
  const row = (t) => [t, 5000, 0, 4000, wind(t), 0, 0, 1000, 0, 0, 0, 0, 90];
  const rows = Array.from({ length: 60 * 48 + 10 }, (_, i) => row(start + i * HALF));
  const prices = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [new Date(T('2026-05-02') + i * 24 * H).toISOString().slice(0, 10), [[0, i < 30 ? 50 : 100], [1, i === 59 ? -10 : 100]]]));
  const p = periods({ year: rows.slice(0, -60), day: rows.slice(-80), prices });
  assert.equal(p.to, '2026-06-30', 'the unfinished day is left out');
  assert.deepEqual([p.week.days.length, p.month.days.length, p.week.days[0][0]], [7, 30, '2026-06-24']);
  const at = p.sources.indexOf('wind');
  assert.deepEqual([p.week.mw[at], p.week.before.mw[at]], [20000, 10000]);
  assert.equal(p.week.gwh, 30 * 24 * 7);
  assert.equal(p.week.price.belowZero, 1);
  delete prices['2026-06-29'];
  assert.equal(periods({ year: rows, prices }).week.price, null, 'no average price when a day is missing');
  assert.equal(periods({ year: rows.slice(-20 * 48) }).month, null, 'no month from 20 days');
  const holes = rows.filter((r, i) => i < 55 * 48 || i > 57 * 48);
  assert.ok(periods({ year: holes }).week === null || periods({ year: holes }).week.days.length === 7);
});

test('/wall and /stream both open the map page', async (t) => {
  const app = createApp(new Store({ log: { warn() {}, info() {} } })).listen(0);
  t.after(() => app.close());
  await new Promise((r) => app.once('listening', r));
  for (const path of ['/wall', '/stream', '/stream/']) assert.match(await (await fetch(`http://localhost:${app.address().port}${path}`)).text(), /id="wall-ticker"/);
});

test('each city gets its council area’s share of demand', () => {
  const data = JSON.parse(readFileSync(new URL('../data/cities.json', import.meta.url)));
  const list = cityUse(data, 39_000), bristol = list.find((c) => c.name === 'Bristol');
  assert.equal(Math.round(bristol.mw), 249); // 1,602.5 of 250,883 GWh, from 39.0 GW
  assert.equal(roughly(bristol.mw), '250 MW');
  assert.equal(list[0].name, 'London');
  assert.ok(list.every((c, i) => c.rank === i + 1 && (!i || c.gwh <= list[i - 1].gwh)));
  assert.ok(list.reduce((a, c) => a + c.share, 0) < 1);
  for (const c of data.cities) {
    assert.ok(Math.abs(c.homes + c.business - c.gwh) < 0.2, c.name);
    assert.ok(c.region >= 1 && c.region <= 14 && c.lon > -8 && c.lon < 2 && c.lat > 49 && c.lat < 61, c.name);
  }
  assert.equal(new Set(data.cities.map((c) => c.id)).size, data.cities.length);
  assert.equal(cityUse(data, -5)[0].mw, 0);
});

test('city estimates are rounded, and places are named, as people would say them', () => {
  assert.deepEqual([5437, 996, 994, 254, 94.4].map(roughly), ['5.4 GW', '1.0 GW', '990 MW', '250 MW', '94 MW']);
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 50].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '50th']);
});
