import test from 'node:test';
import assert from 'node:assert/strict';
import { settlement } from '../src/time.mjs';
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
