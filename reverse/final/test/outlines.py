"""Reads [[lat, lng], ...] from standard input and writes what Overture's outlines say about each point, for strips.ts."""
import json, sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "labels"))
from labels import Labels
from sample import WESTERN_SAHARA

points = json.load(sys.stdin)
if not points:
    print("[]")
    sys.exit()
truth = Labels()
lat, lng = np.array(points, float).T
answer = truth.label(lat, lng)
countries, regions, towns = truth.country_layer.containing(lat, lng, 4), truth.region_layer.containing(lat, lng, 4), truth.town_layer.containing(lat, lng, 4)
kinds = ["town", "rural", "unmapped", "sea"]
out = []
for i in range(len(points)):
    accepted = list(dict.fromkeys(c for r in countries[i] if r >= 0 for c in truth.countries[r]["accepted"]))
    if accepted == ["MA"] and lat[i] < WESTERN_SAHARA:
        accepted.append("EH")
    names = lambda rows, table: list(dict.fromkeys(n for r in rows if r >= 0 for n in table[r]["names"]))
    out.append({"country": accepted, "region": names(regions[i], truth.regions), "town": names(towns[i], truth.towns) if answer["town"][i] >= 0 else [], "kind": kinds[answer["kind"][i]]})
json.dump(out, sys.stdout, ensure_ascii=False)
