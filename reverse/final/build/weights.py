"""python build/weights.py <1 or 2>

Flattens what plan.cpp needs into work/plan<cell>: a table of labels, their names and facts, and my tuning points.
"""
import collections, json, sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from world import ROOT, World
from spell import fold

W = Path(__file__).resolve().parent.parent / "work"
INDEX = Path(__file__).resolve().parents[3] / "data/reverse/index"
cell = sys.argv[1]
out = W / f"plan{cell}"
out.mkdir(exist_ok=True)

# samples.py numbered its (country, region) pairs like the coarse raster, so that numbering is the common one.
pairs = json.loads((W / "raster2/pairs.json").read_text())
number = {tuple(p): i for i, p in enumerate(pairs)}
own = json.loads((W / f"raster{cell}/pairs.json").read_text())
for p in map(tuple, own):
    if p not in number:
        number[p] = len(pairs)
        pairs.append(p)
common = np.array([number[tuple(p)] for p in own], np.uint32)
pairs = np.array(pairs)

label = np.fromfile(W / f"graph{cell}_face_label.u32", np.uint32)
label = common[label >> 18] << 18 | label & 0x3FFFF
used, index = np.unique(label, return_inverse=True)
km2 = np.bincount(index, np.fromfile(W / f"graph{cell}_face_area.f32", np.float32))
sampled = np.load(W / "mass.npz")
mass = dict(zip(sampled["label"].tolist(), sampled["mass"].tolist()))
used.astype(np.uint32).tofile(out / "labels.u32")
np.array([mass.get(int(l), 0.0) for l in used]).astype(np.float32).tofile(out / "mass.f32")
extra = dict(zip(sampled["extra_label"].tolist(), sampled["extra"].tolist()))
np.array([extra.get(int(l), 0.0) for l in used]).astype(np.float32).tofile(out / "extra.f32")
km2.astype(np.float32).tofile(out / "km2.f32")
index.astype(np.int32).tofile(out / "face_label.i32")
pairs[used >> 18, 0].astype(np.int32).tofile(out / "country.i32")
(pairs[:, 1] >= 0).astype(np.int32).tofile(out / "region_known.i32")
print(len(used), "labels,", round(km2[1:].sum()), "km2 of land,", sampled["mass"][~np.isin(sampled["label"], used)].sum(), "of people on labels the raster missed")

tune = np.load(W / "tune.npz")
for name in tune.files:
    points = tune[name]
    points[2] = np.searchsorted(used, points[2])
    points.T.astype(np.float64).tofile(out / f"{name}.f64")

# Places in no town area, as a share of the people in towns: the label they stand on, and their share.
loose = np.fromfile(W / "loose.f64").reshape(-1, 3)
truth = World()
found = truth.label(loose[:, 0], loose[:, 1])
total = sum({t["place"]: t["population"] for t in truth.towns}.values())
at = np.array([number.get((c, r), 0) for c, r in zip(found["country"].tolist(), found["region"].tolist())]) << 18
known = np.isin(at, used)
np.stack([np.searchsorted(used, at[known]).astype(float), loose[known, 2] / total], 1).tofile(out / "uncovered.f64")
print(known.mean(), "of places outside towns placed")

countries, regions, towns = (json.loads((INDEX / f"{n}.json").read_text()) for n in ["countries", "regions", "towns"])
by_place = {t["place"]: t for t in [*reversed(truth.gaps), *towns]}
rows = [by_place[p] for p in np.load(W / f"raster{cell}/places.npy").tolist()]
latin = lambda s: any(c.isalpha() for c in s) and all(ord(c) < 0x250 or 0x1E00 <= ord(c) < 0x1F00 or c in "’‘ʻʼ–" for c in s)


admin1 = {c[0]: c[1] for c in (line.split("\t") for line in open(ROOT / "data/geonames/admin1CodesASCII.txt", encoding="utf8"))}
sharing = collections.Counter(r["admin1"][0] for r in regions if r["admin1"])


def region_name(r):
    """GeoNames' name, which the forward packages give, where it means this region alone. Else Overture's first in Latin
    letters, since town names are too. Eight regions have none."""
    if r < 0:
        return ""
    codes, names = regions[r]["admin1"], regions[r]["names"]
    if codes and sharing[codes[0]] == 1:
        return admin1[codes[0]]
    return next((n for n in names if latin(n)), names[0])


(out / "names.txt").write_text("\n".join(fold(t["place_name"]) for t in rows) + "\n")
(out / "names_plain.txt").write_text("\n".join(t["place_name"] for t in rows))
(out / "regions.txt").write_text("\n".join(fold(region_name(r)) for r in pairs[:, 1]) + "\n")
(out / "countries.txt").write_text("\n".join(c["accepted"][0] for c in countries) + "\n")
np.array([[t["lat"], t["lng"], t["population"]] for t in rows]).astype(np.float64).tofile(out / "towns.f64")
