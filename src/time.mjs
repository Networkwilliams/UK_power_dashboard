// Settlement periods are half hours counted from midnight, London time.
const fmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

const london = (t) => Object.fromEntries(fmt.formatToParts(t).map((p) => [p.type, p.value]));
const offset = (t) => {
  const p = london(t);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000;
};

/** { date: 'YYYY-MM-DD', period: 1..50 } for a timestamp in ms. Handles 46 and 50 period days. */
export function settlement(t = Date.now()) {
  const p = london(t);
  const wall = Date.UTC(p.year, p.month - 1, p.day);
  // Clocks change at 01:00 UTC, so the offset at midnight is the one that applies.
  const midnight = wall - offset(wall - 3_600_000);
  return { date: `${p.year}-${p.month}-${p.day}`, period: Math.floor((t - midnight) / 1_800_000) + 1 };
}

export const iso = (t) => new Date(t).toISOString().slice(0, 16) + 'Z';

/** ms for a wall-clock time in London, written like 2026-12-28T22:30:00. */
export function fromLondon(text) {
  const wall = Date.parse(`${text}Z`);
  return wall - offset(wall - offset(wall));
}
