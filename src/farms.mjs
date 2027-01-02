// The list of large solar farms, and where wind farms, batteries and biomass plants
// are, from the government's planning database. A new
// edition comes out every quarter, so the server looks for one each week.
import { getJson } from './http.mjs';
import { fromOsgb } from './regions.mjs';

const PAGE = 'https://www.gov.uk/api/content/government/publications/renewable-energy-planning-database-quarterly-extract';

/** Rows of a CSV file as arrays; copes with quoted commas, quotes and line breaks. */
export function parseCsv(text) {
  const rows = []; let row = [], cell = '', quoted = false;
  for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const KIND = { 'Wind Onshore': 'WIND', 'Wind Offshore': 'WIND', 'Solar Photovoltaics': 'SOLAR', Battery: 'BATTERY', 'Biomass (dedicated)': 'BIOMASS', 'EfW Incineration': 'BIOMASS' };

/** Every site of 5 MW and up in Great Britain, built or being built: { name, fuel, lon, lat, size, working }. */
function readSites(csv) {
  const [head, ...rows] = parseCsv(csv), names = head.map((h) => h.trim());
  const need = ['Site Name', 'Technology Type', 'Installed Capacity (MWelec)', 'Development Status (short)', 'Country', 'X-coordinate', 'Y-coordinate'];
  const [name, tech, mw, state, country, x, y] = need.map((k) => { const i = names.indexOf(k); if (i < 0) throw new Error(`the planning database has no "${k}" column`); return i; });
  const num = (s) => { const t = (s ?? '').replace(/[\s,]/g, ''); return t ? Number(t) : NaN; };
  const out = [];
  for (const r of rows) {
    const fuel = KIND[r[tech]?.trim()], stage = r[state]?.trim();
    if (!fuel || !['Operational', 'Under Construction'].includes(stage) || r[country]?.trim() === 'Northern Ireland') continue;
    const size = num(r[mw]), E = num(r[x]), N = num(r[y]);
    if (!(size >= 5) || !(E > 0) || !(N > 0)) continue;
    const [lon, lat] = fromOsgb(E, N);
    if (lon > -8.7 && lon < 4 && lat > 49.8 && lat < 61) out.push({ name: r[name].replace(/\s+/g, ' ').trim(), fuel, lon: +lon.toFixed(3), lat: +lat.toFixed(3), size, working: stage === 'Operational' });
  }
  return out;
}

/** Working solar farms, as [name, lon, lat, MW]. */
export const toFarms = (csv) => readSites(csv).filter((s) => s.working && s.fuel === 'SOLAR').map((s) => [s.name, s.lon, s.lat, s.size]);
/** Everything a trading unit's name could be matched to, as [name, fuel, lon, lat]. */
export const toSites = (csv) => readSites(csv).map((s) => [s.name, s.fuel, s.lon, s.lat]);

/** The newest edition, or null when `have` (a file address) is already it. */
export async function downloadFarms({ have, least = 600, get = getJson } = {}) {
  const page = await get(PAGE);
  const file = (page.details?.attachments ?? []).find((a) => a.content_type === 'text/csv' || /\.csv$/i.test(a.url ?? ''));
  if (!file) throw new Error('the planning database page has no CSV file');
  if (file.url === have) return null;
  const bytes = await get(file.url, { timeout: 120_000, as: 'arrayBuffer' });
  let csv;
  try { csv = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { csv = new TextDecoder('windows-1252').decode(bytes); }
  const farms = toFarms(csv);
  // Far fewer than before means the file changed shape, not that farms closed.
  if (farms.length < least) throw new Error(`the new list has only ${farms.length} solar farms`);
  return { url: file.url, release: file.title?.match(/([A-Z][a-z]+ \d{4})/)?.[1] ?? 'latest', farms, sites: toSites(csv) };
}
