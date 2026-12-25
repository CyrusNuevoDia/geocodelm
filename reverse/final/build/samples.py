"""Draws my own points, by the judge's recipe but with other seeds: some to weight every label, some to tune on.

Writes work/mass.npz (label, share of people, and the same for the areas that areas.py added), work/tune.npz (points by
people, by land and near borders) and work/peopled.f64 (lat, lng and people of every settlement, 0 where nobody counted them).
"""
import ctypes, json, sys, time
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from world import ROOT, TOWN, World
from sample import CROWDED, by_border, by_land

WORK = HERE.parent / "work"
truth = World()
rng = np.random.default_rng(99)
places = np.unique(truth.place_id[:-1], return_inverse=True)
place_of = np.append(places[1], -1).astype(np.int64)
pairs = np.zeros((len(truth.countries) + 1, len(truth.regions) + 1), np.int64)
if (WORK / "raster2/pairs.json").exists():
    for i, (c, r) in enumerate(json.loads((WORK / "raster2/pairs.json").read_text())):
        pairs[c, r] = i


def composite(lat, lng):
    a = truth.label(lat, lng)
    return np.where(a["country"] < 0, 0, pairs[a["country"], a["region"]] << 18 | place_of[a["town"]] + 1).astype(np.uint32), a


home = {}
for i, t in enumerate(truth.towns):
    chosen = home.get(t["place"])
    if chosen is None or t["population"] > CROWDED * truth.towns[chosen]["km2"]:
        home[t["place"]] = i
homes = np.array(list(home.values()))
people = np.array([truth.towns[i]["population"] for i in homes], float)
xy, rings, areas = truth.town_layer.keep
box = np.array([[*xy[rings[areas[t]] : rings[areas[t + 1]]].min(0), *xy[rings[areas[t]] : rings[areas[t + 1]]].max(0)] for t in homes]) / 2000


def inside(home_index):
    """One uniform point in each given home area, or NaN where 60 tries weren't enough."""
    lat, lng = np.full(len(home_index), np.nan), np.full(len(home_index), np.nan)
    left = np.arange(len(home_index))
    for _ in range(60):
        b = box[home_index[left]]
        y = np.degrees(np.arcsin(rng.uniform(np.sin(np.radians(b[:, 1])), np.sin(np.radians(b[:, 3])))))
        x = rng.uniform(b[:, 0], b[:, 2])
        ok = (truth.town_layer.containing(y, x, 8) == homes[home_index[left]][:, None]).any(1)
        lat[left[ok]], lng[left[ok]] = y[ok], x[ok]
        left = left[~ok]
        if not len(left):
            break
    return lat, lng


share = people / people.sum()
draws = np.minimum(12 + (share * 3_000_000).astype(int), 4000)
which = np.repeat(np.arange(len(homes)), draws)
lat, lng = inside(which)
good = ~np.isnan(lat)
label, _ = composite(lat[good], lng[good])
weight = (share / draws)[which[good]]
labels, index = np.unique(label, return_inverse=True)
mass = np.bincount(index, weight)

# The added areas count the people of the settlements in them, and a village without a count as 30.
import pyarrow.csv as csv
names = [f"c{i}" for i in range(19)]
settled = csv.read_csv(ROOT / "data/geonames-all/populated.tsv", csv.ReadOptions(column_names=names), csv.ParseOptions(delimiter="\t", quote_char=False), csv.ConvertOptions(include_columns=["c4", "c5", "c14"], column_types={"c4": "double", "c5": "double", "c14": "int64"}))
at_lat, at_lng, count = (settled[c].to_numpy() for c in ["c4", "c5", "c14"])
extra_label, found = composite(at_lat, at_lng)
gap = found["town"] >= truth.first
extra_labels, index = np.unique(extra_label[gap], return_inverse=True)
extra = np.bincount(index, count[gap] + 30.0) / people.sum()
print("added areas", len(extra_labels), "with", round(extra.sum() * 100, 1), "% as many people as the towns")
np.stack([at_lat, at_lng, count.astype(float)], 1).tofile(WORK / "peopled.f64")
np.savez(WORK / "mass.npz", label=labels, mass=mass, extra_label=extra_labels, extra=extra)
print("mass", len(labels), mass.sum(), "points", good.sum(), flush=True)

rng = np.random.default_rng(1234)
lat, lng = inside(rng.choice(len(homes), 200_000, p=share))
good = ~np.isnan(lat)
lat, lng = lat[good], lng[good]
label, a = composite(lat, lng)
keep = a["kind"] == TOWN
sets = {"people": (lat[keep], lng[keep])}
sets["land"] = by_land(truth, rng, 60_000)
town_border, region_border = truth.border_layers
sets["town border"] = by_border(town_border, 1.0)(truth, rng, 30_000)
sets["region border"] = by_border(region_border, 5.0)(truth, rng, 30_000)
out = {}
for i, (name, (lat, lng)) in enumerate(sets.items()):
    label, a = composite(lat, lng)
    out[name] = np.stack([lat, lng, label.astype(float), a["kind"].astype(float)])
    print(name, len(lat), flush=True)
np.savez(WORK / "tune.npz", **{k.replace(" ", "_"): v for k, v in out.items()})
