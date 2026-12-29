#!/usr/bin/env python3
"""Rebuild the small static files in data/ from their public sources.

  pip install pyproj shapely
  git clone --depth 1 https://github.com/OSUKED/Power-Station-Dictionary psd
  git clone --depth 1 https://github.com/nvkelso/natural-earth-vector ne
  python3 scripts/build_static.py psd ne

You only need this to refresh the bundled files; the app does not run it.
"""
import csv
import json
import pathlib
import sys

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
        "fuel": max(sorted(set(fuels)), key=fuels.count) if fuels else None,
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

# 5. The sea: real depth (Natural Earth bathymetry, public domain) for deep
# water, and soft bands by distance from the coast for the shallow shelf, which
# that data does not divide. The bands are decoration, not soundings.
from shapely.affinity import scale
from shapely.geometry import box, shape
from shapely.ops import unary_union

clip = box(*BOX)
sea = []
def layer(geom, tol, **props):
    g = geom.intersection(clip).simplify(tol)
    if g.is_empty:
        return
    polys = [p for p in getattr(g, "geoms", [g]) if p.geom_type == "Polygon" and p.area > 0.01]
    coords = [[[[round(x, 2), round(y, 2)] for x, y in r.coords] for r in (p.exterior, *p.interiors)] for p in polys]
    sea.append({"type": "Feature", "properties": props, "geometry": {"type": "MultiPolygon", "coordinates": coords}})
shore = unary_union([shape(f["geometry"]).buffer(0) for f in land])
# Work in a squashed space so distances are even east-west and north-south.
flat = scale(shore, xfact=0.58, yfact=1, origin=(0, 0))
for i, d in enumerate((1.7, 1.25, 0.9, 0.62, 0.4, 0.24, 0.13, 0.06)):
    layer(scale(flat.buffer(d, quad_segs=6), xfact=1 / 0.58, yfact=1, origin=(0, 0)), 0.02, band=i + 1)
for name, depth in (("K_200", 200), ("J_1000", 1000), ("I_2000", 2000), ("H_3000", 3000)):
    fs = json.load(open(ne / f"geojson/ne_10m_bathymetry_{name}.geojson"))["features"]
    layer(unary_union([shape(f["geometry"]).buffer(0).intersection(clip) for f in fs]), 0.015, depth=depth)
dump("sea.json", {"type": "FeatureCollection", "features": sea})

# 6. Solar farms of 5 MW and up that were running when REPD Q2 2021 came out (OGL v3)
farms = []
for r in rows(src / "attribute_sources/renewable-energy-planning-database/renewable-energy-planning-database-q2-june-2021.csv", "latin-1"):
    if r["Development Status (short)"] != "Operational" or r["Technology Type"] != "Solar Photovoltaics" or r["Country"] == "Northern Ireland":
        continue
    try:
        mw = float(r["Installed Capacity (MWelec)"])
        lon, lat = to_wgs.transform(float(r["X-coordinate"]), float(r["Y-coordinate"]))
    except ValueError:
        continue
    if mw >= 5 and -8 < lon < 2 and 49.8 < lat < 59:
        farms.append([" ".join(r["Site Name"].split()), round(lon, 3), round(lat, 3), mw])
dump("solar.json", farms)
