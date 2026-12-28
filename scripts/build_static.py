#!/usr/bin/env python3
"""Rebuild the small static files in data/ from their public sources.

  pip install pyproj
  git clone --depth 1 https://github.com/OSUKED/Power-Station-Dictionary psd
  git clone --depth 1 https://github.com/nvkelso/natural-earth-vector ne
  python3 scripts/build_static.py psd ne

You only need this to refresh the bundled files; the app does not run it.
"""
import csv, json, pathlib, sys
from pyproj import Transformer

psd, ne = map(pathlib.Path, sys.argv[1:3])
out = pathlib.Path(__file__).resolve().parent.parent / "data"
src = psd / "data"
split = lambda s: [x.strip() for x in (s or "").split(",") if x.strip()]
rows = lambda p, enc="utf-8-sig": list(csv.DictReader(open(p, encoding=enc)))


def dump(name, obj):
    (out / name).write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(name, (out / name).stat().st_size // 1024, "KB")


# 1. Power stations: balancing-mechanism unit ids -> place (Power Station Dictionary, MIT)
loc = {r["dictionary_id"]: r for r in rows(src / "attribute_sources/plant-locations/plant-locations.csv")}
common = {r["dictionary_id"]: r["common_name"] for r in rows(src / "attribute_sources/common-names/common-names.csv")}
fuel = {r["ngc_bmu_id"]: r["fuel_type"].upper() for r in rows(src / "attribute_sources/bmu-fuel-types/fuel_types.csv")}
stations = []
for r in rows(src / "dictionary/ids.csv"):
    units, p = split(r["ngc_bmu_id"]), loc.get(r["dictionary_id"])
    if not units or not p:
        continue
    fuels = [fuel[u] for u in units if u in fuel]
    stations.append({
        "id": r["dictionary_id"],
        "name": (common.get(r["dictionary_id"]) or r["name"] or units[0]).strip(),
        "lon": round(float(p["longitude"]), 4), "lat": round(float(p["latitude"]), 4),
        "fuel": max(set(fuels), key=fuels.count) if fuels else None,
        "units": units,
    })
dump("stations.json", stations)

# 2. Renewable sites by name, for placing units the dictionary lacks (REPD, OGL v3)
to_wgs = Transformer.from_crs(27700, 4326, always_xy=True)
keep = {"Operational", "Awaiting Construction", "Under Construction", "Application Submitted"}
kind = {"Wind Onshore": "WIND", "Wind Offshore": "WIND", "Solar Photovoltaics": "SOLAR", "Battery": "BATTERY",
        "Biomass (dedicated)": "BIOMASS", "EfW Incineration": "BIOMASS", "Large Hydro": "NPSHYD", "Small Hydro": "NPSHYD"}
sites = []
for r in rows(src / "attribute_sources/renewable-energy-planning-database/renewable-energy-planning-database-q2-june-2021.csv", "latin-1"):
    try:
        mw = float(r["Installed Capacity (MWelec)"].replace(",", ""))
        x, y = float(r["X-coordinate"].replace(",", "")), float(r["Y-coordinate"].replace(",", ""))
    except ValueError:
        continue
    if mw < 5 or r["Development Status (short)"] not in keep or r["Technology Type"] not in kind or r["Country"] == "Northern Ireland":
        continue
    lon, lat = to_wgs.transform(x, y)
    if -8.7 < lon < 4 and 49.8 < lat < 61:
        sites.append([" ".join(r["Site Name"].split()), kind[r["Technology Type"]], round(lon, 4), round(lat, 4), mw])
dump("repd-sites.json", sites)

# 3. Where power is used: towns and populations (Natural Earth, public domain)
NI = lambda x, y: x < -5.3 and 54.0 < y < 55.35
towns = []
for f in json.load(open(ne / "geojson/ne_10m_populated_places_simple.geojson"))["features"]:
    p = f["properties"]
    x, y = f["geometry"]["coordinates"][:2]
    if p["adm0name"] == "United Kingdom" and not NI(x, y) and p["pop_max"] > 0:
        towns.append({"name": p["name"], "lon": round(x, 4), "lat": round(y, 4), "pop": p["pop_max"]})
towns.sort(key=lambda t: -t["pop"])
dump("towns.json", towns)

# 4. Coastlines (Natural Earth, public domain), clipped to what the map shows
BOX = (-15, 47, 13, 62.5)
def simplify(ring, tol):
    keep_pts = [ring[0]]
    for q in ring[1:-1]:
        if abs(q[0] - keep_pts[-1][0]) + abs(q[1] - keep_pts[-1][1]) >= tol:
            keep_pts.append(q)
    keep_pts.append(ring[-1])
    return [[round(a, 3), round(b, 3)] for a, b in keep_pts]
land = []
for f in json.load(open(ne / "geojson/ne_10m_admin_0_countries.geojson"))["features"]:
    g, iso = f["geometry"], f["properties"]["ADM0_A3"]
    polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
    near = iso in ("GBR", "IRL", "IMN")
    kept = []
    for poly in polys:
        xs, ys = [c[0] for c in poly[0]], [c[1] for c in poly[0]]
        if max(xs) < BOX[0] or min(xs) > BOX[2] or max(ys) < BOX[1] or min(ys) > BOX[3]:
            continue
        ring = simplify(poly[0], 0.008 if near else 0.04)
        if len(ring) >= 4:
            kept.append([ring])
    if kept:
        land.append({"type": "Feature", "properties": {"iso": iso},
                     "geometry": {"type": "MultiPolygon", "coordinates": kept}})
dump("land.json", {"type": "FeatureCollection", "features": land})
