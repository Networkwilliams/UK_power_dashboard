# GB Grid Live

A self-hosted live map of Britain's electricity grid: what each power station is making, how power may be moving, cables abroad, frequency, price, carbon and power cuts. You can replay a past day, look up your own area, and open any station's history. A dashboard at `/dash` adds the last 24 hours, the forecasts and the past year, and `/wall` is a display for a spare screen.

![The map on live data: icons for wind farms, power stations and cables abroad across Britain, light moving along the transmission lines, power cuts as red circles, and a side panel showing wind meeting 66% of demand](docs/screenshot.png)

*The map on live data at 00:20 on 29 December 2026, with every layer on.*

![The dashboard's chart of the past year: average daily supply by source, with wind the biggest at 31%, gas 25%, imports 14% and nuclear 12%](docs/dashboard.png)

*One of the dashboard's charts: a year of supply by source.*

## Run it

Needs Node 22 or newer. No API keys or accounts.

```bash
npm ci
npm run check     # ask every feed once and print what came back
npm start         # http://localhost:8050
```

Or with Docker: `docker compose up -d --build`

The dashboard fills in as it runs. Most of it appears within a minute, neighbouring countries take a few minutes, and the first year of prices takes about 20 minutes because Elexon serves one day at a time. It is saved in `cache/history.json`, so that happens once.

The first start also downloads the transmission lines from OpenStreetMap, which can take a few minutes. The map works meanwhile, without power flow. The result is kept in `cache/grid.json`.

| Command | What it does |
| --- | --- |
| `npm run demo` | Runs with made-up readings, labelled as sample data |
| `npm test` | Runs the tests, no network needed |
| `npm run grid` | Downloads the transmission lines again |

## What the map does

- **Replay a past day.** Pick a date and drag the slider, or press Play. The first time a day is opened it takes a minute or so to download; the last 40 are kept in `cache/replay/`. A link such as `/?replay=2026-12-28` opens a day directly. Replays cover Great Britain only.
- **Your area.** Type a postcode, or just its first half, for the region's carbon intensity and mix, the nearest stations and any power cuts nearby. Only the first half ever leaves your browser.
- **Station pages.** Click a station for its last 24 hours against its plan, and how often it was turned down in the past week.
- **Carbon.** Shades each region from clean to dirty.
- **Day and night.** Moves the shadow across the map. Solar farms of 5 MW and up brighten with the sun.
- **Irish power stations**, with their running schedule for the next few hours.
- **Wall display** at `/wall`. A slow tour of the map with large readings. The arrow keys change the view, and Esc leaves.

## Settings

Environment variables: `PORT` (8050), `GRID_FILE` (`cache/grid.json`), `HISTORY_FILE` (`cache/history.json`), `REGIONS_FILE` (`cache/regions.json`), `REPLAY_DIR` (`cache/replay`), `OVERPASS_URL` (to use another OpenStreetMap query server).

## How it works

```
Elexon, NESO, Sheffield Solar, …  →  sources.mjs   one function per feed
                                     store.mjs     polls each on its own schedule
                                     output.mjs    plan + instructions = station output
                                     stations.mjs  joins units to places
                                     flow.mjs      estimates power on each line
                                     history.mjs   saves a year of prices to disk
                                     replay.mjs    rebuilds a past day, half hour by half hour
                                     station.mjs   one station's past week
                                     regions.mjs   region borders for the carbon shading
                                     dash.mjs      shapes it all for the dashboard
                                  →  /api/snapshot →  the map, once a minute
                                  →  /api/dash     →  the dashboard, once a minute
```

Upstream APIs are polled by the server only, so ten open browsers cost the same as one.

**Station output.** Metered output takes days to be published. The live method is each unit's declared plan (Elexon `PN`), replaced by the control room's latest instruction (`BOALF`) while that runs.

**Irish stations.** These are the market's schedule, not a meter. Their positions are approximate: some come from an open database, and others were placed by hand.

**Solar farms.** Nobody publishes output for each one. National solar output is shared out by each farm's size and the height of the sun there, so local cloud is ignored. The list dates from 2021.

**Power on the lines.** Nobody publishes this live. Stations and imports put power in at the nearest substation, demand takes it out in proportion to town populations, and a DC power flow (`Bθ = P`, with `b = (kV ÷ 400)² ÷ km`) spreads it over the network. Colours use proportional sharing: whatever mix reaches a substation leaves on every line. Offshore wind farms are joined to their nearest substation by a straight line, which is not the real cable route. The model has no line limits, outages or local generation, so treat it as an illustration.

## Data sources

| Data | Source | Asked every | Kind |
| --- | --- | --- | --- |
| Output by fuel, cables abroad | Elexon `FUELINST` | 2 min | Measured |
| Frequency, now and 24 hours | Elexon `FREQ` | 1 and 10 min | Measured |
| Station output | Elexon `PN` and `BOALF` | 1 min | Derived |
| System price, now and past year | Elexon system prices | 10 min | Measured |
| Market price | Elexon `MID` | 15 min | Measured |
| Demand and its forecast | Elexon `INDO`, `NDF` | 10 min | Measured, forecast |
| Wind forecast | Elexon `WINDFOR` | 30 min | Forecast |
| Spare power, next day and 2 to 14 days | Elexon `LOLPDRM`, `OCNMFD` | 30 and 60 min | Forecast |
| Wind turned down, and what it cost | Elexon settled bids | Each half hour | Measured |
| Control room notices | Elexon `SYSWARN` | 5 min | Measured |
| Unit register | Elexon BM units | Daily | Reference |
| Generation mix, 24 hours and past year | NESO | 15 min and 12 hours | Measured |
| Small wind farms | NESO embedded forecast | 30 min | Estimated |
| Bottleneck flows and limits | NESO day-ahead constraints | Hourly | Forecast |
| Cost of full power lines | NESO constraint breakdown | 12 hours | Measured |
| Carbon intensity, regions and forecast | Carbon Intensity API | 10 and 30 min | Estimated |
| Solar | Sheffield Solar PV_Live | 10 min | Estimated |
| Ireland: demand, wind, solar, carbon | EirGrid | 10 min | Measured |
| Ireland: balancing price | SEMO | 15 min | Measured |
| Ireland: each station's schedule | SEMO `BM-163` | 10 min | Forecast |
| Neighbours' prices and mix | Energy-Charts | Hourly | Measured |
| Wind and cloud | Open-Meteo | 30 min | Modelled |
| Power cuts | National Grid, UK Power Networks, Northern Powergrid, SSEN | 5 min | Measured |
| Lines and substations | OpenStreetMap via Overpass | Once | Mapped |
| Past days | Elexon `PN`, `BOALF`, `FUELHH`; Carbon Intensity API; Open-Meteo | When opened | Mixed |
| Region borders | NESO distribution licence areas | Once | Mapped |
| Postcode areas | postcodes.io | When searched | Reference |
| Solar farms | REPD | Bundled | Mapped |
| Irish station positions | Global Power Plant Database, by hand | Bundled | Approximate |
| Station positions | Power Station Dictionary, REPD, `data/manual.json` | Bundled | Mapped |

Check each source's terms before you publish a public site. In particular, Open-Meteo's free service is for non-commercial use. Attributions are in [NOTICE.md](NOTICE.md).

## API

- `GET /api/snapshot`: everything the map shows
- `GET /api/dash`: everything the dashboard shows
- `GET /api/status`: the age and state of each feed
- `GET /api/grid`: the network of lines and substations
- `GET /api/regions`: region borders
- `GET /api/replay/2026-12-28`: a past day; answers 202 with its progress while it downloads
- `GET /api/station/ID`: a station's past week
- `GET /api/area/BS1`: a postcode area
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

Live power cuts from SP Energy Networks and Electricity North West, and Irish stations and power cuts in replays. NESO starts a new constraint cost file each April: add its ID to `CONSTRAINT_YEARS` in `src/sources.mjs`. To add a feed, write a function in `src/sources.mjs` and list it in `FEEDS` in `src/store.mjs`.

## Licence

Code: [MIT](LICENSE). Data keeps its own licences: see [NOTICE.md](NOTICE.md).
