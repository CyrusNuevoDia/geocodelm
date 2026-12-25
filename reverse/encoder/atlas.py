"""The map to encode: labels, town centres, tiles, and points drawn like the benchmark's (with other seeds)."""
import ctypes, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "labels"))
import labels as truth_labels

LIB = ctypes.CDLL(str(HERE / "work/codec.dylib"))
LIB.layer_new.restype = LIB.border_new.restype = ctypes.c_void_p
truth_labels.LIB = LIB
pointer = truth_labels.pointer
ROWS, UNIT, K, THREADS = 128, 1024, 11, 4
CROWDED = 40_000
LEFT_OUT = 1 << 24
COLS = np.maximum(1, np.round(2 * ROWS * np.cos(np.radians((np.arange(ROWS) + 0.5) * 180 / ROWS - 90)))).astype(np.int32)
ROW_START = np.concatenate([[0], np.cumsum(COLS)]).astype(np.int32)


def tile_of(lat, lng):
    y = np.clip((np.asarray(lat) + 90) * ROWS / 180, 0, ROWS - 1e-9)
    row = y.astype(np.int32)
    x = np.clip((np.asarray(lng) + 180) / 360 * COLS[row], 0, COLS[row] - 1e-9)
    return ROW_START[row] + x.astype(np.int32), x % 1, y % 1


def on_sphere(rng, n, south=-90.0, north=90.0, west=-180.0, east=180.0):
    return np.degrees(np.arcsin(rng.uniform(np.sin(np.radians(south)), np.sin(np.radians(north)), n))), rng.uniform(west, east, n)


class World(ctypes.Structure):
    _fields_ = [("towns", ctypes.c_int32), ("sea", ctypes.c_int32), ("rural_depth", ctypes.c_int32)] + [
        (name, ctypes.c_void_p) for name in ["cols", "row_start", "tile_town", "town_tile", "cx", "cy", "pop", "depth", "region"]
    ]


