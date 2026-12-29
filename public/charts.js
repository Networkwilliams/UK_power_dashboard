// Small SVG charts drawn by hand: no library. Each takes a container and
// redraws to fit it. Pointer or arrow keys read out the values.
const css = getComputedStyle(document.documentElement);
export const token = (name) => css.getPropertyValue(`--${name}`).trim();
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const tip = document.getElementById('tip');

const nice = (max, n = 4) => { const raw = max / n || 1, p = 10 ** Math.floor(Math.log10(raw)), m = raw / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p; };
/** Round tick values covering lo..hi. */
export function ticks(lo, hi, n = 4) {
  const s = nice(hi - lo, n), out = [];
  for (let v = Math.ceil(lo / s - 1e-9) * s; v <= hi + s * 1e-6; v += s) out.push(+v.toFixed(6));
  return out;
}

/** Show the tooltip near a point and keep it on screen. */
export function showTip(html, x, y) {
  tip.innerHTML = html; tip.hidden = false;
  const r = tip.getBoundingClientRect();
  tip.style.transform = `translate(${Math.min(innerWidth - r.width - 8, Math.max(8, x + 16 + r.width > innerWidth ? x - r.width - 16 : x + 16))}px, ${Math.min(innerHeight - r.height - 8, Math.max(8, y - r.height / 2))}px)`;
}
export const hideTip = () => { tip.hidden = true; };

/** Wire up reading: `count` positions, `at(i)` gives { x, html }, `find(px)` the nearest index. */
export function readable(el, { count, find, at, label }) {
  el.tabIndex = 0; el.setAttribute('role', 'img'); el.setAttribute('aria-label', `${label}. Arrow keys read each value.`);
  let i = -1;
  const show = (k, cx, cy) => {
    i = Math.min(count - 1, Math.max(0, k));
    const r = el.getBoundingClientRect(), p = at(i), mark = el.querySelector('.mark');
    if (mark) { mark.setAttribute('x1', p.x); mark.setAttribute('x2', p.x); mark.style.display = ''; }
    showTip(p.html, cx ?? r.left + p.x, cy ?? r.top + r.height / 3);
  };
  const hide = () => { hideTip(); const m = el.querySelector('.mark'); if (m) m.style.display = 'none'; };
  el.onpointermove = (e) => { const r = el.getBoundingClientRect(); const k = find(e.clientX - r.left, e.clientY - r.top); if (k === null) hide(); else show(k, e.clientX, e.clientY); };
  el.onpointerleave = el.onblur = hide;
  el.onkeydown = (e) => {
    const d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (d) { e.preventDefault(); show(i < 0 ? (d > 0 ? 0 : count - 1) : i + d); } else if (e.key === 'Escape') hide();
  };
}

const L = 44, R = 14, T = 12, B = 24;
const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
export const clock = (t) => time.format(t);
export const dayName = (t, o = { weekday: 'short', day: 'numeric', month: 'short' }) => new Date(t).toLocaleDateString('en-GB', { ...o, timeZone: 'Europe/London' });

function axes({ w, h, x0, x1, lo, hi, fmt = String, right = R }) {
  const x = (t) => L + ((t - x0) / (x1 - x0 || 1)) * (w - L - right), y = (v) => T + (1 - (v - lo) / (hi - lo || 1)) * (h - T - B);
  let g = '';
  for (const v of ticks(lo, hi)) g += `<line class="grid" x1="${L}" x2="${w - right}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${fmt(v)}</text>`;
  const span = x1 - x0, H = 3_600_000, D = 24 * H;
  if (span <= 3.2 * D) {
    const step = (span > 1.6 * D ? 12 : w < 480 ? 6 : 3) * H;
    for (let t = Math.ceil(x0 / step) * step; t <= x1; t += step) if (x(t) < w - right - 12 && x(t) > L + 12) g += `<text x="${x(t)}" y="${h - 6}" text-anchor="middle">${clock(t) === '00:00' ? dayName(t, { weekday: 'short' }) : clock(t)}</text>`;
  } else if (span <= 45 * D) {
    for (let t = Math.ceil(x0 / D) * D, k = 0; t <= x1; t += D, k++) if (k % 5 === 0 && x(t) < w - right - 18) g += `<text x="${Math.max(L + 14, x(t))}" y="${h - 6}" text-anchor="middle">${dayName(t, { day: 'numeric', month: 'short' })}</text>`;
  } else {
    const d = new Date(x0); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + 1);
    for (let k = 0; d.getTime() < x1; d.setUTCMonth(d.getUTCMonth() + 1), k++) if ((w > 560 || k % 2 === 0) && x(+d) < w - right - 14) g += `<text x="${x(+d)}" y="${h - 6}" text-anchor="middle">${d.toLocaleDateString('en-GB', { month: 'short' })}</text>`;
  }
  return { x, y, g };
}
const poly = (pts) => pts.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join(' ');
const nearest = (list, x, px) => { let a = 0, b = list.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (x(list[m]) < px) a = m; else b = m; } return Math.abs(x(list[a]) - px) < Math.abs(x(list[b]) - px) ? a : b; };

