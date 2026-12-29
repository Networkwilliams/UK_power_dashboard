#!/usr/bin/env python3
"""Rebuild data/cities.json: how much electricity each city's council area uses in a year.

  pip install openpyxl
  python3 scripts/build_cities.py Subnational_electricity_consumption_statistics_2005-2025.xlsx

The spreadsheet is published each December at
https://www.gov.uk/government/statistics/regional-and-local-authority-electricity-consumption-statistics
You only need this to refresh the bundled file; the app does not run it.
"""
import json
import pathlib
import sys

import openpyxl

# Name on the map, council code, longitude, latitude of the centre, and carbon
# region (the numbers the Carbon Intensity API uses). London is all 33 boroughs.
CITIES = """
London|E12000007|-0.1278|51.5074|13
Birmingham|E08000025|-1.8985|52.4797|8
Leeds|E08000035|-1.5491|53.8008|5
Manchester|E08000003|-2.2426|53.4808|3
Glasgow|S12000049|-4.2518|55.8609|2
Slough|E06000039|-0.5950|51.5105|12
Edinburgh|S12000036|-3.1883|55.9533|2
Sheffield|E08000039|-1.4701|53.3811|5
Liverpool|E08000012|-2.9779|53.4084|6
Bristol|E06000023|-2.5879|51.4545|11
Bradford|E08000032|-1.7524|53.7950|5
Wakefield|E08000036|-1.4977|53.6830|5
Cardiff|W06000015|-3.1791|51.4816|7
Milton Keynes|E06000042|-0.7594|52.0406|9
Bournemouth|E06000058|-1.8795|50.7220|12
Leicester|E06000016|-1.1332|52.6369|9
Doncaster|E08000017|-1.1335|53.5228|5
Coventry|E08000026|-1.5122|52.4068|9
Newport|W06000022|-2.9977|51.5842|7
Nottingham|E06000018|-1.1505|52.9540|9
Sunderland|E08000024|-1.3830|54.9069|4
Newcastle|E08000021|-1.6178|54.9783|4
Hull|E06000010|-0.3367|53.7457|5
Derby|E06000015|-1.4758|52.9225|9
Aberdeen|S12000033|-2.0943|57.1497|1
Swindon|E06000030|-1.7797|51.5558|12
Peterborough|E06000031|-0.2405|52.5695|10
Wolverhampton|E08000031|-2.1286|52.5862|8
Southampton|E06000045|-1.4044|50.9097|12
Stoke-on-Trent|E06000021|-2.1794|53.0027|8
Plymouth|E06000026|-4.1427|50.3755|11
Brighton|E06000043|-0.1372|50.8225|14
Swansea|W06000011|-3.9436|51.6214|7
Warrington|E06000007|-2.5970|53.3900|6
Oxford|E07000178|-1.2577|51.7520|12
York|E06000014|-1.0803|53.9600|4
Cambridge|E07000008|0.1218|52.2053|10
Portsmouth|E06000044|-1.0880|50.8198|12
Reading|E06000038|-0.9781|51.4543|12
Bath|E06000022|-2.3590|51.3811|11
Luton|E06000032|-0.4200|51.8787|10
Dundee|S12000042|-2.9707|56.4620|1
Preston|E07000123|-2.7035|53.7632|3
Southend-on-Sea|E06000033|0.7077|51.5459|10
Exeter|E07000041|-3.5339|50.7184|11
Gloucester|E07000081|-2.2382|51.8642|8
Norwich|E07000148|1.2974|52.6309|10
Blackpool|E06000009|-3.0357|53.8175|3
Middlesbrough|E06000002|-1.2350|54.5742|4
Ipswich|E07000202|1.1482|52.0567|10
"""

book = openpyxl.load_workbook(sys.argv[1], read_only=True, data_only=True)
year = max(s for s in book.sheetnames if s.isdigit())
rows = list(book[year].iter_rows(values_only=True))
at = next(i for i, r in enumerate(rows) if r[0] == "Code")
head = [" ".join(str(c).split()) for c in rows[at]]
col = {k: head.index(f"Total consumption (GWh): {v}") for k, v in {"homes": "All Domestic", "business": "All Non-Domestic", "total": "All meters"}.items()}
found = {r[0]: r for r in rows[at + 1:] if r[0]}
gb = found["K03000001"]
assert gb[1].startswith("Great Britain"), gb

cities = []
for line in CITIES.strip().splitlines():
    name, code, lon, lat, region = line.split("|")
    r = found[code]
    homes, business, total = (r[col[k]] for k in ("homes", "business", "total"))
    assert abs(homes + business - total) < 0.1, name
    # Welsh councils are listed as "Cardiff / Caerdydd".
    council = "Greater London" if name == "London" else r[2].split(" / ")[0]
    if ", " in council and council.endswith(" of"):  # "Bristol, City of"
        a, b = council.split(", ", 1)
        council = f"{b} {a}"
    cities.append({"id": code, "name": name, "council": council, "lon": float(lon), "lat": float(lat), "region": int(region), "homes": round(homes, 1), "business": round(business, 1), "gwh": round(total, 1)})
cities.sort(key=lambda c: -c["gwh"])

out = pathlib.Path(__file__).resolve().parent.parent / "data" / "cities.json"
body = ",\n".join(json.dumps(c, ensure_ascii=False) for c in cities)
out.write_text(f'{{"year": {year}, "gb": {round(gb[col["total"]], 1)}, "cities": [\n{body}\n]}}\n', encoding="utf-8")
print(f"{len(cities)} cities, {year}, {sum(c['gwh'] for c in cities) / gb[col['total']]:.0%} of Britain's use")
