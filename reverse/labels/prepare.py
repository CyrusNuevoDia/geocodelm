"""uv run --offline --no-project --with pyarrow --with numpy python reverse/labels/prepare.py

Overture outlines plus GeoNames places -> data/reverse/{towns,regions}.parquet and data/reverse/index.
"""
import collections, ctypes, glob, json, re, time, unicodedata
from concurrent.futures import ProcessPoolExecutor

import numpy as np

from labels import DATA, HERE, INDEX, LIB, Labels, Layer, pointer

ROOT = HERE.parents[1]
AREAS = sorted(glob.glob(str(ROOT / "data/overture/areas/*.parquet")))
TOWN_LEVELS = {"locality", "localadmin", "county"}
COUNTRY_LEVELS = {"country", "dependency"}
# Overture's own codes for disputed and merged territories, and every ISO code we accept there. The first is the label.
ACCEPTED = {
    "XE": ["BQ"], "XS": ["BQ"], "XJ": ["SJ"], "XW": ["PS", "IL"], "XG": ["PS"], "XH": ["SY", "IL"], "XZ": ["IL", "PS"],
    "XY": ["SD", "SS"], "XT": ["EG", "SD"], "XM": ["IR", "AE"], "XN": ["IR", "AE"], "XP": ["CN", "VN", "TW"], "XR": ["VN", "CN", "PH", "MY", "TW"],
    "XC": ["CN", "IN"], "XX": ["CN", "IN"], "XQ": ["CN", "IN"], "XL": ["CN", "IN"], "XD": ["JP", "CN", "TW"], "XB": ["KR", "JP"],
    "XU": ["RU", "JP"], "XI": ["RU", "JP"], "XO": ["RU", "JP"], "XA": ["RU", "JP"],
}  # fmt: skip
PROVINCE = 20  # other towns with their own area inside a county that make it a province
# Berlin, Seoul and Hanoi are regions with no smaller area of their name. Largest region, and least share of its people in the city.
CITY_REGIONS = [(4_000, 0.3), (17_000, 0.9)]
COUNTED = 1000  # people a place needs before it counts towards coverage
COVERED = 0.7  # share of such places that must stand in a town area before "no area" can mean "no town"


def fold(text):
    text = "".join(c for c in unicodedata.normalize("NFKD", text) if not unicodedata.category(c).startswith("M")).lower()
    return " ".join("".join(c if unicodedata.category(c)[0] in "LN" else " " for c in text).split())


def script(char):
    return unicodedata.name(char, "?").split()[0]


def variants(name):
    """An Overture name and its parts: "Donostia / San Sebastián", "Bruxelles - Brussel", "Agadir ⴰⴳⴰⴷⵉⵔ أكادير"."""
    parts = [name, *re.split(r"\s*/\s*|\s+[-–]\s+|\s*[()]\s*", name)]
    runs, last = [], None
    for word in name.split():
        kind = script(next((c for c in word if c.isalpha()), "?"))
        if kind == last:
            runs[-1] += " " + word
        else:
            runs.append(word)
        last = kind
    return list(dict.fromkeys(p for p in parts + (runs if len(runs) > 1 else []) if fold(p)))


BEFORE = re.compile(r"^(city|town|municipality|royal borough|london borough) of |^(thành phố|thị xã|thị trấn|kota|kabupaten) ", re.I)
AFTER = re.compile(r" (metropolitan municipality|municipality|city|kommune|kommun)$", re.I)


def bare(name):
    """The name without its word for "town": 江油市 -> 江油, "Stockholms kommun" -> "Stockholm"."""
    if re.fullmatch(r"[\u3400-\u9fff]{3,}", name):
        return [name[:-1]] if name[-1] in "市县区旗镇乡町村區縣鎮鄉" else []
    if re.fullmatch(r"[\uac00-\ud7a3]{3,}", name):
        return [name[:-1]] if name[-1] in "시군구읍면" else []
    short = AFTER.sub("", BEFORE.sub("", name))
    return [] if short == name else [short, short.removesuffix("s")] if re.search(r"kommune?$", name, re.I) else [short]


