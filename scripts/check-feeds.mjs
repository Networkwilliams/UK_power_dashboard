// Ask every live feed once and say what came back: npm run check
import { Store, FEEDS } from '../src/store.mjs';
import { downloadRegions } from '../src/regions.mjs';
import { downloadFarms } from '../src/farms.mjs';
const store = new Store({ log: { warn() {}, info() {} } });
console.log('Asking every feed. Energy-Charts allows two requests a minute, so this takes about two and a half minutes.\n');
await Promise.all(Object.keys(FEEDS).map((f) => store.poll(f)));
const { feeds } = store.status();
for (const f of feeds) console.log(`${f.status === 'ok' ? 'ok  ' : f.status === 'late' ? 'LATE' : 'FAIL'}  ${f.source.padEnd(22)}${f.label.padEnd(44)}${f.error ?? `${Math.round(f.ageSeconds / 60)} min old`}`);
const s = store.snapshot();
if (s.stations && s.national) {
  const placed = s.stations.list.reduce((a, x) => a + Math.max(0, x.mw), 0);
  console.log(`\n${s.stations.list.length} stations, ${(placed / 1000).toFixed(1)} GW placed, ${(s.stations.unplacedMw / 1000).toFixed(1)} GW from units with no location yet`);
  for (const u of s.stations.unplaced.slice(0, 10)) console.log(`  ${String(u.mw).padStart(5)} MW  ${u.fuel.padEnd(8)} ${u.id.padEnd(12)} ${u.name ?? ''}`);
}

// The parts that are fetched on demand: region borders, one past day, one postcode area.
let bad = 0;
const say = (ok, label, text) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label.padEnd(20)}${text}`); };
console.log('\nNow the region borders, the solar farm list, one past day and one postcode area.\n');
try { const r = await downloadRegions(); say(r.features.length === 14, 'Region borders', `${r.features.length} of 14`); } catch (err) { say(false, 'Region borders', err.message); }
try { const f = await downloadFarms(); say(true, 'Solar farm list', `${f.farms.length} farms, ${f.release}`); } catch (err) { say(false, 'Solar farm list', err.message); }
const date = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10), job = store.replay.open(date);
while (!job.data && !job.error) await new Promise((r) => setTimeout(r, 500));
if (job.error) say(false, 'Past day', job.error);
else {
  const d = job.data, missing = ['regions', 'prices', 'wind'].filter((k) => !d[k]);
  say(d.stations.length > 0 && !missing.length, 'Past day', `${date}: ${d.times.length} half hours, ${d.stations.length} stations${missing.length ? `, no ${missing.join(' or ')}` : ''}`);
}
try { const a = await store.area('BS1'); say(Boolean(a?.region), 'Postcode area', `BS1 is ${a?.name}, ${a?.regionName}`); } catch (err) { say(false, 'Postcode area', err.message); }
if (feeds.some((f) => f.status === 'late')) console.log('\nLATE means the source answered, but its newest data is old. That is usually a delay at their end.');
process.exit(bad || feeds.some((f) => f.status === 'down') ? 1 : 0);
