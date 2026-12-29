// Ask every live feed once and say what came back: npm run check
import { Store, FEEDS } from '../src/store.mjs';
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
if (feeds.some((f) => f.status === 'late')) console.log('\nLATE means the source answered, but its newest data is old. That is usually a delay at their end.');
process.exit(feeds.some((f) => f.status === 'down') ? 1 : 0);