/** Stacked areas. rows: [t, v1, v2…]; keys and colours in stacking order. */
export function stacked(el, { rows, colours, h = 340, fmt, read, label, ends }) {
  const w = el.clientWidth, right = ends && w > 560 ? 92 : R, top = Math.max(...rows.map((r) => r.slice(1).reduce((a, b) => a + b, 0)));
  const { x, y, g } = axes({ w, h, x0: rows[0][0], x1: rows.at(-1)[0], lo: 0, hi: top * 1.04, fmt, right });
  const base = rows.map(() => 0);
  let areas = '', names = '', lastY = Infinity;
  colours.forEach((c, k) => {
    const lower = rows.map((r, i) => [x(r[0]), y(base[i])]);
    rows.forEach((r, i) => { base[i] += r[k + 1]; });
    const upper = rows.map((r, i) => [x(r[0]), y(base[i])]);
    areas += `<polygon points="${poly(upper)} ${poly(lower.reverse())}" fill="${c}" fill-opacity="0.88" stroke="${token('paper')}" stroke-width="1"/>`;
    const thick = lower[0][1] - upper.at(-1)[1], mid = (lower[0][1] + upper.at(-1)[1]) / 2;
    if (right > R && thick > 13 && lastY - mid > 15) { names += `<text class="strong" x="${w - right + 9}" y="${mid + 4}">${ends[k]}</text>`; lastY = mid; }
  });
  el.innerHTML = `<svg viewBox="0 0 ${w} ${h}" height="${h}">${g}${areas}${names}<line class="mark" y1="${T}" y2="${h - B}" stroke="#fff" stroke-opacity=".7" style="display:none"/></svg>`;
  const ts = rows.map((r) => r[0]);
  readable(el, { count: rows.length, label, find: (px) => nearest(ts, x, px), at: (i) => ({ x: x(ts[i]), html: read(rows[i]) }) });
}

/** Lines on one axis. series: [{ pts:[t,v], colour, dash, fill }], band: [t,lo,hi], refs: [{ v, text }], shade: [t0,t1,text]. */
export function lines(el, { series = [], band, bandColour, refs = [], shade, h = 250, lo, hi, fmt, read, label }) {
  const w = el.clientWidth, all = series.flatMap((s) => s.pts), src = band ?? all;
  const vs = [...all.map((p) => p[1]), ...(band && lo === undefined ? band.flatMap((b) => [b[1], b[2]]) : [])];
  const min = lo ?? Math.min(0, ...vs), max = hi ?? Math.max(...vs) * 1.06;
  const { x, y, g } = axes({ w, h, x0: Math.min(...src.map((p) => p[0]), ...all.map((p) => p[0])), x1: Math.max(...src.map((p) => p[0]), ...all.map((p) => p[0])), lo: min, hi: max, fmt });
  const cut = (v) => y(Math.min(max, Math.max(min, v)));
  let s = '';
  if (shade) s += `<rect x="${x(shade[0])}" y="${T}" width="${Math.max(2, x(shade[1]) - x(shade[0]))}" height="${h - T - B}" fill="${shade[3] ?? '#fff'}" fill-opacity=".1"/><text class="strong" x="${Math.min(w - R - 60, Math.max(L + 60, x((shade[0] + shade[1]) / 2)))}" y="${T + 14}" text-anchor="middle">${shade[2]}</text>`;
  if (band) s += `<polygon points="${poly(band.map((b) => [x(b[0]), cut(b[2])]))} ${poly([...band].reverse().map((b) => [x(b[0]), cut(b[1])]))}" fill="${bandColour}" fill-opacity=".34"/>`;
  for (const r of refs) s += `<line x1="${L}" x2="${w - R}" y1="${y(r.v)}" y2="${y(r.v)}" stroke="${r.colour ?? '#7d95a6'}" stroke-dasharray="${r.solid ? '' : '3 4'}"/>${r.text ? `<text x="${w - R}" y="${y(r.v) - 5}" text-anchor="end">${r.text}</text>` : ''}`;
  for (const p of series) {
    const q = p.pts.map((a) => [x(a[0]), cut(a[1])]);
    if (p.fill && q.length) s += `<polygon points="${q[0][0]},${y(min)} ${poly(q)} ${q.at(-1)[0]},${y(min)}" fill="${p.colour}" fill-opacity=".16"/>`;
    s += `<polyline points="${poly(q)}" fill="none" stroke="${p.colour}" stroke-width="${p.width ?? 2}" stroke-linejoin="round" stroke-dasharray="${p.dash ? '5 4' : ''}"/>`;
  }
  el.innerHTML = `<svg viewBox="0 0 ${w} ${h}" height="${h}">${g}${s}<line class="mark" y1="${T}" y2="${h - B}" stroke="#fff" stroke-opacity=".6" style="display:none"/></svg>`;
  const ts = [...new Set(src.map((p) => p[0]))].sort((a, b) => a - b);
  readable(el, { count: ts.length, label, find: (px) => nearest(ts, x, px), at: (i) => ({ x: x(ts[i]), html: read(ts[i], i) }) });
}

