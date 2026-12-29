/** Carbon intensity as one hue, from dim (clean) to bright (dirty). Used by the map and the dashboard. */
export const RAMP = [[0, [22, 44, 62]], [80, [74, 70, 68]], [160, [142, 92, 58]], [260, [214, 128, 58]], [380, [255, 206, 140]]];
export function carbon(v) {
  let i = RAMP.findIndex((r) => r[0] > v);
  if (i < 0) return `rgb(${RAMP.at(-1)[1]})`;
  i = Math.max(1, i);
  const [a, p] = RAMP[i - 1], [b, q] = RAMP[i], u = Math.max(0, (v - a) / (b - a));
  return `rgb(${p.map((x, k) => Math.round(x + (q[k] - x) * u))})`;
}
export const gradient = `linear-gradient(90deg,${RAMP.map((r) => `rgb(${r[1]}) ${(r[0] / 380) * 100}%`)})`;
