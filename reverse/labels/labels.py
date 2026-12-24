"""Labels any number of points with their country, region and town. Needs numpy and clang, nothing else.

    from labels import Labels, TOWN, RURAL, UNMAPPED, NOWHERE
    truth = Labels()
    answer = truth.label(lat, lng)           # arrays of the same length: country, region, town, kind
    truth.towns[answer["town"][0]]           # {name, names, place, accepted, home_region, lat, lng, population, ...}
    town_km, region_km = truth.borders(lat, lng)

country, region and town are row numbers into truth.countries, truth.regions and truth.towns, or -1.
A row's "country" is Overture's code, such as XW for the West Bank. accepted[0] is the ISO code to answer with.
prepare.py writes the files this reads.
"""
import ctypes, json, subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
DATA = HERE.parents[1] / "data/reverse"
INDEX = DATA / "index"
THREADS = 4
TOWN, RURAL, UNMAPPED, NOWHERE = range(4)
CAP_KM = 25.0


def library():
    source, built = HERE / "areas.c", HERE / "areas.dylib"
    if not built.exists() or built.stat().st_mtime < source.stat().st_mtime:
        partial = built.with_suffix(".partial")
        subprocess.run(["clang", "-O3", "-march=native", "-shared", "-fPIC", "-o", partial, source], check=True)
        partial.replace(built)
    lib = ctypes.CDLL(str(built))
    lib.layer_new.restype = lib.border_new.restype = ctypes.c_void_p
    return lib


LIB = library()
pointer = lambda a: a.ctypes.data_as(ctypes.c_void_p)


def in_threads(work, n, chunk=50_000):
    if n <= chunk:
        return work(0, n)
    with ThreadPoolExecutor(THREADS) as pool:
        list(pool.map(lambda at: work(at, min(at + chunk, n)), range(0, n, chunk)))


class Layer:
    """Areas sorted smallest first, over closed rings in one shared point array."""

    def __init__(self, xy, rings, area_rings):
        self.keep = xy, rings, area_rings
        self.size = len(area_rings) - 1
        self.handle = ctypes.c_void_p(LIB.layer_new(pointer(xy), pointer(rings), pointer(area_rings), ctypes.c_int32(self.size)))

    def containing(self, lat, lng, most=1):
        lat, lng = np.ascontiguousarray(lat, np.float64), np.ascontiguousarray(lng, np.float64)
        out = np.empty((len(lat), most), np.int32)
        in_threads(lambda a, b: LIB.layer_locate(self.handle, pointer(lat[a:b]), pointer(lng[a:b]), ctypes.c_int64(b - a), most, pointer(out[a:b])), len(lat))
        return out[:, 0] if most == 1 else out


class Border:
    def __init__(self, xy, edges):
        self.keep = xy, edges
        self.edges = edges
        self.xy = xy
        self.handle = ctypes.c_void_p(LIB.border_new(pointer(xy), pointer(edges), ctypes.c_int64(len(edges))))

    def km(self, lat, lng, cap=CAP_KM):
        lat, lng = np.ascontiguousarray(lat, np.float64), np.ascontiguousarray(lng, np.float64)
        out = np.empty(len(lat), np.float32)
        in_threads(lambda a, b: LIB.border_km(self.handle, pointer(lat[a:b]), pointer(lng[a:b]), ctypes.c_int64(b - a), ctypes.c_double(cap), pointer(out[a:b])), len(lat), 5000)
        return out

    def owners(self, owner, lat, lng, reach, most):
        out = np.empty((len(lat), most), np.int32)
        LIB.border_owners(self.handle, pointer(owner), pointer(lat), pointer(lng), ctypes.c_int64(len(lat)), ctypes.c_double(reach), most, pointer(out))
        return out


class Labels:
    def __init__(self, index=INDEX):
        load = lambda name: np.load(index / f"{name}.npy", mmap_mode="r")
        self.index = index
        self.countries, self.regions, self.towns = (json.loads((index / f"{n}.json").read_text()) for n in ["countries", "regions", "towns"])
        xy, rings, areas = (load(f"region_{part}") for part in ["xy", "rings", "areas"])
        split = len(self.countries)
        self.country_layer = Layer(xy, rings, areas[: split + 1])
        self.region_layer = Layer(xy, rings, areas[split:])
        xy, rings, areas = (load(f"town_{part}") for part in ["xy", "rings", "areas"])
        split = len(self.towns)
        self.town_layer = Layer(xy, rings, areas[: split + 1])
        self.unnamed_layer = Layer(xy, rings, areas[split:])
        self.county = np.array([t["subtype"] == "county" for t in self.towns] + [False])
        self.mapped = np.array([c["mapped"] for c in self.countries] + [False])
        self.place = np.array([t["place"] for t in self.towns] + [-1])
        self._borders = None

    def town(self, lat, lng):
        """The town at each point, and whether a county without a known name hides it."""
        town = self.town_layer.containing(lat, lng)
        hidden = (self.unnamed_layer.containing(lat, lng) >= 0) & ((town < 0) | self.county[town])
        return np.where(hidden, -1, town), hidden

    def label(self, lat, lng):
        country = self.country_layer.containing(lat, lng)
        region = self.region_layer.containing(lat, lng)
        town, hidden = self.town(lat, lng)
        kind = np.where(country < 0, NOWHERE, np.where(town >= 0, TOWN, np.where(self.mapped[country] & ~hidden, RURAL, UNMAPPED)))
        return {"country": country, "region": region, "town": np.where(country < 0, -1, town), "kind": kind}

    @property
    def border_layers(self):
        if self._borders is None:
            load = lambda name: np.load(self.index / f"{name}.npy", mmap_mode="r")
            self._borders = [Border(load(f"{layer}_xy"), load(f"{layer}_border")) for layer in ["town", "region"]]
        return self._borders

    def borders(self, lat, lng, cap=CAP_KM):
        """Km to the nearest place where the right town changes, and where the region or country does. Coasts don't count."""
        return tuple(border.km(lat, lng, cap) for border in self.border_layers)
