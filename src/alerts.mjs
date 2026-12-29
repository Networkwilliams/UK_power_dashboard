// Watches the feeds and raises an alert when something unusual happens: a storm
// on its way, a broken record, a frequency swing, a control room notice, or a
// power cut near one chosen place. Alerts are kept on disk and can go to a phone.
import { readFileSync, existsSync } from 'node:fs';
import { mkdir, writeFile, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import { RECORDS } from './dash.mjs';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
export const KINDS = ['storm', 'record', 'frequency', 'notice', 'cut'];
const uk = (t, o) => new Date(t).toLocaleString('en-GB', { timeZone: 'Europe/London', ...o });
const clock = (t) => uk(t, { hour: '2-digit', minute: '2-digit' });
const when = (t) => `${clock(t)} on ${uk(t, { weekday: 'long' })}`;
const date = (t) => uk(t, { day: 'numeric', month: 'long', year: 'numeric' });
const km = (a, b) => { const r = Math.PI / 180; return 6371 * Math.hypot((b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r), (b.lat - a.lat) * r); };

/* ---------- storms ---------- */
const GALE = 55, SEVERE = 70, SPREAD = 3; // mph, mph, places at once
/** Stormy spells in a gust forecast: at least three places over 55 mph in the same hour. */
export function findStorms({ times, places }, now, ahead = 48 * HOUR) {
  const storms = [];
  times.forEach((t, i) => {
    if (t + HOUR <= now || t > now + ahead) return;
    const g = places.map((p) => p.gusts[i] ?? 0);
    if (g.filter((x) => x >= GALE).length < SPREAD) return;
    let s = storms.at(-1);
    if (!s || t - s.to > 6 * HOUR) storms.push(s = { from: t, to: t, level: 1, gust: 0, place: '' });
    s.to = t + HOUR;
    if (g.filter((x) => x >= SEVERE).length >= SPREAD) s.level = 2;
    const top = Math.max(...g);
    if (top > s.gust) { s.gust = Math.round(top); s.place = places[g.indexOf(top)].name; s.peak = t; }
  });
  return storms;
}

/* ---------- records ---------- */
const PRICES = [
  { name: 'Highest price', unit: '£/MWh', f: (r) => r[1], better: (a, b) => a > b },
  { name: 'Lowest price', unit: '£/MWh', f: (r) => r[1], better: (a, b) => a < b },
];
const WORDS = {
  'Most wind': ['Wind record', 'the most wind power'], 'Most solar': ['Solar record', 'the most solar power'],
  'Least gas': ['Gas at a record low', 'the least gas power'], 'Highest low-carbon share': ['Low-carbon record', 'the highest share from low-carbon sources'],
  'Cleanest half hour': ['Cleanest power on record', 'the lowest carbon intensity'], 'Most power supplied': ['Supply record', 'the most power supplied'],
  'Highest price': ['Price spike', 'the highest system price'], 'Lowest price': ['Price low', 'the lowest system price'],
};
const show = (v, unit) => (unit === 'GW' ? `${v.toFixed(2)} GW` : unit === '%' ? `${v.toFixed(1)}%` : unit === '£/MWh' ? `${v < 0 ? '−' : ''}£${Math.abs(v).toFixed(0)}/MWh` : `${Math.round(v)} ${unit}`);

export class Alerts {
  /** send(alert) pushes to a phone; area is an outcode such as BS1; push limits which kinds are sent. */
  constructor({ file, send = null, area = null, push = KINDS, log = console } = {}) {
    Object.assign(this, { file, send, area, push, log });
    this.list = []; this.state = { storms: [], records: {}, seen: {} };
    if (file && existsSync(file)) {
      try { const s = JSON.parse(readFileSync(file)); this.list = s.list ?? []; this.state = { ...this.state, ...s.state }; } catch (e) { log.warn(`[alerts] starting afresh: ${e.message}`); }
    }
  }

  /** Add an alert, or refresh the one with the same id without sending it twice. */
  raise(alert, now, { again = false } = {}) {
    const i = this.list.findIndex((a) => a.id === alert.id), old = this.list[i];
    if (old && !again) { this.list[i] = { ...old, ...alert, issued: old.issued }; } else {
      if (old) this.list.splice(i, 1);
      this.list.unshift({ level: 'info', at: now, ...alert, issued: now, sent: !this.send || !this.push.includes(alert.kind) });
    }
    this.changed = true;
  }
  /** True the first time a key is seen. Keys are forgotten after a month. */
  first(key, now) { const isNew = !(key in this.state.seen); if (isNew) this.changed = true; this.state.seen[key] = now; return isNew; }

  storms(d, now) {
    const past = this.state.storms.filter((s) => s.to > now - 12 * HOUR);
    if (past.length !== this.state.storms.length) this.changed = true;
    this.state.storms = past;
    this.outlook = d.gusts && now - d.gusts.at < 12 * HOUR ? findStorms(d.gusts, now) : [];
    for (const s of this.outlook) {
      const old = past.find((p) => s.from < p.to + 6 * HOUR && s.to > p.from - 6 * HOUR), here = s.from <= now;
      const wind = d.windForecast?.series.filter((r) => r[0] >= s.from - 3 * HOUR && r[0] <= s.to + 3 * HOUR).reduce((m, r) => (r[1] > (m?.[1] ?? 0) ? r : m), null);
      const text = `Gusts up to ${s.gust} mph, strongest near ${s.place}. ${here ? `It should ease by about ${when(s.to)}` : `Expected from ${when(s.from)} to ${when(s.to)}`}.${wind ? ` Large wind farms are forecast to peak at ${(wind[1] / 1000).toFixed(1)} GW at ${when(wind[0])}.` : ''}`;
      const level = s.level > 1 ? 'serious' : 'warning';
      const id = old?.id ?? `storm-${s.from}`;
      const news = !old ? (here ? 'Stormy weather is here' : 'Storm on the way') : s.level > old.level ? 'The storm forecast has worsened' : here && !old.here ? 'The storm has arrived' : null;
      if (news) this.raise({ id, kind: 'storm', level, title: news, text, at: s.from, until: s.to }, now, { again: true });
      else { const a = this.list.find((x) => x.id === id); if (a && a.text !== text) this.raise({ id, text, until: s.to }, now); }
      const next = { id, from: Math.min(s.from, old?.from ?? s.from), to: s.to, level: Math.max(s.level, old?.level ?? 0), here: here || (old?.here ?? false) };
      if (old) Object.assign(old, next); else this.state.storms.push(next);
      if (news) this.changed = true;
    }
    for (const w of d.weatherWarnings?.active ?? []) {
      if (!/wind|snow/i.test(w.type) && w.colour === 'Yellow') continue;
      if (!this.first(`met-${w.id}-${w.colour}`, now)) continue;
      this.raise({ id: `met-${w.id}`, kind: 'storm', level: w.colour === 'Yellow' ? 'warning' : 'serious', title: `Met Office ${w.colour.toLowerCase()} warning: ${w.type}`, text: `${w.areas.join(', ')}.${w.valid ? ` Valid from ${w.valid}.` : ''}`, link: w.link, at: w.from ?? now, until: w.to ?? undefined }, now, { again: true });
    }
  }

  /** Follow one best value, starting quietly from what is already known. Returns the value it beat, if any. */
  track(key, rule, known, rows, now) {
    const { better, f } = rule, all = this.state.records;
    let s = all[key], beat = null;
    if (!known || !rows.length) return null;
    const recent = rows[0][0];
    if (!s || (key.startsWith('year') && s.at < now - 366 * DAY)) {
      s = all[key] = { value: known.value, at: known.at, upto: rows.at(-1)[0] };
      for (const r of rows) { const v = f(r); if (v !== null && better(v, s.value)) Object.assign(s, { value: v, at: r[0] }); }
      this.changed = true;
      return null;
    }
    // Something set while the server was off, too old to be news.
    if (known.at < recent && better(known.value, s.value)) { Object.assign(s, { value: known.value, at: known.at }); this.changed = true; }
    for (const r of rows) {
      if (r[0] <= s.upto) continue;
      const v = f(r);
      if (v !== null && better(v, s.value)) { beat ??= { value: s.value, at: s.at }; Object.assign(s, { value: v, at: r[0] }); }
    }
    if (rows.at(-1)[0] > s.upto) { s.upto = rows.at(-1)[0]; this.changed = true; }
    return beat;
  }

  records(store, now) {
    const { mixDay, allTime } = store.data, sets = [];
    if (store.year && mixDay) for (const r of RECORDS) sets.push([r, store.year.records.find((x) => x.name === r.name && x.value !== undefined), allTime?.records[r.name], mixDay.rows]);
    if (store.history?.complete) {
      const flat = Object.values(store.history.prices).flat().sort((a, b) => a[0] - b[0]);
      for (const r of PRICES) sets.push([r, flat.reduce((m, p) => (!m || r.better(p[1], m.value) ? { value: p[1], at: p[0] } : m), null), null, flat.filter((p) => p[0] > now - 2 * DAY)]);
    }
    for (const [rule, year, ever, rows] of sets) {
      const beatEver = this.track(`ever:${rule.name}`, rule, ever, rows, now), beatYear = this.track(`year:${rule.name}`, rule, year, rows, now);
      if (!beatEver && !beatYear) continue;
      const scope = beatEver ? 'ever' : 'year', best = this.state.records[`${scope}:${rule.name}`], [title, what] = WORDS[rule.name];
      // A record often climbs for hours: keep one alert and move it along.
      const run = this.state.runs?.[rule.name], going = run && best.at - run.at < 12 * HOUR && (run.scope === 'ever' || scope === 'year');
      const beat = going ? run.beat : beatEver ?? beatYear, inScope = going ? run.scope : scope;
      const id = going ? run.id : `record-${rule.name}-${best.at}`.replace(/ /g, '-').toLowerCase();
      (this.state.runs ??= {})[rule.name] = { id, at: best.at, beat, scope: inScope };
      this.raise({ id, kind: 'record', level: inScope === 'ever' ? 'warning' : 'info', at: best.at, title: `${title}: ${show(best.value, rule.unit)}`,
        text: `${what[0].toUpperCase()}${what.slice(1)} ${inScope === 'ever' ? 'since this data began in 2009' : 'in the past year'}, at ${clock(best.at)} on ${date(best.at)}. It beat ${show(beat.value, rule.unit)} on ${date(beat.at)}.` }, now);
    }
  }

  frequency(d, now) {
    const s = d.frequency?.series.filter((r) => r[0] > now - 15 * MIN) ?? [];
    const worst = s.reduce((m, r) => (Math.abs(r[1] - 50) > Math.abs((m?.[1] ?? 50) - 50) ? r : m), null);
    if (!worst || Math.abs(worst[1] - 50) < 0.3 || now - (this.state.frequency ?? 0) < HOUR) return;
    this.state.frequency = now;
    const low = worst[1] < 50;
    this.raise({ id: `frequency-${worst[0]}`, kind: 'frequency', level: 'serious', at: worst[0], title: `Grid frequency ${low ? 'fell' : 'rose'} to ${worst[1].toFixed(2)} Hz`, text: `At ${clock(worst[0])}. It normally stays between 49.8 and 50.2 Hz. ${low ? 'A sharp drop can mean a large power station or cable has stopped without warning.' : 'A sharp rise can mean a lot of demand, or a cable sending power abroad, has stopped without warning.'}` }, now);
  }

  notices(d, now) {
    for (const w of d.warnings?.active ?? []) {
      if (!this.first(`notice-${w.type}-${w.from}`, now)) continue;
      this.raise({ id: `notice-${w.type}-${w.from}`, kind: 'notice', level: 'warning', at: Date.parse(w.issued), title: `Control room: ${w.type.toLowerCase()}`, text: `For ${when(Date.parse(w.from))} to ${clock(Date.parse(w.to))}.${/margin/i.test(w.type) ? ' It asks the market for more spare power. It does not mean blackouts are expected.' : ''}` }, now);
    }
  }

  async cuts(store, now) {
    if (!this.area) return;
    const d = store.data;
    const cuts = [d.cutsNationalGrid, d.cutsUkpn, d.cutsNorthern, d.cutsSsen].filter(Boolean).flatMap((c) => c.cuts).filter((c) => !c.planned);
    if (!cuts.length) return;
    try { this.home ??= await store.area(this.area); } catch (err) { if (!this.warned) this.log.warn(`[alerts] cannot find ALERT_AREA ${this.area}: ${err.message}`); this.warned = true; return; }
    for (const c of cuts) {
      const far = km(this.home, c);
      if (far > 5 || !this.first(`cut-${c.source}-${c.id}`, now)) continue;
      this.raise({ id: `cut-${c.source}-${c.id}`, kind: 'cut', level: 'serious', at: now, title: `Power cut near ${this.area}`, text: `${c.source} reports a cut about ${Math.max(1, Math.round(far))} km away${c.customers ? `, affecting ${c.customers.toLocaleString('en-GB')} customers` : ''}. For your own supply, call 105.` }, now);
    }
  }

  async check(store, now = Date.now()) {
    this.changed = false;
    for (const part of [() => this.storms(store.data, now), () => this.records(store, now), () => this.frequency(store.data, now), () => this.notices(store.data, now), () => this.cuts(store, now)]) {
      try { await part(); } catch (err) { this.log.warn(`[alerts] ${err.message}`); }
    }
    for (const a of this.list.filter((x) => !x.sent)) {
      // Give up after two hours: old news is worse than none.
      if (now - a.issued > 2 * HOUR) { a.sent = true; this.changed = true; continue; }
      try { await this.send(a); a.sent = true; this.changed = true; } catch (err) { this.log.warn(`[alerts] could not reach your phone: ${err.message}`); break; }
    }
    if (this.changed) {
      this.list = this.list.slice(0, 100);
      for (const [k, t] of Object.entries(this.state.seen)) if (t < now - 31 * DAY) delete this.state.seen[k];
      await this.save();
    }
    return this.changed;
  }

  async save() {
    if (!this.file) return;
    try {
      await mkdir(dirname(this.file), { recursive: true });
      await writeFile(`${this.file}.tmp`, JSON.stringify({ list: this.list, state: this.state }));
      await rename(`${this.file}.tmp`, this.file);
    } catch (err) { this.log.warn(`[alerts] could not save: ${err.message}`); }
  }

  /** What the pages need. */
  view() { return { phone: Boolean(this.send), storms: this.outlook ?? [], list: this.list.slice(0, 20).map(({ sent, ...a }) => a) }; }
}

/** Sends alerts to a phone through ntfy (ntfy.sh or your own server). */
export function ntfy(address, { token, site, fetchImpl = fetch } = {}) {
  const url = new URL(address), topic = url.pathname.replace(/^\/+|\/+$/g, '');
  if (!/^[\w-]{1,64}$/.test(topic)) throw new Error('NTFY_URL should look like https://ntfy.sh/your-topic-name');
  const TAGS = { storm: 'dash', record: 'trophy', frequency: 'zap', notice: 'loudspeaker', cut: 'candle' };
  return async (a) => {
    const res = await fetchImpl(`${url.origin}/`, {
      method: 'POST', signal: AbortSignal.timeout(15_000),
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      // Low priority arrives without a sound, so past-year records do not wake anyone.
      body: JSON.stringify({ topic, title: a.title, message: a.text, tags: [TAGS[a.kind] ?? 'zap'], priority: { info: 2, warning: 3, serious: 4 }[a.level] ?? 3, ...(a.link ?? site ? { click: a.link ?? site } : {}) }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${url.host}`);
  };
}

/** Settings from environment variables. */
export function alertSettings(env, log = console) {
  const out = { log };
  if (env.NTFY_URL) out.send = ntfy(env.NTFY_URL, { token: env.NTFY_TOKEN, site: env.PUBLIC_URL });
  if (env.ALERT_AREA) {
    const code = env.ALERT_AREA.trim().toUpperCase().replace(/\s*\d[A-Z]{2}$/, '');
    if (/^[A-Z]{1,2}\d[A-Z\d]?$/.test(code)) out.area = code; else log.warn('[alerts] ALERT_AREA should be the first half of a postcode, like BS1');
  }
  if (env.ALERTS) {
    const want = env.ALERTS.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean), odd = want.filter((x) => !KINDS.includes(x));
    if (odd.length) log.warn(`[alerts] unknown in ALERTS: ${odd.join(', ')}. Choose from ${KINDS.join(', ')}`);
    out.push = want.filter((x) => KINDS.includes(x));
  }
  return out;
}
