"""Places that stand in no town area, largest first: work/loose.txt (folded names) and loose.f64 (lat, lng, people).

A fifth of the people GeoNames counts live in countries whose areas Overture lacks or labels.py couldn't name, such as
Karachi. The benchmark doesn't ask for them, but people will.
"""
import collections, sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parents[1] / "labels"), str(HERE)]
from labels import Labels
from prepare import load_places
from spell import fold

places, _ = load_places()
truth = Labels()
lat, lng, people = (np.array([p[k] for p in places], float) for k in ["lat", "lng", "population"])
covered = truth.town_layer.containing(lat, lng) >= 0
kept = [i for i in np.argsort(-people, kind="stable") if not covered[i] and people[i] >= 1000]
print(len(places), "places,", covered.sum(), "covered,", len(kept), "kept,", round(people[kept].sum() / 1e6), "million people")
print({n: int((people[kept] >= n).sum()) for n in [500_000, 200_000, 100_000, 50_000, 20_000, 15_000, 10_000, 5_000]})
print([places[i]["name"] for i in kept[:40]])
(HERE.parent / "work/loose.txt").write_text("\n".join(fold(places[i]["name"]) for i in kept) + "\n")
np.array([[lat[i], lng[i], people[i]] for i in kept]).tofile(HERE.parent / "work/loose.f64")
