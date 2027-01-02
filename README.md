# GB Grid Live

A self-hosted live map of Britain's electricity grid: what each power station is making, how power may be moving, cables abroad, frequency, price, carbon and power cuts. You can replay a past day, look up your own area, and open any station's history. A dashboard at `/dash` adds the last 24 hours, the forecasts and the past year, `/wall` is a display for a spare screen, and `/stream` is the same thing for broadcasting.

![The map on live data: icons for wind farms, power stations and cables abroad across Britain, light moving along the transmission lines, power cuts as red circles, and a side panel showing wind meeting 66% of demand](docs/screenshot.png)

*The map on live data at 00:20 on 29 December 2026, with every layer on.*

![The dashboard's chart of the past year: average daily supply by source, with wind the biggest at 31%, gas 25%, imports 14% and nuclear 12%](docs/dashboard.png)

*One of the dashboard's charts: a year of supply by source.*

## Run it

Needs Node 22.9 or newer. No API keys or accounts.

```bash
npm ci
npm run check     # ask every feed once and print what came back
npm start         # http://localhost:8050
```

Or with Docker, using the image built from `main`:

```
docker compose pull
docker compose up -d
```

To build it from this folder instead, use `docker compose up -d --build`.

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
- **Quiet stations.** Stations that are not generating stay on the map as faded badges, along with offshore wind farms still being switched on and the older ones that publish no figure of their own.
- **Cities.** A light bulb on each of 50 towns and cities shows about how much electricity it is using. Click one, or pick it from the list in the panel, for its share of Britain, the split between homes and business, and the power reaching its region. It works in replays too. These are estimates: see below.
- **Streets.** Zoom in for towns, roads, buildings and place names, from OpenFreeMap. Your browser asks OpenFreeMap for these directly, and only once you zoom in. Untick Streets to stop it. Power lines are simplified, so close up they can sit up to about 200 metres from the real route.
- **Satellite.** Opens the same view in Google Maps. Each station's page has a link too. Google's own pictures are not shown inside this map, because its terms do not allow them alongside a map from another source.
- **Carbon.** Shades each region from clean to dirty.
- **Day and night.** Moves the shadow across the map. Solar farms of 5 MW and up brighten with the sun. The list updates itself when the government publishes a new one each quarter.
- **Irish power stations**, with their running schedule for the next few hours.
- **Alerts** for storms, records and faults. See below.
- **Wall display** at `/wall`. A slow tour of the map with large readings and charts. Today's supply, and averages for the last 7 and 30 days, stay on screen. The arrow keys change the view, and Esc leaves.
- **Live stream** at `/stream`. The same display, made for broadcasting: it never shows your area or power cuts near you. In OBS, add a Browser source with this address at 1920 × 1080, or 1080 × 1920 for a vertical stream. Keep the data credits at the bottom in view.

![The stream page, with sample data](docs/stream.png)


## Alerts

The server checks every minute and lists alerts on the map. New ones pop up on every page.

| Alert | When |
| --- | --- |
| Storm | Gusts over 55 mph are forecast in at least 3 of 24 towns at once in the next 48 hours. You hear again if the forecast worsens and when it arrives |
| Met Office warning | A wind or snow warning of any colour, or an amber or red warning of any kind |
| Record | Wind, solar, gas, low-carbon share, carbon intensity, supply or price beats the past year. Wind, solar, gas and carbon intensity are also checked against all data since 2009 |
| Frequency | It moves more than 0.3 Hz from 50 Hz |
| Control room notice | NESO issues one |
| Power cut | An unplanned cut is reported within 5 km of `ALERT_AREA` |

Records use NESO's figures, which arrive about two hours late. Price records start once a year of prices has been collected.

**On your computer:** press "Notify me here" on the map. It works while the page is open, and only at `localhost` or over HTTPS, because browsers require that.

**On your phone:** this uses [ntfy](https://ntfy.sh), a free app that needs no account.

1. Install ntfy and subscribe to a topic with a long name nobody would guess. Anyone who knows the name can read your alerts.
2. Copy `.env.example` to `.env` and put the same name in `NTFY_URL`.
3. Run `npm run test-alert`, then restart the server.

Past-year records arrive without a sound. `ALERTS` picks which kinds reach the phone. These alerts are for interest: do not rely on them for safety.

## Checks and deployment

GitHub Actions runs these on every branch and pull request:

| Check | What it looks at |
| --- | --- |
| Lint | ESLint and Ruff, both with security rules |
| Unit tests | On Node 22 and 24, with a minimum of 75% coverage |
| Checkov | The Dockerfile, the workflows, and any passwords or keys left in files |
| Secure code | CodeQL, on the app and the workflows. High or critical findings stop the run |
| Dependencies | Known vulnerabilities in npm packages |
| Image | Builds it, starts it locked down, opens each page, and scans it for vulnerabilities |

Only a merge to `main` deploys, and only when every check has passed. Deploying means publishing a signed image to `ghcr.io/networkwilliams/uk_power_dashboard`, for Intel and ARM. It does not restart your copy: run the two Docker commands above for that.

Before you push: `npm run lint` and `npm run test:coverage`. With Checkov installed, `checkov --config-file .checkov.yaml`.

## HTTPS

With a domain at Cloudflare, the server can get a free, trusted certificate from Let's Encrypt and renew it by itself. It proves the domain is yours with a temporary DNS record, so you do not need to open any ports on your router.

1. In Cloudflare, add an `A` record for a name such as `grid.example.com`, pointing to the local address of the computer running this. Set it to **DNS only**.
2. Create an API token with **Zone / Zone / Read** and **Zone / DNS / Edit**, limited to that one domain.
3. Put these in `.env`, then restart:

```
TLS_DOMAIN=grid.example.com
CLOUDFLARE_API_TOKEN=your-token
TLS_PORT=443
```

The first certificate takes a minute or two. The log then shows the address to open. If something already uses port 443, leave `TLS_PORT` out to use 8443.

Once HTTPS is running, other computers that open the plain address are sent to the secure one. `http://localhost:8050`, `/healthz` and `/metrics` keep working as before. Certificates and keys are kept in `cache/tls/`, which only your user can read.

To use certificate files you already have, set `TLS_CERT` and `TLS_KEY` to their paths instead. The names on every public certificate are listed publicly, so choose a name you do not mind others seeing.

There is no login. If you make the map reachable from the internet, anyone with the address can open it.

## Settings

Put these in a `.env` file, or set them as environment variables: `PORT` (8050), `GRID_FILE` (`cache/grid.json`), `HISTORY_FILE` (`cache/history.json`), `REGIONS_FILE` (`cache/regions.json`), `REPLAY_DIR` (`cache/replay`), `FARMS_FILE` (`cache/farms.json`), `ALERTS_FILE` (`cache/alerts.json`), `NTFY_URL`, `NTFY_TOKEN`, `ALERTS`, `ALERT_AREA`, `PUBLIC_URL`, `TLS_DOMAIN`, `TLS_PORT` (8443), `TLS_EMAIL`, `TLS_CERT`, `TLS_KEY`, `TLS_DIR` (`cache/tls`), `CLOUDFLARE_API_TOKEN`, `ACME_DIRECTORY` (to use another certificate authority), `OVERPASS_URL` (to use another OpenStreetMap query server).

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
                                     alerts.mjs    spots storms, records and faults
                                     farms.mjs     the newest list of solar farms
                                     cert.mjs      gets and renews the HTTPS certificate
                                     regions.mjs   region borders for the carbon shading
                                     dash.mjs      shapes it all for the dashboard
                                  →  /api/snapshot →  the map, once a minute
                                  →  /api/dash     →  the dashboard, once a minute
```

Upstream APIs are polled by the server only, so ten open browsers cost the same as one.

**Station output.** Metered output takes days to be published. The live method is each unit's declared plan (Elexon `PN`), replaced by the control room's latest instruction (`BOALF`) while that runs.

**Irish stations.** These are the market's schedule, not a meter. Their positions are approximate: some come from an open database, and others were placed by hand.

**Solar farms.** Nobody publishes output for each one. National solar output is shared out by each farm's size and the height of the sun there, so local cloud is ignored. The server downloads the newest quarterly list and keeps it in `cache/farms.json`. The same list places new wind farms, batteries and biomass plants, when their names match. Until that works, it uses a bundled list from June 2021.

**Cities.** Nobody publishes a city's use live. Each council area's share of Britain's metered use last year is taken from Britain's demand now. That assumes every area rises and falls through the day as Britain does, which is less true of places with a lot of industry or data centres, such as Slough. Council areas can be smaller or larger than the city: London is all 33 boroughs, and Bath includes North East Somerset.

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
| Streets, buildings and place names | OpenFreeMap (OpenStreetMap) | When zoomed in | Mapped |
| Region borders | NESO distribution licence areas | Once | Mapped |
| Postcode areas | postcodes.io | When searched | Reference |
| Solar farms | REPD, from gov.uk | Weekly | Mapped |
| Wind gusts, next three days | Open-Meteo | Hourly | Forecast |
| Weather warnings | Met Office | 15 min | Forecast |
| Records since 2009 | NESO | Daily | Measured |
| Irish station positions | Global Power Plant Database, by hand | Bundled | Approximate |
| Yearly use by council area | DESNZ, from gov.uk | Bundled, 2025 | Measured |
| Station positions | Power Station Dictionary, REPD, `data/manual.json` | Bundled | Mapped |

Check each source's terms before you publish a public site. In particular, Open-Meteo's free service is for non-commercial use. Attributions are in [NOTICE.md](NOTICE.md).

## API

- `GET /api/snapshot`: everything the map shows
- `GET /api/dash`: everything the dashboard shows
- `GET /api/status`: the age and state of each feed
- `GET /api/gaps`: generators of 30 MW and up that have no place on the map yet. Add them to `data/manual.json`
- `GET /api/grid`: the network of lines and substations
- `GET /api/regions`: region borders
- `GET /api/replay/2026-12-28`: a past day; answers 202 with its progress while it downloads
- `GET /api/station/ID`: a station's past week
- `GET /api/area/BS1`: a postcode area
- `GET /api/farms`: solar farms
- `GET /api/alerts`: recent alerts and any storm in the forecast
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

## Updating the city figures

The government publishes new council figures each December. Download the spreadsheet and run `python3 scripts/build_cities.py FILE.xlsx`. The same script holds the list of cities, so add one there.

## Not included

Live power cuts from SP Energy Networks and Electricity North West, and Irish stations and power cuts in replays. NESO starts a new constraint cost file each April: add its ID to `CONSTRAINT_YEARS` in `src/sources.mjs`. To add a feed, write a function in `src/sources.mjs` and list it in `FEEDS` in `src/store.mjs`.

## Licence

Code: [MIT](LICENSE). Data keeps its own licences: see [NOTICE.md](NOTICE.md).
