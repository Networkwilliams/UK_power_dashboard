# Data and attributions

Fetched while running:

- Contains BMRS data © Elexon Limited copyright and database right.
- Transmission lines and substations © OpenStreetMap contributors, Open Database Licence 1.0. `cache/grid.json` is a derived database under the same licence.
- Carbon Intensity API: NESO, with the University of Oxford, EDF Europe and WWF. CC BY 4.0.
- Embedded wind, generation mix, constraint limits and constraint costs: supported by National Energy System Operator Open Data.
- Sheffield Solar PV_Live, University of Sheffield.
- Weather data by Open-Meteo.com, CC BY 4.0.
- Neighbouring countries: Energy-Charts.info (Fraunhofer ISE), CC BY 4.0. Day-ahead prices from Bundesnetzagentur | SMARD.de, CC BY 4.0.
- Ireland: supported by EirGrid Group data. Balancing price and station schedules from SEMO.
- Streets, buildings and place names: OpenFreeMap © OpenMapTiles, data from OpenStreetMap contributors.
- Region borders: distribution licence areas, supported by National Energy System Operator Open Data.
- Postcode areas: postcodes.io. Contains OS data © Crown copyright and database right, Royal Mail data © Royal Mail copyright and database right, and National Statistics data © Crown copyright and database right.
- Solar farms: Renewable Energy Planning Database, Department for Energy Security and Net Zero. Contains public sector information licensed under the Open Government Licence v3.0.
- Weather warnings: [Met Office](https://www.metoffice.gov.uk/weather/warnings-and-advice/uk-warnings), © Crown copyright.
- Live power cuts: open data from National Grid Electricity Distribution, UK Power Networks, Northern Powergrid and SSEN Distribution (CC BY 4.0).

Bundled in `data/` (rebuilt by `scripts/build_static.py`):

- `stations.json`: [Power Station Dictionary](https://github.com/OSUKED/Power-Station-Dictionary), MIT Licence, © 2016 Open Power System Data.
- `repd-sites.json`: Renewable Energy Planning Database, Q2 2021. Contains public sector information licensed under the Open Government Licence v3.0.
- `solar.json`: solar farms from the same planning database and release, used until the newest list has been downloaded.
- `cities.json`: [Subnational electricity consumption statistics](https://www.gov.uk/government/statistics/regional-and-local-authority-electricity-consumption-statistics), Department for Energy Security and Net Zero, 2025. Contains public sector information licensed under the Open Government Licence v3.0. City positions placed by hand. Rebuilt by `scripts/build_cities.py`.
- `ireland.json`: positions from the Global Power Plant Database, World Resources Institute, CC BY 4.0, matched and adapted; the rest placed by hand. Unit names from SEMO. Rebuilt by `scripts/build_ireland.py`.
- `towns.json`, `land.json`, `sea.json`: Natural Earth, public domain. The bands near the coast in `sea.json` are decoration, not depth.
- `manual.json`, and the cable positions in `src/interconnectors.mjs`: placed by hand and approximate.

The Power Station Dictionary's licence:

> MIT License
> 
> Copyright (c) 2016 Open Power System Data
> 
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
> 
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
> 
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
