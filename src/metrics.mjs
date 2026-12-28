// Prometheus text format, so Grafana can chart the grid over time.
const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');

export function metrics(snap, status) {
  const out = [];
  const gauge = (name, help, rows) => {
    const good = rows.filter(([, v]) => Number.isFinite(v));
    if (!good.length) return;
    out.push(`# HELP ${name} ${help}`, `# TYPE ${name} gauge`);
    for (const [labels, v] of good) {
      const l = Object.entries(labels).map(([k, x]) => `${k}="${esc(x)}"`).join(',');
      out.push(`${name}${l ? `{${l}}` : ''} ${v}`);
    }
  };
  const n = snap.national;
  if (n) {
    gauge('gbgrid_generation_megawatts', 'Generation by fuel, including embedded solar and wind estimates.', Object.entries(n.mix).map(([fuel, v]) => [{ fuel }, v]));
    gauge('gbgrid_demand_megawatts', 'Estimated national demand.', [[{}, n.demand]]);
    gauge('gbgrid_interconnector_megawatts', 'Flow on each cable abroad; positive is import.', snap.interconnectors.map((c) => [{ name: c.name, country: c.country }, c.mw]));
  }
  gauge('gbgrid_frequency_hertz', 'Latest published system frequency.', [[{}, snap.frequency?.hz]]);
  gauge('gbgrid_system_price_gbp_per_mwh', 'Latest settled system price.', [[{}, snap.price?.gbpPerMWh]]);
  gauge('gbgrid_carbon_intensity_grams', 'Forecast carbon intensity, gCO2 per kWh.', (snap.carbon?.regions ?? []).map((r) => [{ region: r.name }, r.intensity]));
  gauge('gbgrid_wind_turned_down_megawatts', 'Wind held below plan by NESO instructions.', [[{}, snap.stations?.turnedDownWind]]);
  gauge('gbgrid_station_megawatts', 'Derived station output.', (snap.stations?.list ?? []).map((s) => [{ station: s.name, id: s.id, fuel: s.fuel }, s.mw]));
  gauge('gbgrid_unplaced_megawatts', 'Output from units with no known location.', [[{}, snap.stations?.unplacedMw]]);
  gauge('gbgrid_feed_age_seconds', 'Age of the newest reading from each feed.', status.feeds.map((f) => [{ feed: f.name }, f.ageSeconds ?? NaN]));
  gauge('gbgrid_feed_up', '1 when the feed is fresh.', status.feeds.map((f) => [{ feed: f.name }, f.status === 'ok' ? 1 : 0]));
  return out.join('\n') + '\n';
}