def load_places():
    """GeoNames places and an index of their folded names."""
    places, by_name = [], collections.defaultdict(list)
    for line in open(ROOT / "data/geonames/cities500.txt", encoding="utf8"):
        c = line.rstrip("\n").split("\t")
        names = list(dict.fromkeys(n for n in [c[1], c[2], *c[3].split(",")] if n))
        for name in {fold(n) for n in names} - {""}:
            by_name[name].append(len(places))
        places.append({"id": int(c[0]), "name": c[1], "names": names, "lat": float(c[4]), "lng": float(c[5]), "country": c[8], "region": f"{c[8]}.{c[10]}", "population": int(c[14]), "section": c[7] == "PPLX"})
    return places, by_name


def close(points, sizes):
    """Repeats each ring's first point at its end, and returns the rings' offsets."""
    p = points.reshape(-1, 2)
    starts = np.concatenate([[0], np.cumsum(sizes)[:-1]])
    order = np.insert(np.arange(len(p)), starts + sizes, starts)
    return np.ascontiguousarray(p[order], np.int32), np.concatenate([[0], np.cumsum(sizes + 1)]).astype(np.int64)


def km2(xy, rings):
    x, y = np.radians(xy[:, 0] / 2000), np.sin(np.radians(xy[:, 1] / 2000))
    twice = x[:-1] * y[1:] - x[1:] * y[:-1]
    twice[rings[1:-1] - 1] = 0
    return abs(float(twice.sum())) / 2 * 6371**2


def start_worker():
    global PLACES, BY_NAME
    PLACES, BY_NAME = load_places()


def link(path):
    """Country and region rows, and the town-level rows whose name matches a place inside them.

    GeoNames calls Shibuya, Camden and the like sections of a town. They count only when they have a county of their own.
    """
    import pyarrow.parquet as pq

    kept = []
    table = pq.read_table(path)
    meta = table.select(["division_id", "subtype", "country", "region", "name"]).to_pylist()
    for i, row in enumerate(meta):
        level = row["subtype"]
        if level in TOWN_LEVELS:
            allowed = lambda names: {p for n in names for p in BY_NAME.get(fold(n), []) if level == "county" or not PLACES[p]["section"]}
            whole = variants(row["name"])
            rivals, spare = allowed(whole), allowed([b for v in whole for b in bare(v)])
            own_county = level == "localadmin" and row["country"] == "CN" and row["name"].split()[0][-1] in "县市旗"
            if not rivals and not spare and not own_county:
                continue
        elif level == "region":
            whole = variants(row["name"])
            rivals, spare, own_county = ({p for n in names for p in BY_NAME.get(fold(n), []) if not PLACES[p]["section"]} for names in [whole, [b for v in whole for b in bare(v)], []])
        elif level not in COUNTRY_LEVELS:
            continue
        points, sizes = (table[c][i].values.to_numpy() for c in ["points", "rings"])
        xy, rings = close(points, sizes)
        if level not in COUNTRY_LEVELS:
            (x0, y0), (x1, y1) = xy.min(0), xy.max(0)

            def holds(p):
                x, y = PLACES[p]["lng"] * 2000, PLACES[p]["lat"] * 2000
                return x0 <= x <= x1 and y0 <= y <= y1 and LIB.inside(pointer(xy), pointer(rings), ctypes.c_int64(len(rings) - 1), ctypes.c_double(x), ctypes.c_double(y))

            matched = [p for p in rivals if holds(p)] or [p for p in spare if holds(p)]
            if not matched and not own_county and level != "region":
                continue
            row["place"] = max(matched, key=lambda p: (not PLACES[p]["section"], PLACES[p]["population"], -PLACES[p]["id"]), default=None)
        kept.append({**row, "km2": km2(xy, rings), "points": points, "rings": sizes})
    return kept


def save_layer(prefix, rows):
    closed = [close(r["points"], r["rings"]) for r in rows]
    xy = np.concatenate([p for p, _ in closed])
    sizes = np.concatenate([np.diff(r) for _, r in closed])
    np.save(INDEX / f"{prefix}_xy.npy", xy)
    np.save(INDEX / f"{prefix}_rings.npy", np.concatenate([[0], np.cumsum(sizes)]).astype(np.int64))
    np.save(INDEX / f"{prefix}_areas.npy", np.concatenate([[0], np.cumsum([len(r) - 1 for _, r in closed])]).astype(np.int64))


