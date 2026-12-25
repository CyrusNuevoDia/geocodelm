"""Gives every area a middle on land and an extent, from the places GeoNames has there. Writes data/areas/boxes.json.

    cloud/run cpu=4 memory=16 minutes=6 note=build-areas -- 'python extras/areas/build/boxes.py'

Overture's outlines only check the result. They take no part in making it.
"""
import json, os

import numpy as np
import pyarrow.parquet as pq

# GeoNames files some places under the wrong area. Those far from the middle nine tenths are left out, and so are the
# few outermost ones past a wide gap.
REACH = float(os.environ.get("REACH", 0.6))  # as a share of the extent of the middle nine tenths
STRAY = 0.004
GAP = 0.08


def ends(v):
    """The smallest and largest value, without strays."""
    v = np.sort(v)
    low, high = np.quantile(v, (0.05, 0.95))
    reach = max(high - low, 0.02) * REACH
    v = v[(v >= low - reach) & (v <= high + reach)]
    most = int(len(v) * STRAY)
    wide = max(v[-1 - most] - v[most], 0.05) * GAP
    low = max((i for i in range(1, most + 1) if v[i] - v[i - 1] > wide), default=0)
    high = max((i for i in range(1, most + 1) if v[-i] - v[-1 - i] > wide), default=0)
    return float(v[low]), float(v[len(v) - 1 - high])


def turned(lng):
    """Longitudes counted from the widest empty stretch, so that Fiji is in one piece."""
    at = np.unique(np.round(np.mod(lng, 360), 2))
    gaps = np.diff(np.append(at, at[0] + 360))
    start = at[(gaps.argmax() + 1) % len(at)]
    return np.mod(lng - start + 0.01, 360), start - 0.01


wrap = lambda v: (v + 180) % 360 - 180
areas = [json.loads(line) for line in open("data/areas/areas.jsonl", encoding="utf8")]
points = np.load("data/areas/points.npz")
boxes = {}
for a in areas:
    every = points[f"all{a['id']}"]
    towns = points[f"town{a['id']}"] if f"town{a['id']}" in points else every
    south, north = ends(every[:, 0])
    lng, start = turned(every[:, 1])
    west, east = ends(lng)
    # GeoNames' own point can lie in a bay, and for some areas far off. The nearest settlement is on land.
    aim = (a["lat"], a["lng"]) if a["lat"] is not None else (float(np.median(towns[:, 0])), float(np.median(towns[:, 1])))
    if not (south <= aim[0] <= north and west <= (aim[1] - start) % 360 <= east):
        aim = ((south + north) / 2, float(wrap((west + east) / 2 + start)))
    away = np.hypot(towns[:, 0] - aim[0], (np.mod(towns[:, 1] - aim[1] + 180, 360) - 180) * np.cos(np.radians(aim[0])))
    middle = towns[away.argmin()]
    boxes[a["id"]] = [round(float(x), 5) for x in (*middle, south, wrap(west + start), north, wrap(east + start))]
if "REACH" not in os.environ:
    json.dump(boxes, open("data/areas/boxes.json", "w"))

# The check. Outlines carry the same region codes as GeoNames where the two agree.
outlines = {}
for r in pq.read_table("data/reverse/regions.parquet").to_pylist():
    country = r["accepted"][0] if r["accepted"] else r["country"]
    codes = r["admin1"] if isinstance(r["admin1"], list) else [r["admin1"]] if r["admin1"] else []
    for code in codes or ([""] if r["subtype"] not in ("region", "macroregion") else []):
        outlines.setdefault((country, code.split(".", 1)[-1]), []).append(r)
inside = total = fits = 0
off, poor = [], []
for a in areas:
    found = outlines.get((a["country"], a["code"]), [])
    if len(found) != 1:
        continue
    r = found[0]
    ring = np.array(r["points"], float).reshape(-1, 2) / 2000
    lat, lng, s, w, n, e = boxes[a["id"]]
    odd = False
    starts = [0, *np.cumsum(r["rings"])] if sum(r["rings"]) == len(ring) else [*r["rings"], len(ring)]
    for i, j in zip(starts, starts[1:]):
        p = ring[i:j]
        q = np.roll(p, -1, 0)
        cross = (p[:, 1] > lat) != (q[:, 1] > lat)
        with np.errstate(divide="ignore", invalid="ignore"):
            odd ^= bool(np.sum(cross & (lng < p[:, 0] + (lat - p[:, 1]) / (q[:, 1] - p[:, 1]) * (q[:, 0] - p[:, 0]))) % 2)
    total += 1
    inside += odd
    if not odd:
        off.append(f"{a['country']} {a['name']}")
    west, east = ring[:, 0].min(), ring[:, 0].max()
    if east - west < 180 and w <= e:
        south, north = ring[:, 1].min(), ring[:, 1].max()
        both = max(0, min(n, north) - max(s, south)) * max(0, min(e, east) - max(w, west))
        share = both / max((n - s) * (e - w) + (north - south) * (east - west) - both, 1e-9)
        fits += share >= 0.5
        if share < 0.5:
            poor.append(f"{a['country']} {a['name']} {share:.2f}")
print(f"middle inside Overture's outline: {inside} of {total}. Box shares at least half with Overture's: {fits}, not {len(poor)}")
print("middle outside:", ", ".join(off[:60]))
print("box differs:", ", ".join(poor[:80]))