/** One stacked column a day, to be looked at rather than read out. rows: [name under the column, v1, v2…] */
export function columns(el, { rows, colours, ends, h = 340, fmt, label, gap = 6 }) {
  const w = el.clientWidth, right = ends ? 78 : R, top = Math.max(...rows.map((r) => r.slice(1).reduce((a, b) => a + b, 0))) * 1.04, bw = (w - L - right) / rows.length, y = (v) => T + (1 - v / top) * (h - T - B);
  let s = '', lastY = Infinity;
  for (const v of ticks(0, top)) s += `<line class="grid" x1="${L}" x2="${w - right}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${fmt(v)}</text>`;
  rows.forEach(([name, ...vs], i) => {
    let base = 0;
    const x = L + i * bw + gap / 2;
    vs.forEach((v, k) => {
      const a = y(base + v), hh = y(base) - a;
      if (hh > 0.4) s += `<rect x="${x}" y="${a}" width="${bw - gap}" height="${Math.max(0.4, hh - 1.2)}" rx="1.5" fill="${colours[k]}"/>`;
      if (ends && i === rows.length - 1 && hh > 13 && lastY - (a + hh / 2) > 15) { lastY = a + hh / 2; s += `<text class="strong" x="${w - right + 8}" y="${lastY + 4}">${ends[k]}</text>`; }
      base += v;
    });
    if (name) s += `<text x="${x + (bw - gap) / 2}" y="${h - 6}" text-anchor="middle">${name}</text>`;
  });
  el.setAttribute('role', 'img'); el.setAttribute('aria-label', label);
  el.innerHTML = `<svg viewBox="0 0 ${w} ${h}" height="${h}">${s}</svg>`;
}

/** Upright bars. items: [{ value, colour, name }] */
export function bars(el, { items, h = 230, fmt, read, label, every = 1, gap = 2, left = L, bare }) {
  const w = el.clientWidth, l = bare ? 0 : left, top = Math.max(...items.map((i) => i.value), 1e-9) * 1.08, bw = (w - l - (bare ? 0 : R)) / items.length;
  const t = bare ? 16 : T, b = bare ? 18 : B, y = (v) => t + (1 - v / top) * (h - t - b);
  let s = '';
  if (!bare) for (const v of ticks(0, top)) s += `<line class="grid" x1="${l}" x2="${w - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${l - 8}" y="${y(v) + 4}" text-anchor="end">${fmt(v)}</text>`;
  items.forEach((it, i) => {
    const a = l + i * bw + gap / 2, c = Math.max(0.6, bw - gap), hh = Math.max(0, y(0) - y(it.value)), rad = Math.min(4, c / 2, hh);
    s += `<path d="M${a},${y(0)}v${-(hh - rad)}q0,${-rad} ${rad},${-rad}h${c - 2 * rad}q${rad},0 ${rad},${rad}v${hh - rad}z" fill="${it.colour}" fill-opacity="${it.faint ? 0.5 : 1}"/>`;
    if (it.mark) s += `<text class="strong" x="${a + c / 2}" y="${y(it.value) - 4}" text-anchor="middle">${it.mark}</text>`;
    if (i % every === 0 && it.tick) s += `<text x="${a + c / 2}" y="${h - 5}" text-anchor="middle">${it.tick}</text>`;
  });
  el.innerHTML = `<svg viewBox="0 0 ${w} ${h}" height="${h}">${s}</svg>`;
  readable(el, { count: items.length, label, find: (px) => Math.min(items.length - 1, Math.max(0, Math.floor((px - l) / bw))), at: (i) => ({ x: l + (i + 0.5) * bw, html: read(items[i]) }) });
}

