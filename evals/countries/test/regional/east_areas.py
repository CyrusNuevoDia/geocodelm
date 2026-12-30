"""python3 evals/countries/test/regional/east_areas.py

Writes datasets/regions/test-east/outlines.jsonl: every outline Overture has for China, Japan, Australia, Hong Kong, Macau and Taiwan, with its middle,
its size and the areas around it. The outlines are OpenStreetMap's and the names are in the local script, so neither comes from GeoNames.
"""
import glob, json, math
from multiprocessing import Pool
import numpy as np
import pyarrow as pa, pyarrow.parquet as pq

COUNTRIES = ["CN", "JP", "AU", "HK", "MO", "TW"]
LEVELS = ["country", "dependency", "macroregion", "region", "macrocounty", "county", "localadmin", "locality", "borough", "macrohood", "neighborhood", "microhood"]
tables = [pq.read_table(f, filters=[("country", "in", COUNTRIES)]) for f in sorted(glob.glob("datasets/regions/test-overture-areas/*.parquet"))]
areas = []
for r in pa.concat_tables(tables).to_pylist():
    points, at, km2, sx, sy = np.array(r["points"], float).reshape(-1, 2) / 2000, 0, 0.0, 0.0, 0.0
    for n in r["rings"]:
        p = points[at : at + n]
        at += n
        o = p[0]
        x, y = (p - o).T
        cross = x * np.roll(y, -1) - np.roll(x, -1) * y
        # Holes run the other way round, so signed areas add up.
        km2 += cross.sum() / 2 * 111.2**2 * math.cos(math.radians(o[1]))
        sx += ((x + np.roll(x, -1)) * cross).sum() / 6 + o[0] * cross.sum() / 2
        sy += ((y + np.roll(y, -1)) * cross).sum() / 6 + o[1] * cross.sum() / 2
    if not km2:
        continue
    flat = km2 / (111.2**2 * math.cos(math.radians(points[0][1])))
    # Rings far apart in latitude skew this a little, which the checks against GeoNames would show.
    lng, lat = np.average(points, axis=0) if abs(flat) < 1e-6 else (np.nan, np.nan)
    if math.isnan(lat):
        lng, lat = sx, sy
        total, at = 0.0, 0
        for n in r["rings"]:
            p = points[at : at + n]
            at += n
            x, y = (p - p[0]).T
            total += (x * np.roll(y, -1) - np.roll(x, -1) * y).sum() / 2
        lng, lat = lng / total, lat / total
    areas.append({"id": r["division_id"], "level": r["subtype"], "country": r["country"], "region": r["region"], "name": r["name"], "lat": round(float(lat), 4), "lng": round(float(lng), 4),
                  "km2": round(abs(km2), 1), "points": points, "rings": r["rings"], "low": points.min(0), "high": points.max(0)})


def inside(area, lng, lat):
    crossings, at = 0, 0
    for n in area["rings"]:
        x, y = area["points"][at : at + n].T
        at += n
        nx, ny = np.roll(x, -1), np.roll(y, -1)
        cut = (y > lat) != (ny > lat)
        crossings += int((lng < (nx[cut] - x[cut]) * (lat - y[cut]) / (ny[cut] - y[cut]) + x[cut]).sum())
    return crossings % 2 == 1


# Regions and countries come from their codes instead, because their coastlines have too many points to test against.
region_of = {a["region"]: a["name"] for a in areas if a["level"] == "region"}
outer = [a for a in areas if a["level"] in ("macrocounty", "county", "localadmin", "locality", "borough")]
low, high, size = np.array([a["low"] for a in outer]), np.array([a["high"] for a in outer]), np.array([a["km2"] for a in outer])


def row(a):
    # The middle of a coastal district can be at sea, outside the city around it, so points halfway to its border vote too.
    middle = np.array([a["lng"], a["lat"]])
    voters = [middle, *(middle + a["points"][np.linspace(0, len(a["points"]) - 1, 12).astype(int)]) / 2]
    near = np.flatnonzero((low < a["high"]).all(1) & (high > a["low"]).all(1) & (size > a["km2"] * 1.02))
    around = [outer[i] for i in near if outer[i]["id"] != a["id"] and sum(inside(outer[i], *v) for v in voters) * 2 > len(voters)]
    around.sort(key=lambda b: b["km2"])
    kept = {k: v for k, v in a.items() if k not in ("points", "rings", "low", "high")}
    return json.dumps(kept | {"province": region_of.get(a["region"]), "around": [[b["level"], b["name"]] for b in around]}, ensure_ascii=False)


print(len(areas), "outlines", flush=True)
with Pool() as pool, open("datasets/regions/test-east/outlines.jsonl", "w") as out:
    out.writelines(line + "\n" for line in pool.imap(row, areas, chunksize=200))
