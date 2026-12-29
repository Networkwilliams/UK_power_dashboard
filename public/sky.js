// Where the sun is: the shadow of night across the map, and a share-out of
// national solar output between the large solar farms.
const RAD = Math.PI / 180;

/** Sine of the sun's height above the horizon at a place and time. */
export function sunHeight(t) {
  const d = t / 86_400_000 + 2440587.5 - 2451545;
  const g = (357.529 + 0.98560028 * d) * RAD, l = (280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD, e = 23.439 * RAD;
  const dec = Math.asin(Math.sin(e) * Math.sin(l)), ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l));
  const gmst = (280.46062 + 360.98564737 * d) * RAD;
  return (lon, lat) => Math.sin(lat * RAD) * Math.sin(dec) + Math.cos(lat * RAD) * Math.cos(dec) * Math.cos(gmst + lon * RAD - ra);
}

const BOX = { w: -26, e: 20, s: 44, n: 66 }, N = 72;
const merc = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2)), back = (y) => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) / RAD;
export const CORNERS = [[BOX.w, BOX.n], [BOX.e, BOX.n], [BOX.e, BOX.s], [BOX.w, BOX.s]];
const canvas = Object.assign(document.createElement('canvas'), { width: N, height: N }), ctx = canvas.getContext('2d');
/** A small picture of light and shade; the map stretches it smoothly over the sea and land. */
export function skyImage(t) {
  const h = sunHeight(t), img = ctx.createImageData(N, N), [y0, y1] = [merc(BOX.n), merc(BOX.s)];
  for (let j = 0; j < N; j++) {
    const lat = back(y0 + ((j + 0.5) / N) * (y1 - y0));
    for (let i = 0; i < N; i++) {
      const s = h(BOX.w + ((i + 0.5) / N) * (BOX.e - BOX.w), lat), k = (j * N + i) * 4;
      // Night deepens from sunset to the end of twilight (18 degrees below); day brightens with height.
      const dark = Math.min(1, Math.max(0, -s / 0.309)), light = Math.min(1, Math.max(0, s / 0.55));
      const c = s < 0 ? [1, 3, 10, 88 * dark ** 0.7] : [150, 196, 222, 8 + 26 * light];
      img.data.set(c, k);
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL();
}

/** farms: [name, lon, lat, MW]. Splits the big farms' share of national output by size and sun. */
export function solarFarms(farms, national, fleet, t) {
  const h = sunHeight(t), up = farms.map((f) => f[3] * Math.max(0, h(f[1], f[2]))), sum = up.reduce((a, b) => a + b, 0);
  const share = national * Math.min(1, farms.reduce((a, f) => a + f[3], 0) / (fleet || 23_500));
  return farms.map((f, i) => ({ name: f[0], lon: f[1], lat: f[2], size: f[3], mw: sum ? Math.min(f[3], (share * up[i]) / sum) : 0 }));
}