/** Sideways bars with the name on the left and the value at the end. Two-sided when any `from` is set. */
export function sideways(el, { items, row = 25, max, two, read, label }) {
  const w = el.clientWidth, name = Math.min(w * 0.5, Math.max(...items.map((i) => i.name.length)) * 7.1 + 12), end = Math.max(...items.map((i) => String(i.text).length)) * 7.4 + 12, h = items.length * row + (two ? 22 : 4), top = two ? 22 : 0;
  const mid = two ? name + (w - name - end) / 2 : name, k = (two ? (w - name - end) / 2 : w - name - end) / max;
  let s = two ? `<text x="${mid - 8}" y="13" text-anchor="end">← exporting</text><text x="${mid + 8}" y="13">importing →</text><line x1="${mid}" x2="${mid}" y1="${top}" y2="${h}" stroke="#7d95a6"/>` : '';
  items.forEach((it, i) => {
    const y = top + i * row + 5, hh = row - 10, len = Math.abs(it.value) * k, a = it.value < 0 ? mid - len : mid;
    if (it.limit) s += `<rect x="${two ? mid - it.limit * k : mid}" y="${y}" width="${it.limit * k * (two ? 2 : 1)}" height="${hh}" fill="#fff" fill-opacity=".07" rx="3"/>`;
    s += `<text class="strong" x="0" y="${y + hh - 3}">${esc(it.name)}</text><rect x="${a}" y="${y}" width="${Math.max(1, len)}" height="${hh}" rx="${Math.min(3, len / 2)}" fill="${it.colour}"/><text class="strong" x="${w}" y="${y + hh - 3}" text-anchor="end">${esc(it.text)}</text>`;
  });
  el.innerHTML = `<svg viewBox="0 0 ${w} ${h}" height="${h}">${s}</svg>`;
  readable(el, { count: items.length, label, find: (_, py) => { const i = Math.floor((py - top) / row); return i >= 0 && i < items.length ? i : null; }, at: (i) => ({ x: mid, html: read(items[i]) }) });
}

/** One column a day, one cell a half hour. rows: [day, [48 values]] */
export function heat(el, { rows, colour, h = 230, read, label }) {
  const w = el.clientWidth, d = devicePixelRatio || 1, cw = (w - L) / rows.length, ch = (h - B - 4) / 48;
  el.innerHTML = `<canvas style="height:${h}px"></canvas>`;
  const c = el.firstChild, g = c.getContext('2d');
  c.width = w * d; c.height = h * d; g.scale(d, d);
  rows.forEach(([, line], i) => line.forEach((v, k) => { if (v === null) return; g.fillStyle = colour(v); g.fillRect(L + i * cw, 4 + k * ch, cw + 0.6, ch + 0.6); }));
  g.fillStyle = token('quiet'); g.font = '12px "Avenir Next", "Segoe UI", sans-serif'; g.textAlign = 'right';
  ['00:00', '06:00', '12:00', '18:00'].forEach((t, i) => g.fillText(t, L - 8, 4 + i * 12 * ch + 11));
  g.textAlign = 'left';
  rows.forEach(([day], i) => { if (day.endsWith('-01') && (w > 560 || +day.slice(5, 7) % 3 === 1) && L + i * cw < w - 24) g.fillText(new Date(day).toLocaleDateString('en-GB', { month: 'short' }), L + i * cw, h - 5); });
  readable(el, {
    count: rows.length * 48, label,
    find: (px, py) => { const i = Math.floor((px - L) / cw), k = Math.floor((py - 4) / ch); if (i < 0 || i >= rows.length || k < 0 || k > 47) return null; return i * 48 + k; },
    at: (n) => { const i = Math.floor(n / 48), k = n % 48; return { x: L + (i + 0.5) * cw, html: read(rows[i], k) }; },
  });
}