class Atlas:
    def __init__(self):
        truth = self.truth = truth_labels.Labels()
        rows = truth.towns
        places, first, label = np.unique([t["place"] for t in rows], return_index=True, return_inverse=True)
        n = len(places)
        population = np.array([t["population"] for t in rows], float)
        km2 = np.array([t["km2"] for t in rows])
        # The area its people live in, as the benchmark draws them.
        home = np.full(n, -1)
        for i, place in enumerate(label):
            if home[place] < 0 or population[i] > CROWDED * km2[home[place]]:
                home[place] = i
        lat, lng = (np.array([rows[i][k] for i in home]) for k in ["lat", "lng"])
        tile, fx, fy = tile_of(lat, lng)
        order = np.lexsort((self.morton(fx, fy), tile))
        rank = np.empty(n, np.int32)
        rank[order] = np.arange(n)
        self.regions, self.countries = truth.regions, truth.countries
        self.all = dict(home=home[order], tile=tile[order].astype(np.int32), fx=fx[order], fy=fy[order], population=population[home][order], km2=km2[home][order])
        self.row_place = np.append(rank[label], -1)  # each area's town, before any are left out
        self.county = np.append(truth.county[:-1], False).astype(np.uint8)
        # Backgrounds are the regions, then countries where no region is mapped, in order of country.
        rows_ = truth.regions + truth.countries
        self.background_rows = sorted(range(len(rows_)), key=lambda i: (rows_[i]["accepted"][0] if "accepted" in rows_[i] else rows_[i]["country"], i >= len(truth.regions), rows_[i]["name"]))
        self.background = np.empty(len(rows_), np.int32)
        self.background[self.background_rows] = np.arange(len(rows_))
        country = {c["country"]: len(truth.regions) + i for i, c in enumerate(truth.countries)}
        home_region = lambda t: t["home_region"] if t["home_region"] >= 0 else country[t["country"]]
        self.all["ground"] = self.background[[home_region(rows[i]) for i in self.all["home"]]]
        self.keep(np.ones(n, bool))
        path = HERE / "work/crowd.npy"
        if not path.exists():
            np.save(path, self.crowd(np.random.default_rng(31)))
        self.all["crowd"] = np.load(path)
        self.keep(np.ones(n, bool))

    def keep(self, mask):
        """Ships only these towns. Points in the others become free choices within their region."""
        for name, values in self.all.items():
            setattr(self, name, np.ascontiguousarray(values[mask]))
        self.n = int(mask.sum())
        self.sea = self.n + len(self.background)
        self.region = (self.n + self.ground).astype(np.int32)
        self.region_label = (self.n + self.background).astype(np.int32)
        label = np.where(mask, np.cumsum(mask) - 1, LEFT_OUT | (self.n + self.all["ground"]))
        self.town_label = np.append(label[self.row_place[:-1]], -1).astype(np.int32)
        layers = [self.truth.country_layer, self.truth.region_layer, self.truth.town_layer, self.truth.unnamed_layer]
        LIB.truth_set(*(layer.handle for layer in layers), pointer(self.town_label), pointer(self.county), self.sea + 1, pointer(self.region_label))
        self.set_world(np.full(self.n, 8))

    @staticmethod
    def morton(fx, fy):
        x, y, out = (fx * UNIT).astype(int), (fy * UNIT).astype(int), 0
        for bit in range(10):
            out = out | (x >> bit & 1) << 2 * bit | (y >> bit & 1) << 2 * bit + 1
        return out

    def set_world(self, depth, rural_depth=16, coast=6, always=4, blur=0, pop_step=0.5):
        """depth: per town, in half levels. blur: low bits dropped from town positions. pop_step: of log2 population."""
        self.blur, self.pop_step = blur, pop_step
        cut = lambda f: (((f * UNIT).astype(int) >> blur << blur) + (1 << blur >> 1)).astype(np.uint16)
        self.depth = np.ascontiguousarray(depth, np.uint8)
        self.arrays = dict(
            cols=COLS, row_start=ROW_START, tile_town=np.searchsorted(self.tile, np.arange(ROW_START[-1] + 1)).astype(np.int32), town_tile=self.tile,
            cx=cut(self.fx), cy=cut(self.fy), pop=self.shipped_pop(), depth=self.depth, region=self.region,
        )
        self.world = World(self.n, self.sea, rural_depth, *(a.ctypes.data for a in self.arrays.values()))
        LIB.world_set(ctypes.byref(self.world))
        ctypes.c_int.in_dll(LIB, "COAST").value, ctypes.c_int.in_dll(LIB, "ALWAYS").value = coast, always

    def shipped_pop(self):
        return (np.round(np.log2(1 + self.population) / self.pop_step) * self.pop_step).astype(np.float32)

    def label(self, lat, lng):
        lat, lng = np.ascontiguousarray(lat, float), np.ascontiguousarray(lng, float)
        out = np.empty(len(lat), np.int32)
        work = lambda a: LIB.true_labels(pointer(lat[a : a + 20000]), pointer(lng[a : a + 20000]), ctypes.c_int64(len(lat[a : a + 20000])), pointer(out[a : a + 20000]))
        with ThreadPoolExecutor(THREADS) as pool:
            list(pool.map(work, range(0, len(lat), 20000)))
        return out

    # Points

    def inside(self, rng, pick):
        """A point in each picked town, kept where some town is the answer."""
        layer, home, n = self.truth.town_layer, self.all["home"], len(pick)
        xy, rings, areas = layer.keep
        if not hasattr(self, "boxes"):
            self.boxes = np.array([[*(c := xy[rings[areas[i]] : rings[areas[i + 1]]]).min(0), *c.max(0)] for i in home]) / 2000
        lat, lng, left = np.empty(n), np.empty(n), np.arange(n)
        for _ in range(60):
            w, s, e, north = self.boxes[pick[left]].T
            a, b = on_sphere(rng, len(left), s, north, w, e)
            hit = (layer.containing(a, b, 8) == home[pick[left]][:, None]).any(1)
            lat[left[hit]], lng[left[hit]] = a[hit], b[hit]
            left = left[~hit]
            if not len(left): break
        keep = np.setdiff1d(np.arange(n), left)
        label = self.label(lat[keep], lng[keep])
        town = (label < self.n) | (label >= LEFT_OUT)
        return lat[keep][town], lng[keep][town], label[town], pick[keep][town]

    def people(self, rng, n):
        """Towns by population, then a point inside each."""
        people = self.all["population"]
        return self.inside(rng, rng.choice(len(people), n, p=people / people.sum()))[:3]

    def crowd(self, rng):
        """The share of people the benchmark would place under each label. A district inside a city gets its part of the city."""
        people = self.all["population"] / self.all["population"].sum()
        draws = np.clip((people * 2e6).astype(int), 8, 4000)
        share = np.zeros(len(people))
        pick = np.repeat(np.arange(len(people)), draws)
        for part in np.array_split(pick, 8):
            lat, lng, label, town = self.inside(rng, part)
            kept = np.bincount(town, minlength=len(people))
            np.add.at(share, label, people[town] / kept[town])
        return share

    def land(self, rng, n):
        lat, lng = on_sphere(rng, n * 5, south=-60)
        keep = np.flatnonzero(self.truth.country_layer.containing(lat, lng) >= 0)[:n]
        return lat[keep], lng[keep], self.label(lat[keep], lng[keep])

    def border(self, rng, n, reach=1.0, which=0):
        """Points within `reach` km of town borders (or region borders), by border length."""
        border = self.truth.border_layers[which]
        a, b = border.xy[border.edges] / 2000, border.xy[border.edges + 1] / 2000
        shrink = np.cos(np.radians(a[:, 1]))
        total = np.cumsum(np.hypot((b[:, 0] - a[:, 0]) * shrink, b[:, 1] - a[:, 1]))
        pick = np.searchsorted(total, rng.uniform(0, total[-1], n))
        spot = a[pick] + (b[pick] - a[pick]) * rng.uniform(0, 1, n)[:, None]
        away, turn = reach * np.sqrt(rng.uniform(0, 1, n)) / 111.2, rng.uniform(0, 2 * np.pi, n)
        lat, lng = np.clip(spot[:, 1] + away * np.sin(turn), -89.9, 89.9), np.clip(spot[:, 0] + away * np.cos(turn) / shrink[pick], -179.999, 179.999)
        keep = self.truth.country_layer.containing(lat, lng) >= 0
        return lat[keep], lng[keep], self.label(lat[keep], lng[keep])
