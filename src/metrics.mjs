// Prometheus text format, so Grafana can chart the grid over time.
const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');

export function metrics(snap, status, extra = {}) {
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
  gauge('gbgrid_station_megawatts', 'Derived station output.', (snap.stations?.list ?? []).filter((s) => !s.unmetered).map((s) => [{ station: s.name, id: s.id, fuel: s.fuel }, s.mw]));
  gauge('gbgrid_unplaced_megawatts', 'Output from units with no known location.', [[{}, snap.stations?.unplacedMw]]);
  gauge('gbgrid_market_price_gbp_per_mwh', 'Latest short-term market price.', [[{}, extra.market]]);
  gauge('gbgrid_forecast_megawatts', 'NESO forecast for the coming hour.', Object.entries(extra.forecast ?? {}).map(([what, v]) => [{ what }, v]));
  gauge('gbgrid_ireland', 'Island of Ireland: demand, wind and solar in MW, carbon in gCO2 per kWh.', Object.entries(snap.ireland ?? {}).filter(([k]) => ['demand', 'wind', 'solar', 'carbon'].includes(k)).map(([reading, v]) => [{ reading }, v ?? NaN]));
  gauge('gbgrid_neighbour_price_eur_per_mwh', 'Day-ahead price in neighbouring markets.', (extra.neighbours ?? []).map((n) => [{ country: n.name }, n.price ?? NaN]));
  gauge('gbgrid_customers_without_power', 'Customers in reported power cuts, by network.', Object.entries((snap.cuts ?? []).reduce((m, c) => ({ ...m, [c.source]: (m[c.source] ?? 0) + c.customers }), {})).map(([network, v]) => [{ network }, v]));
  gauge('gbgrid_warnings_in_force', 'Control room warnings in force.', [[{}, snap.warnings?.length]]);
  gauge('gbgrid_feed_age_seconds', 'Age of the newest reading from each feed.', status.feeds.map((f) => [{ feed: f.name }, f.ageSeconds ?? NaN]));
  gauge('gbgrid_feed_up', '1 when the feed is fresh.', status.feeds.map((f) => [{ feed: f.name }, f.status === 'ok' ? 1 : 0]));
  return out.join('\n') + '\n';
}
