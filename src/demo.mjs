// Made-up readings for working on the interface offline: `npm run demo`.
// Every page served in this mode is labelled as sample data.
import { readFileSync } from 'node:fs';
import { settlement } from './time.mjs';

const stations = JSON.parse(readFileSync(new URL('../data/stations.json', import.meta.url)));
const manual = JSON.parse(readFileSync(new URL('../data/manual.json', import.meta.url)));
const SHUT = /Aberthaw|Cottam|Drax|Eggborough|Ferrybridge|Fiddlers|Longannet|Ratcliffe|Rugeley|Uskmouth|Cockenzie|Drakelow|Marnham|Ironbridge|Kingsnorth|Tilbury B|Bradwell|Dungeness|Hinkley Point B|Hunterston|Oldbury|Wylfa|Didcot/;
const UNIT = { WIND: 60, CCGT: 180, NUCLEAR: 480, BIOMASS: 150, NPSHYD: 25, PS: 0, OCGT: 0 };
const at = (now) => new Date(now).toISOString();
const wobble = (now, k) => Math.sin(now / 97_000 + k) * 0.03 + Math.sin(now / 23_000 + k * 2) * 0.02;

export const fuel = async (now) => ({ at: now - 300_000, values: { WIND: 11800, CCGT: 6900, OCGT: 0, NUCLEAR: 4200, BIOMASS: 1900, NPSHYD: 450, PS: -20, COAL: 0, OIL: 0, OTHER: 310, INTFR: 1500, INTELEC: 990, INTIFA2: 600, INTNED: -480, INTNEM: -300, INTNSL: 1100, INTVKL: 900, INTEW: -320, INTGRNL: -360, INTIRL: -390 } });
export const frequency = async (now) => {
  const series = Array.from({ length: 120 }, (_, i) => { const t = now - 150_000 - (119 - i) * 15_000; return [t, +(50 + wobble(t, 1)).toFixed(3)]; });
  return { at: series.at(-1)[0], series };
};
export const units = async (now) => {
  const plans = [], acceptances = [], s = settlement(now);
  const seg = { settlementDate: s.date, settlementPeriod: s.period, timeFrom: at(now - 1_800_000), timeTo: at(now + 1_800_000) };
  [...stations, ...manual].filter((x) => !SHUT.test(x.name)).forEach((x, k) => x.units.forEach((u, j) => {
    const level = Math.round((UNIT[x.fuel] ?? 0) * (0.5 + ((k * 7 + j * 3) % 10) / 10));
    plans.push({ ...seg, nationalGridBmUnit: u, levelFrom: level, levelTo: level });
    if (x.fuel === 'WIND' && x.lat > 57 && k % 3 === 0) acceptances.push({ ...seg, nationalGridBmUnit: u, levelFrom: level * 0.3, levelTo: level * 0.3, acceptanceNumber: 1 });
  }));
  return { at: now, plans, acceptances };
};
export const register = async (now) => ({ at: now, units: [] });
export const price = async (now) => ({ at: now - 3_600_000, gbpPerMWh: 61.4, niv: -20 });
const NAMES = ['North Scotland', 'South Scotland', 'North West England', 'North East England', 'Yorkshire', 'North Wales & Merseyside', 'South Wales', 'West Midlands', 'East Midlands', 'East England', 'South West England', 'South England', 'London', 'South East England', 'England', 'Scotland', 'Wales', 'GB'];
const GRAMS = [0, 4, 45, 12, 88, 60, 290, 130, 155, 110, 240, 170, 140, 95, 120, 3, 210, 108];
export const carbon = async (now) => ({ at: now - 600_000, regions: NAMES.map((name, i) => ({ id: i + 1, name, intensity: GRAMS[i], index: '', mix: { wind: 40, gas: 30 } })) });
export const solar = async (now) => ({ at: now - 900_000, mw: 2100 });
export const embeddedWind = async (now) => ({ at: now, mw: 2300, capacity: 5900 });
export const weather = async (now) => {
  const points = [];
  for (let lat = 50; lat <= 60; lat += 1.25) for (let lon = -7.5; lon <= 3; lon += 1.5) points.push({ lat, lon, speed: 6 + (lat - 50) * 0.9 + Math.sin(lon), from: 235 + lon * 4, cloud: 60 });
  return { at: now - 600_000, points };
};
export const cutsNationalGrid = async (now) => ({ at: now, cuts: [
  { id: 'SAMPLE-1', source: 'National Grid', lat: 51.13, lon: -2.97, customers: 65, planned: false, since: at(now - 7_200_000), area: 'South West' },
  { id: 'SAMPLE-2', source: 'National Grid', lat: 51.67, lon: -3.2, customers: 7, planned: false, since: at(now - 9_200_000), area: 'South Wales' } ] });
export const cutsUkpn = async (now) => ({ at: now, cuts: [{ id: 'SAMPLE-3', source: 'UK Power Networks', lat: 51.57, lon: 0.24, customers: 40, planned: true, since: at(now - 3_200_000), area: 'Harold Hill' }] });
