"""Labels as reverse/labels has them, and in the gaps between its towns the municipalities and districts of areas.py.

A town of the benchmark always wins, so nothing here can turn a right answer into a wrong one, except where the benchmark
says "no town" in a country it knows well and an area of areas.py has a name for the place.
"""
import json, os, sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path[:0] = [str(ROOT / "reverse/labels"), str(HERE)]
import labels
from labels import TOWN, Labels, Layer, pointer

labels.THREADS = os.cpu_count()
AREAS = ROOT / "data/regions/final"
NAMELESS = 10**9  # ids of areas that GeoNames doesn't have start here


class World(Labels):
    def __init__(self):
        super().__init__()
        self.first = len(self.towns)
        rows = json.loads((AREAS / "areas.json").read_text())
        load = lambda part: np.load(AREAS / f"areas_{part}.npy")
        self.gap_layer = Layer(load("xy"), load("rings"), load("areas"))
        self.gaps = [{"place": r["id"] or NAMELESS + i, "place_name": r["called"], "lat": r["lat"], "lng": r["lng"], "population": r["people"], "country": r["country"], "km2": r["km2"]} for i, r in enumerate(rows)]
        self.layers = [self.town_layer, self.region_layer, self.country_layer, self.unnamed_layer, self.gap_layer]
        self.region_country = np.array([r["country"] for r in self.regions])
        self.country_code = np.array([c["country"] for c in self.countries])
        # By row: the benchmark's towns, the gaps, and -1 for none.
        self.place_id = np.array([t["place"] for t in [*self.towns, *self.gaps]] + [-1])

    def label(self, lat, lng):
        answer = super().label(lat, lng)
        open_ = np.flatnonzero((answer["town"] < 0) & (answer["country"] >= 0))
        if len(open_):
            found = self.gap_layer.containing(np.asarray(lat)[open_], np.asarray(lng)[open_])
            answer["town"][open_] = np.where(found >= 0, found + self.first, -1)
        # A country's outline can reach past those of its regions, as on a spit. The region close by holds there, but not in
        # Greenland, whose national park is in no region.
        lost = np.flatnonzero((answer["region"] < 0) & (answer["country"] >= 0))
        lost = lost[np.isin(self.country_code[answer["country"][lost]], np.setdiff1d(self.region_country, ["GL"]))]
        for far in [0.003, 0.01, 0.03, 0.1]:
            for north, east in [(0, 1), (0, -1), (1, 0), (-1, 0), (0.7, 0.7), (0.7, -0.7), (-0.7, 0.7), (-0.7, -0.7)]:
                if not len(lost):
                    break
                found = self.region_layer.containing(np.asarray(lat)[lost] + far * north, np.asarray(lng)[lost] + far * east / np.cos(np.radians(np.asarray(lat)[lost])))
                same = (found >= 0) & (self.region_country[found] == self.country_code[answer["country"][lost]])
                answer["region"][lost[same]] = found[same]
                lost = lost[~same]
        return answer
