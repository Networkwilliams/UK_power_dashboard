// Slow-building history that Elexon only serves in small pieces: a year of
// system prices (one request a day) and the wind turned down in each settled
// half hour. Saved to disk, so each piece is only ever asked for once.
import { readFileSync, existsSync } from 'node:fs';
import { mkdir, writeFile, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import { settlement } from './time.mjs';
import * as sources from './sources.mjs';

const HOUR = 3_600_000, DAY = 24 * HOUR;
const dayBefore = (now, n) => settlement(now - n * DAY).date;

export class History {
  constructor({ file, fetchers = sources, isWind, log = console, gap = 1500 } = {}) {
    Object.assign(this, { file, fetchers, isWind, log, gap });
    this.prices = {}; // date -> [[ms, £/MWh], …]
    this.wind = {}; // start of half hour, ms -> [MWh, £]
    if (file && existsSync(file)) {
      try { const s = JSON.parse(readFileSync(file)); this.prices = s.prices ?? {}; this.wind = s.wind ?? {}; } catch (e) { log.warn(`[history] starting afresh: ${e.message}`); }
    }
  }

  async save() {
    if (!this.file) return;
    await mkdir(dirname(this.file), { recursive: true });
    await writeFile(`${this.file}.tmp`, JSON.stringify({ prices: this.prices, wind: this.wind }));
    await rename(`${this.file}.tmp`, this.file);
  }

  prune(now) {
    const oldest = dayBefore(now, 366);
    for (const d of Object.keys(this.prices)) if (d < oldest) delete this.prices[d];
    for (const t of Object.keys(this.wind)) if (+t < now - 8 * DAY) delete this.wind[t];
  }

  /** Bring recent figures up to date, then fill in up to `budget` older ones. */
  async update(now = Date.now(), budget = 40) {
    const rest = () => new Promise((r) => setTimeout(r, this.gap));
    this.prune(now);
    // Today and yesterday change; anything older is settled enough to keep.
    for (const n of [0, 1]) this.prices[dayBefore(now, n)] = await this.fetchers.pricesOn(dayBefore(now, n));
    if (this.isWind) {
      const last = Math.floor(now / (HOUR / 2)) * (HOUR / 2);
      for (let t = last - HOUR; t > now - 25 * HOUR; t -= HOUR / 2) {
        if (this.wind[t] || this.stopped) continue;
        const { published, units } = await this.fetchers.bidsIn(settlement(t));
        if (published) {
          let mwh = 0, paid = 0;
          for (const [id, u] of units) if (this.isWind(id)) { mwh += u.mwh; paid += u.paid; }
          this.wind[t] = [Math.round(mwh * 10) / 10, Math.round(paid)];
        }
        await rest();
      }
    }
    await this.save();
    for (let n = 2, left = budget; n <= 365 && left > 0 && !this.stopped; n++) {
      const d = dayBefore(now, n);
      if (this.prices[d]) continue;
      this.prices[d] = await this.fetchers.pricesOn(d);
      left--;
      await rest();
    }
    await this.save();
    this.updated = now;
  }

  get complete() { return Object.keys(this.prices).length >= 365; }
}
