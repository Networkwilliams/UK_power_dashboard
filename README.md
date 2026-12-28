# GB Grid Live

A self-hosted live map of Britain's electricity grid: what each power station is making, how power may be moving, cables abroad, frequency, price, carbon and power cuts.

![The map on live data: glowing power stations across England and Wales, with light moving along the transmission lines, and a side panel showing wind meeting 64% of demand](docs/screenshot.png)

*Live data at 23:30 on 28 December 2026, with the wind and power cuts layers on.*

## Run it

Needs Node 22 or newer. No API keys or accounts.

```bash
npm ci
npm run check     # ask every feed once and print what came back
npm start         # http://localhost:8050
```

Or with Docker: `docker compose up -d --build`

The first start downloads the transmission lines from OpenStreetMap, which can take a few minutes. The map works meanwhile, without power flow. The result is kept in `cache/grid.json`.

| Command | What it does |
| --- | --- |
| `npm run demo` | Runs with made-up readings, labelled as sample data |
| `npm test` | Runs the tests, no network needed |
| `npm run grid` | Downloads the transmission lines again |

Settings, as environment variables: `PORT` (8050), `GRID_FILE` (`cache/grid.json`), `OVERPASS_URL` (to use another OpenStreetMap query server).

## How it works

```
Elexon, NESO, Sheffield Solar, …  →  sources.mjs   one function per feed
                                     store.mjs     polls each on its own schedule
                                     output.mjs    plan + instructions = station output
                                     stations.mjs  joins units to places
                                     flow.mjs      estimates power on each line
                                  →  /api/snapshot →  the map, once a minute
```

Upstream APIs are polled by the server only, so ten open browsers cost the same as one.

**Station output.** Metered output takes days to be published. The live method is each unit's declared plan (Elexon `PN`), replaced by the control room's latest instruction (`BOALF`) while that runs.

**Power on the lines.** Nobody publishes this live. Stations and imports put power in at the nearest substation, demand takes it out in proportion to town populations, and a DC power flow (`Bθ = P`, with `b = (kV ÷ 400)² ÷ km`) spreads it over the network. Colours use proportional sharing: whatever mix reaches a substation leaves on every line. Offshore wind farms are joined to their nearest substation by a straight line, which is not the real cable route. The model has no line limits, outages or local generation, so treat it as an illustration.

## Data sources

| Data | Source | Asked every | Kind |
| --- | --- | --- | --- |
| Output by fuel, cables abroad | Elexon `FUELINST` | 2 min | Measured |
| Frequency | Elexon `FREQ` | 1 min | Measured |
| Station output | Elexon `PN` and `BOALF` | 1 min | Derived |
| System price | Elexon system prices | 10 min | Measured |
| Unit register | Elexon BM units | Daily | Reference |
| Regional carbon intensity | Carbon Intensity API | 10 min | Estimated |
| Solar | Sheffield Solar PV_Live | 10 min | Estimated |
| Small wind farms | NESO embedded forecast | 30 min | Estimated |
| Wind and cloud | Open-Meteo | 30 min | Modelled |
| Power cuts | National Grid, UK Power Networks | 5 min | Measured |
| Lines and substations | OpenStreetMap via Overpass | Once | Mapped |
| Station positions | Power Station Dictionary, REPD, `data/manual.json` | Bundled | Mapped |

Check each source's terms before you publish a public site. In particular, Open-Meteo's free service is for non-commercial use. Attributions are in [NOTICE.md](NOTICE.md).

## API

- `GET /api/snapshot`: everything the map shows
- `GET /api/status`: the age and state of each feed
- `GET /api/grid`: the network of lines and substations
- `GET /metrics`: Prometheus format, for Grafana
- `GET /healthz`

Prometheus scrape config:

```yaml
- job_name: gb-grid
  scrape_interval: 60s
  static_configs: [{ targets: ["localhost:8050"] }]
```

Try `gbgrid_frequency_hertz` or `gbgrid_generation_megawatts{fuel="wind"}`.

## Adding a missing station

The bundled station list dates from 2024, so newer sites can be missing. `npm run check` lists the largest units with no location. Add them to `data/manual.json`; one unit ID is enough, since `ABCD-2` is matched to the station that has `ABCD-1`.

## Not included

This does not yet cover the island of Ireland (EirGrid, SEMO), neighbours' generation and prices (Energy-Charts), Northern Powergrid's power cuts, network bottlenecks, control room notices, and history since 2017. To add a feed, write a function in `src/sources.mjs` and list it in `FEEDS` in `src/store.mjs`.

## Licence

Code: [MIT](LICENSE). Data keeps its own licences: see [NOTICE.md](NOTICE.md).
