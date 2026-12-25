"""What the other ideas score for their bytes, on the same tuning points as plan.cpp.

Centres: the closest town, or the closest after dividing by (people / 100,000) ** power. Region and country come from
the town. Raster: one label per cell, compressed with brotli in rows of tiles.
"""
import json, subprocess, sys
from pathlib import Path

import numpy as np
from sklearn.neighbors import KDTree

W = Path(__file__).resolve().parent.parent / "work"
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "labels"))
from labels import Labels

codes = np.fromfile(W / "plan2/labels.u32", np.uint32)
country = np.fromfile(W / "plan2/country.i32", np.int32)
people = np.fromfile(W / "plan2/people.f64").reshape(-1, 4)[:60_000]
truth = codes[people[:, 2].astype(int)]
facts = np.fromfile(W / "plan2/towns.f64").reshape(-1, 3)
names = (W / "plan2/names.txt").read_text().split("\n")
sphere = lambda lat, lng: np.stack([np.cos(np.radians(lat)) * np.cos(np.radians(lng)), np.cos(np.radians(lat)) * np.sin(np.radians(lng)), np.sin(np.radians(lat))], 1) * 6371


def score(region, town):
    region_ok, town_ok = (region == truth >> 18).mean(), (town == truth & 0x3FFFF).mean()
    nation = np.zeros(1 << 14, int)
    nation[codes >> 18] = country
    return np.array([(nation[region] == nation[truth >> 18]).mean(), region_ok, town_ok]) * 100


def show(name, kilobytes, s):
    print(f"{name:34} {kilobytes:6.0f} KB  country {s[0]:.1f}  region {s[1]:.1f}  town {s[2]:.1f}  headline {s.mean():.1f}", flush=True)


truthful = Labels()
found = truthful.label(facts[:, 0], facts[:, 1])
number = {tuple(p): i for i, p in enumerate(json.loads((W / "raster2/pairs.json").read_text()))}
home = np.array([number.get((c, r), 0) for c, r in zip(found["country"].tolist(), found["region"].tolist())])
order = np.argsort(-facts[:, 2])
points = sphere(people[:, 0], people[:, 1])
for count in [20_000, 60_000, len(order)]:
    kept = order[:count]
    tree = KDTree(sphere(facts[kept, 0], facts[kept, 1]))
    far, near = tree.query(points, 200)
    text = "\n".join(names[i] for i in sorted(kept, key=lambda i: (home[i], names[i]))).encode()
    packed = len(subprocess.run(["brotli", "-c", "-q", "11"], input=text, capture_output=True).stdout) if count else 0
    size = (packed + count * 3.2) / 1000  # 2 bytes of position, a nibble of population, half a byte of region order
    for power in [0, 0.3, 0.4, 0.5]:
        reach = np.maximum(facts[kept, 2], 100) ** power
        best = kept[near[np.arange(len(near)), (far / reach[near]).argmin(1)]]
        show(f"{count} centres, power {power}", size, score(home[best], best + 1))

for step in [0.2, 0.1, 0.05, 0.025]:
    lat = np.arange(-60 + step / 2, 84, step)
    lng = np.arange(-180 + step / 2, 180, step)
    grid = np.empty((len(lat), len(lng)), np.uint32)
    for i in range(0, len(lat), 100):
        y, x = np.meshgrid(lat[i : i + 100], lng, indexing="ij")
        a = truthful.label(y.ravel(), x.ravel())
        pair = np.array([[number.get((c, r), 0) for r in range(-1, len(truthful.regions))] for c in range(-1, len(truthful.countries))]) if i == 0 else pair
        place = np.append(np.searchsorted(np.unique(truthful.place[:-1]), truthful.place[:-1]), -1) if i == 0 else place
        grid[i : i + 100] = np.where(a["country"] < 0, 0, pair[a["country"] + 1, a["region"] + 1] << 18 | place[a["town"]] + 1).reshape(y.shape)
    # Each cell says whether it repeats the one before or above. Only the others name a label.
    left = np.zeros_like(grid); left[:, 1:] = grid[:, :-1]
    above = np.zeros_like(grid); above[1:] = grid[:-1]
    kind = np.where(grid == left, 0, np.where(grid == above, 1, 2)).astype(np.uint8)
    fresh = grid[kind == 2]
    _, first = np.unique(fresh, return_index=True)
    rank = np.unique(fresh, return_inverse=True)[1].astype(np.uint32)
    parts = [np.packbits(kind.reshape(-1) > 0).tobytes(), np.packbits(kind[kind > 0] > 1).tobytes(), rank.view(np.uint8).reshape(-1, 4).T.tobytes()]
    used = np.unique(grid & 0x3FFFF)[1:]
    parts.append("\n".join(names[i - 1] for i in used).encode())
    size = sum(len(subprocess.run(["brotli", "-c", "-q", "9", "-w", "24"], input=p, capture_output=True).stdout) for p in parts) / 1000
    got = grid[((people[:, 0] + 60) / step).astype(int).clip(0, len(lat) - 1), ((people[:, 1] + 180) / step).astype(int).clip(0, len(lng) - 1)]
    show(f"raster of {step} degrees", size, score(got >> 18, got & 0x3FFFF))
