// One small drawing per power source, on a 24 x 24 grid. Drawn for this project.
// `currentColor` is the fuel's colour, `var(--bg)` the badge behind it.
export const GLYPHS = {
  wind: '<path d="M11.2 12h1.6l1.2 10.5h-4z"/><g class="blades"><path d="M10.9 9.6C9.9 6.6 10.3 3.5 12 .6c1.3 2.9 1.7 6 .9 9z"/><path d="M10.9 9.6C9.9 6.6 10.3 3.5 12 .6c1.3 2.9 1.7 6 .9 9z" transform="rotate(120 12 10)"/><path d="M10.9 9.6C9.9 6.6 10.3 3.5 12 .6c1.3 2.9 1.7 6 .9 9z" transform="rotate(240 12 10)"/><circle cx="12" cy="10" r="1.9"/></g>',
  gas: '<path d="M3 21V13l5 2.8V13l5 2.8V8h2.2l.4 13zM17 21l.5-13h2.5l.8 13z"/><path d="M14 5.5c0-2 2-1.3 2.2-2.7M18.7 5.5c0-2 2-1.3 2.2-2.7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  nuclear: '<path d="M4 21c2.3-4.5 2.5-8 1.5-12h7c-1 4-.8 7.5 1.5 12zM15.5 21c-1.4-2.9-2-5-2-7 .3-1.7.4-3.3.2-5h5.8c-.8 4-.6 7.5 1.5 12z"/><path d="M6.5 6.2c1-2 2.6-.6 3.3-2.2.5-1.2 2-1.3 2.7-.5M14.8 6.2c.8-1.7 2.3-.6 3-2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
  biomass: '<path d="M20.5 3.5C11 3 4.5 7 4.5 13.5c0 1.7.5 3.2 1.4 4.3C8 13.5 11 10.5 15 8.7c-3.5 2.7-6 6-7.4 10.6 1 .5 2 .7 3.1.7 7 0 10-7 9.8-16.5z"/><path d="M6.7 17.5 5 21.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  solar: '<circle cx="17.5" cy="5.5" r="3"/><path d="M5.5 10h13l3 11h-19z"/><path d="M12 10v11M8.6 10 7.3 21M15.4 10l1.3 11M4.3 15.3h15.4" stroke="var(--bg)" stroke-width="1.2"/>',
  hydro: '<path d="M12 2c3.6 4.3 5.5 7.2 5.5 9.6a5.5 5.5 0 0 1-11 0C6.5 9.2 8.4 6.3 12 2z"/><path d="M2.5 20.5c1.6-1.5 3.2-1.5 4.750 0s3.150 1.5 4.750 0 3.2-1.5 4.750 0 3.150 1.5 4.750 0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',
  storage: '<path d="M9 2.5h6V5h2.5A1.5 1.5 0 0 1 19 6.5v14a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20.5v-14A1.5 1.5 0 0 1 6.5 5H9z"/><path d="M13.2 7.5 8.5 14.3h3l-.8 5 4.8-7h-3z" fill="var(--bg)"/>',
  imports: '<path d="M7.5 2.5h2V8h5V2.5h2V8H18v3.5a6 6 0 0 1-5 5.9V22h-2v-4.6a6 6 0 0 1-5-5.9V8h1.5z"/>',
  other: '<path d="M14 2 4.5 13.5H11L9.5 22 19.5 10H13z"/>',
};

/** Inline icon for the panel and popups. */
export const icon = (fuel) => `<svg class="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${GLYPHS[fuel] ?? GLYPHS.other}</svg>`;

const SIZE = 64; // drawn at twice the size shown, for sharp screens
const badge = (fuel, colour, bg, only = '') => `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 32 32">
  ${only ? '' : `<circle cx="16" cy="16" r="14.6" fill="${bg}" stroke="${colour}" stroke-width="1.6"/>`}
  <g transform="translate(5 4.6) scale(.917)" fill="${colour}" color="${colour}">${GLYPHS[fuel].replaceAll('var(--bg)', bg)}</g></svg>`;
const raster = async (svg) => {
  const img = new Image(SIZE, SIZE);
  img.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  await img.decode();
  return img;
};

/**
 * Register a round badge per fuel as `icon-<fuel>`. The turbine turns, at a
 * speed set by `pace()` (0 to 1), and stands still when `still()` is true.
 */
export async function addIcons(map, colours, bg, { pace, still }) {
  await Promise.all(Object.keys(GLYPHS).filter((f) => f !== 'wind').map(async (f) => {
    const c = Object.assign(document.createElement('canvas'), { width: SIZE, height: SIZE }).getContext('2d');
    c.drawImage(await raster(badge(f, colours[f], bg)), 0, 0);
    map.addImage(`icon-${f}`, c.getImageData(0, 0, SIZE, SIZE), { pixelRatio: 2 });
  }));
  // The same badges, faded, for stations that are not generating. No turning blades here.
  await Promise.all(Object.keys(GLYPHS).map(async (f) => {
    const c = Object.assign(document.createElement('canvas'), { width: SIZE, height: SIZE }).getContext('2d');
    c.globalAlpha = 0.5;
    c.drawImage(await raster(badge(f, colours[f], bg)), 0, 0);
    map.addImage(`off-${f}`, c.getImageData(0, 0, SIZE, SIZE), { pixelRatio: 2 });
  }));
  const [mast, blades] = GLYPHS.wind.split('<g class="blades">');
  const part = (inner, bare) => raster(badge('wind', colours.wind, bg, bare).replace(GLYPHS.wind, inner));
  const [base, rotor] = await Promise.all([part(mast), part(blades.replace(/<\/g>$/, ''), 'bare')]);
  const ctx = Object.assign(document.createElement('canvas'), { width: SIZE, height: SIZE }).getContext('2d', { willReadFrequently: true });
  // The hub, (12, 10) on the 24 grid, in badge pixels.
  const hub = [(5 + 12 * 0.917) * 2, (4.6 + 10 * 0.917) * 2];
  let angle = 0, last = 0;
  const paint = () => {
    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.drawImage(base, 0, 0);
    ctx.save();
    ctx.translate(...hub); ctx.rotate(angle); ctx.translate(-hub[0], -hub[1]);
    ctx.drawImage(rotor, 0, 0);
    ctx.restore();
    return ctx.getImageData(0, 0, SIZE, SIZE).data;
  };
  const turbine = {
    width: SIZE, height: SIZE, data: paint(),
    render() {
      const now = performance.now();
      if (still() || now - last < 45) return false;
      angle += Math.min(0.2, (now - last) / 1000) * (0.5 + pace() * 3);
      last = now;
      this.data = paint();
      return true;
    },
  };
  map.addImage('icon-wind', turbine, { pixelRatio: 2 });
  // About 20 frames a second is plenty for a turning blade.
  setInterval(() => { if (!still() && !document.hidden) map.triggerRepaint(); }, 50);
}
