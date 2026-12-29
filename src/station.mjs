// One station's past week: output each half hour, and how often it was held back.
import { deriveUnits } from './output.mjs';

const HALF = 1_800_000;

export async function stationWeek({ station, index, fetchers, now = Date.now(), days = 7 }) {
  const end = Math.floor(now / HALF) * HALF, slots = Array.from({ length: days * 48 }, (_, i) => end - (days * 48 - i) * HALF);
  const units = station.units.map((u) => u.id), rows = slots.map((t) => [t, 0, 0]);
  let held = 0, lost = 0, running = 0, ok = 0, next = 0, last;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < units.length) {
      const id = units[next++];
      try {
        const { plans, acceptances } = await fetchers.unitBetween(index.find(id)?.elexon ?? `T_${id}`, slots[0], end);
        const [byPlan, byTold] = [bucket(plans), bucket(acceptances)];
        slots.forEach((t, i) => {
          const u = deriveUnits(byPlan(t), byTold(t), t + HALF / 2).get(id);
          if (!u) return;
          rows[i][1] += u.mw; rows[i][2] += u.plan;
        });
        ok++;
      } catch (err) { last = err; }
    }
  }));
  if (!ok) throw last ?? new Error('No units');
  for (const r of rows) {
    r[1] = Math.round(r[1]); r[2] = Math.round(r[2]);
    if (r[2] > 1) running++;
    if (r[2] - r[1] > Math.max(1, r[2] * 0.02)) { held++; lost += (r[2] - r[1]) / 2; }
  }
  const made = rows.reduce((s, r) => s + Math.max(0, r[1]), 0) / 2, peak = Math.max(...rows.map((r) => r[1]));
  return {
    id: station.id, days, missingUnits: units.length - ok, series: rows.slice(-48),
    week: { made: Math.round(made), lost: Math.round(lost), heldShare: running ? held / running : 0, loadFactor: station.capacity ? made / (station.capacity * days * 24) : null, peak },
  };
}

/** Look up the segments that touch a half hour without scanning the whole week each time. */
function bucket(list) {
  const m = new Map();
  for (const r of list) {
    for (let t = Math.floor(Date.parse(r.timeFrom) / HALF) * HALF, end = Date.parse(r.timeTo); t < end || t === Math.floor(end / HALF) * HALF; t += HALF) {
      if (!m.has(t)) m.set(t, []);
      m.get(t).push(r);
    }
  }
  return (t) => m.get(t) ?? [];
}
