# /// script
# requires-python = ">=3.11"
# dependencies = ["pyarrow", "numpy"]
# ///
"""uv run forward/places/extra.py

Writes data/extra/places.jsonl: towns and villages that have a border in Overture but no entry in GeoNames.

Forward training must not see names held out for the benchmark, and those are all GeoNames names. So anything
that GeoNames already knows nearby, under any of its names, is left out here, and only this file may be used.
"""
import collections, glob, json, re, unicodedata
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import pyarrow.parquet as pq

ROOT = Path(__file__).resolve().parents[2]
NEAR_KM = 25


def fold(s):
    letters = "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c))
    return re.sub(r"[\W_]+", " ", letters.lower()).strip()


def centre(points):
    """Area centroid of the outer ring, in degrees."""
    origin = points[0].astype(float)
    x, y = (points - points[0]).astype(float).T
    cross = x * np.roll(y, -1) - np.roll(x, -1) * y
    area = cross.sum()
    if abs(area) < 1:
        return (points.mean(0) / 2000)[::-1]
    cx = ((x + np.roll(x, -1)) * cross).sum() / (3 * area)
    cy = ((y + np.roll(y, -1)) * cross).sum() / (3 * area)
    return (origin[1] + cy) / 2000, (origin[0] + cx) / 2000


def read(file):
    t = pq.read_table(file)
    p, r = t["points"].combine_chunks(), t["rings"].combine_chunks()
    at, xy, ring_at, sizes = p.offsets.to_numpy(), p.values.to_numpy(), r.offsets.to_numpy(), r.values.to_numpy()
    rows = []
    for i, (kind, name, country, region) in enumerate(zip(*(t[c].to_pylist() for c in ["subtype", "name", "country", "region"]))):
        if kind == "locality" and name:
            lat, lng = centre(xy[at[i] : at[i] + 2 * sizes[ring_at[i]]].reshape(-1, 2))
            rows.append((name, country, region, round(float(lat), 4), round(float(lng), 4)))
    return rows


def main():
    known = collections.defaultdict(list)
    for line in open(ROOT / "data/geonames/cities500.txt", encoding="utf8"):
        c = line.split("\t")
        for name in {fold(n) for n in [c[1], c[2], *c[3].split(",")]}:
            known[name].append((float(c[4]), float(c[5])))
    with ProcessPoolExecutor(4) as pool:
        areas = [row for rows in pool.map(read, sorted(glob.glob(str(ROOT / "data/overture/areas/*.parquet"))), chunksize=8) for row in rows]

    def near(name, lat, lng):
        return any(111 * np.hypot(lat - a, (lng - b) * np.cos(np.radians(lat))) < NEAR_KM for a, b in known.get(name, ()))

    kept, seen = [], set()
    for name, country, region, lat, lng in areas:
        key = (fold(name), round(lat, 1), round(lng, 1))
        # Bilingual names such as "Bozen - Bolzano" count as known if either half is.
        halves = [fold(h) for h in re.split(r"\s*[/(;]\s*|\s+-\s+", name) if fold(h)]
        if not key[0] or key in seen or any(near(n, lat, lng) for n in [key[0], *halves]):
            continue
        seen.add(key)
        kept.append({"name": name, "country": country, "region": region, "lat": lat, "lng": lng})
    kept.sort(key=lambda p: (p["country"], p["region"] or "", p["name"]))
    out = ROOT / "data/extra/places.jsonl"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("".join(json.dumps(p, ensure_ascii=False) + "\n" for p in kept), encoding="utf8")
    print(f"{len(areas):,} Overture localities, {len(kept):,} new")
    print(collections.Counter(p["country"] for p in kept).most_common(20))


if __name__ == "__main__":
    main()
