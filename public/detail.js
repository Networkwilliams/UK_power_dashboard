// Streets, buildings and place names once you zoom in. They come from
// OpenFreeMap, which draws on OpenStreetMap like the power lines here. Nothing
// is requested from it until the first time the map is close enough to need it.
const TILES = 'https://tiles.openfreemap.org';
const START = 8.5; // zoom at which detail begins to appear

const is = (...names) => ['in', ['get', 'class'], ['literal', names]];
const zoom = (...stops) => ['interpolate', ['linear'], ['zoom'], ...stops];
const wide = (...stops) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops];
const NAME = ['coalesce', ['get', 'name:en'], ['get', 'name']];
const road = (id, classes, minzoom, colour, ...width) => ({ id, type: 'line', 'source-layer': 'transportation', minzoom, filter: is(...classes), layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': colour, 'line-width': wide(...width), 'line-opacity': zoom(minzoom, 0, minzoom + 1, 1) } });
const label = (id, layer, minzoom, filter, size, colour, layout = {}) => ({ id, type: 'symbol', 'source-layer': layer, minzoom, ...(filter ? { filter } : {}), layout: { 'text-field': NAME, 'text-font': ['Noto Sans Regular'], 'text-size': size, 'text-max-width': 8, ...layout }, paint: { 'text-color': colour, 'text-halo-color': '#0a121c', 'text-halo-width': 1.4, 'text-opacity': zoom(minzoom, 0, minzoom + 0.5, 1) } });

const ground = [
  { id: 'd-town', type: 'fill', 'source-layer': 'landuse', filter: is('residential', 'suburb', 'neighbourhood'), paint: { 'fill-color': '#1a2634', 'fill-opacity': zoom(START, 0, 10, 0.8) } },
  { id: 'd-works', type: 'fill', 'source-layer': 'landuse', filter: is('industrial', 'commercial', 'retail', 'railway', 'quarry'), paint: { 'fill-color': '#232c3c', 'fill-opacity': zoom(START, 0, 10.5, 0.9) } },
  { id: 'd-green', type: 'fill', 'source-layer': 'landcover', filter: is('wood', 'grass', 'wetland'), paint: { 'fill-color': ['match', ['get', 'class'], 'wood', '#152a24', '#14231f'], 'fill-opacity': zoom(START, 0, 10.5, 0.85) } },
  { id: 'd-water', type: 'fill', 'source-layer': 'water', filter: ['!=', ['get', 'brunnel'], 'tunnel'], paint: { 'fill-color': '#0b2536', 'fill-opacity': zoom(START, 0, 10, 1) } },
  { id: 'd-river', type: 'line', 'source-layer': 'waterway', minzoom: 9, paint: { 'line-color': '#15394f', 'line-width': wide(9, 0.6, 16, 5), 'line-opacity': zoom(9, 0, 10, 1) } },
  { id: 'd-runway', type: 'line', 'source-layer': 'aeroway', minzoom: 10, filter: is('runway', 'taxiway'), paint: { 'line-color': '#33425a', 'line-width': wide(10, 1, 16, 26) } },
  { id: 'd-building', type: 'fill', 'source-layer': 'building', minzoom: 13, paint: { 'fill-color': '#2b3a4d', 'fill-outline-color': '#46596f', 'fill-opacity': zoom(13, 0, 14, 1) } },
  road('d-path', ['path', 'track'], 14, '#2c3b4c', 14, 0.6, 16, 1.6),
  road('d-minor', ['minor', 'service'], 12, '#34455a', 12, 0.4, 14, 2, 16, 8),
  road('d-road', ['secondary', 'tertiary'], 10, '#40546c', 10, 0.5, 14, 4, 16, 12),
  road('d-main', ['primary', 'trunk'], START, '#4c627c', 8, 0.5, 11, 1.6, 14, 5.5, 16, 15),
  road('d-motorway', ['motorway'], START, '#5f789a', 8, 0.8, 11, 2.2, 14, 7, 16, 18),
  { id: 'd-rail', type: 'line', 'source-layer': 'transportation', minzoom: 10.5, filter: is('rail'), paint: { 'line-color': '#5b6472', 'line-width': wide(10, 0.6, 16, 2.4), 'line-dasharray': [4, 3] } },
];
const names = [
  label('d-road-name', 'transportation_name', 13, null, 11.5, '#a4b4c4', { 'symbol-placement': 'line', 'text-rotation-alignment': 'map' }),
  label('d-water-name', 'water_name', 10, null, 12, '#6fa3bd'),
  label('d-small', 'place', 12, is('hamlet', 'suburb', 'neighbourhood', 'quarter'), 11.5, '#9fb0bf'),
  label('d-village', 'place', 10.5, is('village'), 12, '#afbfcc'),
  label('d-place', 'place', START, is('city', 'town'), ['match', ['get', 'class'], 'city', 16, 13], '#d5e0e8', { 'symbol-sort-key': ['get', 'rank'] }),
];

/** Returns { set(on) }. Detail is on unless switched off. */
export function setupDetail(map) {
  let on = true, added = false, ready = false;
  const sea = map.getPaintProperty('sea', 'background-color'), land = '#131d29';
  // The built-in coastline is drawn for the whole country and is too rough up close.
  const coarse = { land: ['fill-opacity', 1], coast: ['line-opacity', 1], surf: ['line-opacity', 0.34], shelf: ['fill-opacity', map.getPaintProperty('shelf', 'fill-opacity')], deep: ['fill-opacity', 0.82], 'depth-lines': ['line-opacity', 0.42] };
  const layers = [...ground, ...names];

  function dress() {
    const use = on && ready;
    for (const [id, [prop, was]] of Object.entries(coarse)) map.setPaintProperty(id, prop, use ? zoom(9.5, was, 11, 0) : was);
    // Close in, the tiles paint the water, so whatever they leave bare is land.
    map.setPaintProperty('sea', 'background-color', use ? zoom(10, sea, 11, land) : sea);
    for (const l of layers) if (map.getLayer(l.id)) map.setLayoutProperty(l.id, 'visibility', on ? 'visible' : 'none');
    mark();
  }
  const mark = () => document.body.classList.toggle('close-in', on && ready && map.getZoom() >= 9);

  function add() {
    added = true;
    map.setGlyphs(`${TILES}/fonts/{fontstack}/{range}.pbf`);
    map.addSource('detail', { type: 'vector', url: `${TILES}/planet` });
    for (const l of ground) map.addLayer({ ...l, minzoom: l.minzoom ?? START, source: 'detail' }, 'sky');
    for (const l of names) map.addLayer({ ...l, source: 'detail' }, 'halo');
    const loaded = (e) => {
      // Wait for a real tile, so the plain map stays as it was if the service cannot be reached.
      if (e.sourceId !== 'detail' || !e.tile || ready) return;
      ready = true; map.off('sourcedata', loaded); dress();
    };
    map.on('sourcedata', loaded);
  }
  const look = () => { if (on && !added && map.getZoom() >= START - 0.3) add(); mark(); };
  map.on('zoom', look);
  look();
  return { set(want) { on = want; look(); if (added) dress(); } };
}

/** A link that opens a place in Google Maps, seen from above. */
export const googleMaps = (lat, lon, z) => `https://www.google.com/maps/@?api=1&map_action=map&center=${lat.toFixed(5)}%2C${lon.toFixed(5)}&zoom=${Math.round(Math.min(20, z))}&basemap=satellite`;