def border_edges(prefix, answer):
    """Edges with land on both sides where `answer`, a function of points, differs between the two."""
    xy, rings = np.load(INDEX / f"{prefix}_xy.npy"), np.load(INDEX / f"{prefix}_rings.npy")
    edge = np.ones(len(xy), bool)
    edge[rings[1:] - 1] = False
    edge[:-1] &= (xy[1:] != xy[:-1]).any(1)
    edges, kept = np.flatnonzero(edge), []
    for part in np.array_split(edges, len(edges) // 2_000_000 + 1):
        a, b = xy[part].astype(float), xy[part + 1].astype(float)
        along, middle = b - a, (a + b) / 2
        across = np.stack([-along[:, 1], along[:, 0]], 1) / np.hypot(*along.T)[:, None]
        sides = [(middle + side * across) / 2000 for side in (1, -1)]
        (left, left_land), (right, right_land) = (answer(np.clip(s[:, 1], -90, 90), np.clip(s[:, 0], -180, 180)) for s in sides)
        kept.append(part[(left != right) & left_land & right_land])
    kept = np.concatenate(kept).astype(np.int32)
    np.save(INDEX / f"{prefix}_border.npy", kept)
    print(f"{prefix}: {len(kept):,} of {len(edges):,} edges are borders", flush=True)


def write_table(path, rows, columns):
    import pyarrow as pa
    import pyarrow.parquet as pq

    schema = {"points": pa.list_(pa.int32()), "rings": pa.list_(pa.int32())}
    pq.write_table(pa.table({c: pa.array([r[c] for r in rows], schema.get(c)) for c in columns}), path, compression="zstd")


def main():
    start = time.time()
    say = lambda *words: print(f"{time.time() - start:5.0f}s", *words, flush=True)
    INDEX.mkdir(parents=True, exist_ok=True)
    places, _ = load_places()
    with ProcessPoolExecutor(4, initializer=start_worker) as pool:
        rows = [row for part in pool.map(link, AREAS, chunksize=4) for row in part]
    say(f"{len(rows):,} areas linked")
    rows.sort(key=lambda r: (r["km2"], r["division_id"]))
    countries = [r for r in rows if r["subtype"] in COUNTRY_LEVELS]
    regions = [r for r in rows if r["subtype"] == "region"]
    towns = [r for r in rows if r["subtype"] in TOWN_LEVELS and r["place"] is not None]
    # A Chinese prefecture city holds other cities and counties. Where one has no place of its name, the prefecture isn't the answer either.
    unnamed = [r for r in rows if r["subtype"] in TOWN_LEVELS and r["place"] is None]
    say(len(countries), "countries", round(sum(r["km2"] for r in countries) / 1e6, 1), "M km2,", len(regions), "regions,", len(towns), "town areas,", len(unnamed), "unnamed counties")

    # Provinces often share their capital's name. Toledo is a town of its own, so its province doesn't stand for it.
    lat, lng = (np.array([p[k] for p in places]) for k in ["lat", "lng"])
    own = {r["place"] for r in towns if r["subtype"] != "county"}
    doubtful = [r for r in towns if r["subtype"] == "county" and r["place"] in own]
    save_layer("doubtful", doubtful)
    load = lambda n: np.load(INDEX / f"{n}.npy")
    at = np.array(sorted(own))
    inside = Layer(load("doubtful_xy"), load("doubtful_rings"), load("doubtful_areas")).containing(lat[at], lng[at], 6)
    others = collections.Counter(inside[inside >= 0].tolist())
    provinces = {id(r) for i, r in enumerate(doubtful) if others[i] > PROVINCE}
    towns = [r for r in towns if id(r) not in provinces]

    save_layer("region", countries + regions)
    xy, rings, areas = load("region_xy"), load("region_rings"), load("region_areas")
    country_layer, region_layer = Layer(xy, rings, areas[: len(countries) + 1]), Layer(xy, rings, areas[len(countries) :])
    at_region, at_country = region_layer.containing(lat, lng), country_layer.containing(lat, lng)
    people = np.bincount(at_region[at_region >= 0], [0 if p["section"] else p["population"] for p, r in zip(places, at_region) if r >= 0], len(regions))
    own = {r["place"] for r in towns}
    is_city = lambda r, all_people: r["place"] is not None and r["place"] not in own and any(r["km2"] <= size and places[r["place"]]["population"] >= max(share * all_people, 1) for size, share in CITY_REGIONS)
    cities = [{**r} for r, n in zip(regions, people) if is_city(r, n)]
    towns = sorted(towns + cities, key=lambda r: (r["km2"], r["division_id"]))
    say(len(cities), "regions are cities:", collections.Counter(r["country"] for r in cities).most_common(20))
    for file in INDEX.glob("doubtful_*.npy"):
        file.unlink()
    say(len(provinces), "provinces dropped:", collections.Counter(r["country"] for r in doubtful if id(r) in provinces).most_common(25))

    save_layer("town", towns + unnamed)
    iso = lambda r: ACCEPTED.get(r["country"], [r["country"]])
    town_layer = Layer(load("town_xy"), load("town_rings"), load("town_areas")[: len(towns) + 1])
    say("indexed")

    # A GeoNames region names an Overture one when most of it lies inside, or when it holds a fair part of it.
    admin1 = {c[0]: c[1:3] for c in (line.rstrip("\n").split("\t") for line in open(ROOT / "data/geonames/admin1CodesASCII.txt", encoding="utf8"))}
    at_town = town_layer.containing(lat, lng)
    shared = collections.Counter((int(r), p["region"]) for r, p in zip(at_region, places) if r >= 0)
    in_region, in_admin1 = collections.Counter(), collections.Counter(p["region"] for p in places)
    for (r, _), n in shared.items():
        in_region[r] += n
    for i, r in enumerate(regions):
        r["accepted"] = iso(r)
        codes = sorted((c for (j, c), n in shared.items() if j == i and c in admin1 and (n >= 0.5 * in_admin1[c] or n >= 0.2 * in_region[i])), key=lambda c: -shared[i, c])
        r["admin1"] = codes
        r["names"] = list(dict.fromkeys([*variants(r["name"]), *(n for c in codes for n in admin1[c])]))
    say("regions without a GeoNames name:", collections.Counter(r["country"] for r in regions if not r["admin1"]).most_common(20))

    coverage = collections.defaultdict(lambda: [0, 0, 0, 0])
    for i, p in enumerate(places):
        if at_country[i] >= 0 and not p["section"]:
            c = coverage[countries[at_country[i]]["country"]]
            c[2] += p["population"]
            c[3] += p["population"] * bool(at_town[i] >= 0)
            if p["population"] >= COUNTED:
                c[0] += 1
                c[1] += bool(at_town[i] >= 0)
    for r in countries:
        total, covered, people, covered_people = coverage[r["country"]]
        r |= {"accepted": iso(r), "names": variants(r["name"]), "admin1": [], "places": total, "places_covered": covered, "people": people, "people_covered": covered_people}
        r["mapped"] = total > 0 and covered >= COVERED * total

    for r in towns:
        p = places[r["place"]]
        r |= {"accepted": iso(r), "place_name": p["name"], "names": list(dict.fromkeys([*variants(r["name"]), *p["names"]])), "lat": p["lat"], "lng": p["lng"], "population": p["population"]}
        r["home_region"] = int(at_region[r["place"]])
        r["place_index"], r["place"] = r["place"], p["id"]
    dump = lambda name, items, keys: (INDEX / f"{name}.json").write_text(json.dumps([{k: r[k] for k in keys} for r in items], ensure_ascii=False))
    dump("countries", countries, ["country", "accepted", "name", "names", "km2", "mapped", "places", "places_covered", "people", "people_covered"])
    dump("regions", regions, ["division_id", "country", "accepted", "name", "names", "admin1", "km2"])
    dump("towns", towns, ["division_id", "subtype", "country", "accepted", "name", "place", "place_name", "names", "lat", "lng", "population", "km2", "home_region"])
    shared_columns = ["division_id", "subtype", "country", "accepted", "name", "names", "km2"]
    write_table(DATA / "regions.parquet", countries + regions, [*shared_columns, "admin1", "points", "rings"])
    write_table(DATA / "towns.parquet", towns, [*shared_columns, "place", "place_name", "lat", "lng", "population", "home_region", "points", "rings"])
    write_table(DATA / "unnamed.parquet", unnamed, ["division_id", "subtype", "country", "name", "km2", "points", "rings"])
    say("tables written")

    truth = Labels()

    def region_answer(lat, lng):
        country, region = truth.country_layer.containing(lat, lng), truth.region_layer.containing(lat, lng)
        return country * 10_000 + region, country >= 0

    border_edges("region", region_answer)
    border_edges("town", lambda lat, lng: (truth.place[truth.town(lat, lng)[0]], truth.country_layer.containing(lat, lng) >= 0))
    say("done")


if __name__ == "__main__":
    main()
