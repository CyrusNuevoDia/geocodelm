"""python build/cities.py   ->   work/cities.{txt,f64} and work/settled{1,2}.f64

The cities plan.cpp may give a circle: lat, lng, people and rank, highest rank first. And the rank of the settlement each area is
named after. Rank is people, twice over in the seat of a country or region: GeoNames counts more in Camayenne than in Conakry. A district or
municipality that is only an administrative area counts none, however many live in it: Kirklees gives way to Huddersfield.
"""
import json, sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
ROOT, WORK = HERE.parents[2], HERE.parent / "work"
sys.path.insert(0, str(HERE))
from spell import fold

WORK.mkdir(exist_ok=True)
rows = [line.split("\t") for line in open(ROOT / "data/geonames/cities500.txt", encoding="utf8")]
rank = lambda c: int(c[14]) * (2 if c[7] in ["PPLC", "PPLA"] else 1)
people = {int(c[0]): rank(c) for c in rows}
# PPLX is part of a city, and often carries the population of the whole.
cities = sorted((c for c in rows if c[7] != "PPLX" and int(c[14]) >= 1000), key=lambda c: -rank(c))
(WORK / "cities.txt").write_text("\n".join(fold(c[1]) for c in cities) + "\n")
np.array([[float(c[4]), float(c[5]), int(c[14]), rank(c)] for c in cities]).tofile(WORK / "cities.f64")
for r in json.loads((ROOT / "data/regions/final/areas.json").read_text()):
    if r["id"] and r["by"] in ["settlement", "city"]:
        people.setdefault(r["id"], r["people"])
for cell in "12":
    places = np.load(HERE.parents[1] / f"final/work/raster{cell}/places.npy").tolist()
    np.array([people.get(p, 0) for p in places], float).tofile(WORK / f"settled{cell}.f64")
print(len(cities), "cities;", len(places), "places with areas,", sum(p in people for p in places), "of them settlements")
