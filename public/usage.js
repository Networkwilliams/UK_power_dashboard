// How much electricity each city is using. Nobody publishes this live, so it is
// an estimate: each council area's share of last year's metered use, taken from
// Britain's demand at the moment being shown.

/** Every city with its estimated use in MW, share of Britain and place in the list. */
export function cityUse({ gb, cities }, demand) {
  return cities.map((c, i) => ({ ...c, share: c.gwh / gb, mw: Math.max(0, demand) * (c.gwh / gb), rank: i + 1 }));
}

/** Two figures at most, since the estimate is no better than that. */
export function roughly(mw) {
  if (mw >= 995) return `${(mw / 1000).toFixed(1)} GW`;
  return `${mw >= 100 ? Math.round(mw / 10) * 10 : Math.round(mw)} MW`;
}

export const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

/* ---------- the light bulbs ---------- */
const FONT = '600 13px "Avenir Next", Avenir, "Segoe UI", Candara, sans-serif', SCALE = 2, HEIGHT = 48;
export const BULB = '<path d="M12 1.500a7.200 7.200 0 0 0-4.300 13c.8.650 1.200 1.400 1.200 2.300h6.200c0-.9.4-1.650 1.200-2.300A7.200 7.200 0 0 0 12 1.500z"/><path d="M9.300 18.300h5.400v1.500H9.300zM10 21h4v.500a2 2 0 0 1-4 0z"/><path d="M10 9.500l1 2 1-1.500 1 1.500 1-2M12 11v5.500" fill="none" stroke="var(--bg)" stroke-width="1.100" stroke-linecap="round" stroke-linejoin="round"/>';

/** Draws and redraws one small picture per city: bulb, name and current use. */
export async function bulbs(map, colour, bg) {
  const img = new Image(48, 48);
  img.src = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="${colour}" stroke="${bg}" stroke-width=".7" paint-order="stroke">${BULB.replaceAll('var(--bg)', bg)}</svg>`)}`;
  await img.decode();
  const drawn = new Map(), pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  return (city) => {
    const id = `city-${city.id}`, use = roughly(city.mw);
    if (drawn.get(id) === use) return;
    pen.font = FONT;
    // Wide enough for any reading, so the picture can be updated in place.
    const name = pen.measureText(`${city.name} `).width, width = Math.ceil(name + pen.measureText('88.8 GW').width) + 8;
    pen.canvas.width = width * SCALE; pen.canvas.height = HEIGHT * SCALE; // also clears it
    pen.scale(SCALE, SCALE);
    const glow = pen.createRadialGradient(width / 2, 14, 2, width / 2, 14, 17);
    glow.addColorStop(0, `${colour}88`); glow.addColorStop(1, `${colour}00`);
    pen.fillStyle = glow; pen.fillRect(0, 0, width, 32);
    pen.drawImage(img, width / 2 - 12, 3, 24, 24);
    pen.font = FONT; pen.lineJoin = 'round'; pen.lineWidth = 3.5; pen.strokeStyle = bg;
    let x = (width - name - pen.measureText(use).width) / 2;
    for (const [text, ink] of [[`${city.name} `, '#e8f0f6'], [use, colour]]) {
      pen.strokeText(text, x, 42); pen.fillStyle = ink; pen.fillText(text, x, 42);
      x += pen.measureText(text).width;
    }
    const picture = pen.getImageData(0, 0, pen.canvas.width, pen.canvas.height);
    if (map.hasImage(id)) map.updateImage(id, picture); else map.addImage(id, picture, { pixelRatio: SCALE });
    drawn.set(id, use);
  };
}
