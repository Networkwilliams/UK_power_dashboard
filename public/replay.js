// Replay: turns a stored past day into the same shape the live map draws, so
// everything on the map works the same way at any moment of that day.
const $ = (id) => document.getElementById(id);
const DAY = 86_400_000;
const london = (t, o) => new Date(t).toLocaleString('en-GB', { timeZone: 'Europe/London', ...o });
const isoDay = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'Europe/London' });

export function setupReplay({ cables, show, live, onDay, layout }) {
  let day = null, at = 0, playing = false, last = 0, wanted = null, drawn = -1;
  const input = $('replay-date'), slider = $('replay-slider');
  input.max = isoDay(Date.now() - DAY); input.min = isoDay(Date.now() - 730 * DAY); input.value = input.max;

  /** The day at half hour `x`, which may fall between two readings. */
  function frame(x) {
    const i = Math.min(day.times.length - 1, Math.floor(x)), j = Math.min(day.times.length - 1, i + 1), u = x - i;
    const mid = (a, b) => (a ?? b ?? 0) + ((b ?? a ?? 0) - (a ?? b ?? 0)) * u, t = day.times[i] + u * 1_800_000;
    const [p, q] = [day.national[i], day.national[j]], mix = Object.fromEntries(Object.keys(p.mix).map((k) => [k, Math.round(mid(p.mix[k], q.mix[k]))]));
    const wires = Object.entries(day.cables).map(([code, v]) => ({ code, ...cables[code], mw: Math.round(mid(v[i], v[j])) }));
    const generation = Object.values(mix).reduce((a, b) => a + b, 0), netImports = wires.reduce((a, c) => a + c.mw, 0), pumping = Math.round(mid(p.pumping, q.pumping));
    const list = day.stations.map((s) => ({ ...s, mw: Math.round(mid(s.mw[i], s.mw[j])), plan: Math.round(mid(s.plan[i], s.plan[j])), units: [], past: true }));
    const snap = {
      replay: true, time: new Date(t).toISOString(), t,
      national: { at: new Date(t).toISOString(), mix, generation, netImports, pumping, demand: generation + netImports - pumping },
      interconnectors: wires, stations: { list, turnedDownWind: Math.round(mid(day.turnedDown[i], day.turnedDown[j])), unplacedMw: 0 },
      solar: { mw: mix.solar }, cuts: [], irishStations: [],
      price: day.prices?.[i] == null ? null : { gbpPerMWh: day.prices[i] },
      carbon: day.regions?.[i] ? { regions: Object.entries(day.regions[i]).map(([id, v]) => ({ id: +id, intensity: Math.round(mid(v, day.regions[j]?.[id])) })) } : p.carbon ? { regions: [{ id: 18, intensity: Math.round(mid(p.carbon, q.carbon)) }] } : null,
      flow: day.flow ? { lines: day.flow[i], links: day.joins.filter(([k]) => list[k].mw >= 5).map(([k, to]) => ({ from: [list[k].lon, list[k].lat], to, mw: list[k].mw, fuel: list[k].fuel })) } : null,
    };
    if (day.wind) {
      const w = day.wind, a = Math.max(0, w.times.findLastIndex((h) => h <= t)), b = Math.min(w.times.length - 1, a + 1), v = Math.min(1, Math.max(0, (t - w.times[a]) / 3_600_000));
      snap.weather = { points: w.points.map(([lat, lon], k) => ({ lat, lon, speed: (w.speed[k][a] ?? 0) * (1 - v) + (w.speed[k][b] ?? 0) * v, from: w.from[k][v < 0.5 ? a : b] ?? 0 })) };
    }
    return snap;
  }
  function draw() {
    if (!day || Math.abs(at - drawn) < 0.01) return;
    drawn = at;
    const s = frame(at);
    slider.value = at;
    slider.setAttribute('aria-valuetext', london(s.t, { hour: '2-digit', minute: '2-digit' }));
    $('replay-clock').textContent = london(s.t, { hour: '2-digit', minute: '2-digit' });
    show(s);
  }
  function loop(ms) {
    if (!playing) return;
    // A day takes about 40 seconds. Ten redraws a second is smooth enough.
    if (ms - last > 100) { at = Math.min(day.times.length - 1, at + (Math.min(250, ms - last) / 1000) * 1.2 * +$('replay-speed').value); last = ms; draw(); if (at >= day.times.length - 1) return play(false); }
    requestAnimationFrame(loop);
  }
  function play(on) {
    if (on && day && at >= day.times.length - 1.01) at = 0;
    playing = on && Boolean(day);
    $('replay-play').textContent = playing ? 'Pause' : 'Play';
    if (playing) { last = performance.now(); requestAnimationFrame(loop); }
  }
  async function open(date) {
    play(false); wanted = date; day = null; drawn = -1;
    $('replay').classList.add('busy');
    $('replay-note').textContent = 'Getting the day from Elexon…';
    while (wanted === date) {
      try {
        const r = await fetch(`/api/replay/${date}`), body = await r.json();
        if (wanted !== date) return;
        if (r.status === 202) {
          $('replay-note').textContent = `Getting the day from Elexon: ${Math.round((body.done / body.total) * 100)}%. The first time takes a minute or two.`;
          await new Promise((ok) => setTimeout(ok, 1500));
          continue;
        }
        if (!r.ok) { $('replay-note').textContent = `${body.error}.`; return; }
        day = body; at = 0; slider.max = day.times.length - 1;
        $('replay').classList.remove('busy');
        const missing = [!day.flow && 'power flow', !day.wind && 'wind', !day.regions && 'regional carbon'].filter(Boolean);
        $('replay-note').textContent = missing.length ? `No ${missing.join(' or ')} for this day.` : '';
        onDay(day); draw(); play(true);
        return;
      } catch { $('replay-note').textContent = 'Cannot reach the server. Retrying.'; await new Promise((ok) => setTimeout(ok, 4000)); }
    }
  }
  const close = () => { play(false); wanted = null; day = null; $('replay').hidden = true; $('replay-open').hidden = false; document.body.classList.remove('replaying'); layout(); live(); };
  const start = (date = input.value) => { input.value = date; $('replay').hidden = false; $('replay-open').hidden = true; document.body.classList.add('replaying'); layout(); open(date); };
  $('replay-open').onclick = () => start();
  $('replay-close').onclick = close;
  $('replay-play').onclick = () => play(!playing);
  input.onchange = () => { if (input.value) open(input.value); };
  slider.oninput = () => { play(false); at = +slider.value; draw(); };
  return { get active() { return !$('replay').hidden; }, get day() { return day; }, get index() { return at; }, start, close };
}
