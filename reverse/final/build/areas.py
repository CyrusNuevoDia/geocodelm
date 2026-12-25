"""python reverse/final/build/areas.py

Outlines of municipalities, districts and villages that reverse/labels left out because no place in cities500 has their
name. Named here after GeoNames' administrative areas and its full list of settlements, for the countries the owner asked for.

Writes data/regions/final/areas_{xy,rings,areas}.npy and areas.json, the one that should answer first.
"""
import collections, ctypes, glob, json, re, subprocess, sys, time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import pyarrow.csv as csv
import pyarrow.parquet as pq

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(ROOT / "reverse/labels"))
import labels
from labels import LIB, Labels, Layer, pointer
from prepare import bare, close, fold, km2, variants

OUT = ROOT / "data/regions/final"
OUTLINES = sorted(glob.glob(str(OUT / "overture/*.parquet")))
LEVELS = ["county", "localadmin", "locality", "macrohood", "neighborhood"]
# Where the smallest named area is a hamlet or a ward and people go by the municipality. Compared on the tuning half of
# reverse/final/test. Everywhere else the smallest named area answers.
MUNICIPALITY = dict.fromkeys("AR XK VE EE CO LT MX NO DK CR AL EC NL SE HN CU LU PA HR PT RO DO NI GR".split(), "county") | dict.fromkeys("CN CZ SK CH HT".split(), "localadmin")
CORES = labels.THREADS = 16
GEONAMES = ["id", "name", "ascii", "other", "lat", "lng", "class", "code", "country", "cc2", "a1", "a2", "a3", "a4", "people", "elevation", "dem", "zone", "date"]

BEFORE = re.compile(r"^(?:(?:the )?(?:royal |london |metropolitan )*borough of|(?:(?:rural |district )?city|town|village|(?:aboriginal )?shire|district|municipality|county|municipal district|regional municipality|rural municipality|parish|township) of|municip[íi]o (?:de la|de los|del|de|do|da)|municipio|partido de|departamento (?:de la|de los|de|del)|departamento|distrito de|cant[óo]n (?:de|del)?|comuna (?:de|del)?|commune(?: de| du| des)?|gemeente|gemeinde|gmina|comune di|comuna|municipiul|ora[șs]ul?|obshtina|op[šs]tina|op[ćc]ina|grad|d[íi]mos|bashkia(?: e)?|kreisfreie stadt|stadt|vald) +(?:d['’])?", re.I)
AFTER = re.compile(r"[ -]+(?:regional district|regional county municipality|regional|shi|ku|ch[ōo]|machi|mura|son|xian|qu|qi|zhen|xiang|jiedao|shire council|city council|regional council|council|shire|city|municipality|district|county|metropolitan borough|borough|township|rural municipality|kommune?|kunta|vald|linn|novads|pagasts|savivaldyb[ėe]|seni[ūu]nija|raion|obec|m[ěe]sto|municipality unit|d[íi]mos)$", re.I)


def plain(name):
    """A municipality without its word for one: "Dimos Alimos" -> "Alimos"."""
    short = AFTER.sub("", BEFORE.sub("", name)).strip(" -,")
    return short if len(short) > 1 else name


latin = lambda s: any(c.isalpha() for c in s) and all(ord(c) < 0x250 or 0x1E00 <= ord(c) < 0x1F00 or c in "’‘ʻʼ–" for c in s)


def read(path):
    table = pq.read_table(path, columns=["division_id", "subtype", "country", "name", "points", "rings"])
    rows = []
    for i, (level, country) in enumerate(zip(table["subtype"].to_pylist(), table["country"].to_pylist())):
        if level in LEVELS and country in COUNTRIES:
            name = table["name"][i].as_py()
            xy, rings = close(table["points"][i].values.to_numpy(), table["rings"][i].values.to_numpy())
            if name:
                rows.append({"division": table["division_id"][i].as_py(), "level": level, "country": country, "name": name, "km2": km2(xy, rings), "xy": xy, "rings": rings})
    return rows


def tables(path):
    return csv.read_csv(path, csv.ReadOptions(column_names=GEONAMES), csv.ParseOptions(delimiter="\t", quote_char=False), csv.ConvertOptions(include_columns=["id", "name", "ascii", "other", "lat", "lng", "code", "country", "a1", "a2", "a3", "a4", "people"], column_types={k: "string" for k in ["name", "ascii", "other", "code", "country", "a1", "a2", "a3", "a4"]} | {"id": "int64", "lat": "double", "lng": "double", "people": "int64"}, strings_can_be_null=False))


def link(job):
    """Each area gets the GeoNames row inside it that bears its name: a settlement if there is one, else an administrative area."""
    country, areas, sources, outlined = job
    wanted = [dict.fromkeys(fold(v) for v in [*variants(a["name"]), *(b for v in variants(a["name"]) for b in [*bare(v), plain(v)])]) for a in areas]
    parts = [{" ".join(words[i:j]) for words in [fold(a["name"]).split()] for i in range(len(words)) for j in range(i + 1, len(words) + 1)} for a in areas]
    index = {w: [] for ws in [*wanted, *parts] for w in ws if w}
    places, seats = [], {}
    for kind, rows in sources.items():
        for p in rows:
            p["kind"] = kind
            spelled = dict.fromkeys(n for n in [p["name"], p["ascii"], *p["other"].split(",")] if n)
            if kind == "settlement" and (rank := re.fullmatch(r"PPLA([2-4])", p["code"])):
                seats.setdefault((rank[1], *(p[f"a{k}"] for k in range(1, int(rank[1]) + 1))), p)
            keys = {fold(n) for n in spelled}
            if kind == "area":
                keys |= {fold(plain(n)) for n in spelled}
            for k in keys & index.keys():
                index[k].append(len(places))
            places.append(p)
    out = []
    for a, names, part in zip(areas, wanted, parts):
        xy, rings = a["xy"], a["rings"]
        (x0, y0), (x1, y1) = xy.min(0), xy.max(0)

        def holds(p):
            x, y = p["lng"] * 2000, p["lat"] * 2000
            return x0 <= x <= x1 and y0 <= y <= y1 and LIB.inside(pointer(xy), pointer(rings), ctypes.c_int64(len(rings) - 1), ctypes.c_double(x), ctypes.c_double(y))

        found = [p for p in (places[i] for i in dict.fromkeys(i for n in names if n for i in index[n])) if holds(p)]
        best = max(found, key=lambda p: (p["kind"] == "settlement", p["people"]), default=None)
        if a["level"] in ["county", "localadmin"] and not (best and best["kind"] == "settlement"):
            # "Distrito Capital de Bogotá" is Bogotá.
            within = [p for p in (places[i] for i in dict.fromkeys(i for n in part if len(n) > 3 for i in index.get(n, []))) if p["kind"] == "settlement" and re.match("PPL[AC]", p["code"]) and holds(p)]
            best = max(within, key=lambda p: p["people"], default=best)
        row = {k: a[k] for k in ["division", "level", "country", "name", "km2"]} | {"by": None, "called": a["name"] if latin(a["name"]) else None, "people": 0, "id": None, "lat": None, "lng": None}
        if best:
            called = best["name"] if latin(best["name"]) else best["ascii"] or best["name"]
            if best["kind"] == "area":
                called = plain(called)
                if m := re.fullmatch(r"ADM([2-4])", best["code"]):
                    seat = seats.get((m[1], *(best[f"a{k}"] for k in range(1, int(m[1]) + 1))))
                    # Latvian and Greek areas carry their town's name in the genitive.
                    if seat and fold(seat["name"])[:4] == fold(called)[:4]:
                        best, called = seat, seat["name"]
            row |= {"by": best["kind"], "called": called, "code": best["code"], "people": best["people"], "id": best["id"], "lat": best["lat"], "lng": best["lng"]}
        out.append(row)
    # Greek and Lithuanian outlines are named in ways GeoNames doesn't list. There the only municipality whose point is inside is the one.
    chosen = [p for p in places if p["kind"] == "area" and p["code"] in [f"ADM{k}" for k in MUNICIPAL.get(country, [])]]
    px, py = (np.array([p[k] * 2000 for p in chosen]) for k in ["lng", "lat"])
    for a, row in zip(areas, out):
        if row["by"] or a["level"] not in ["county", "localadmin", "locality"]:
            continue
        xy, rings = a["xy"], a["rings"]
        (x0, y0), (x1, y1) = xy.min(0), xy.max(0)
        near = np.flatnonzero((px >= x0) & (px <= x1) & (py >= y0) & (py <= y1))
        inside = [chosen[i] for i in near if LIB.inside(pointer(xy), pointer(rings), ctypes.c_int64(len(rings) - 1), ctypes.c_double(px[i]), ctypes.c_double(py[i]))]
        for code in [f"ADM{k}" for k in MUNICIPAL.get(country, [])]:
            of = [p for p in inside if p["code"] == code]
            if len(of) == 1:
                row |= {"by": "position", "called": plain(of[0]["name"] if latin(of[0]["name"]) else of[0]["ascii"]), "code": code, "id": of[0]["id"], "lat": of[0]["lat"], "lng": of[0]["lng"]}
                break
            if of:
                break

    # What people and the forward package call the area, where that is a city: "Göteborgs stad" is Gothenburg. So is the
    # suburb that holds the middle of a city with no outline of its own: Parramatta Park is Cairns.
    cities = [p for p in places if p["kind"] == "settlement" and p["people"] >= 5000 and p["code"] != "PPLX"]
    px, py = (np.array([p[k] * 2000 for p in cities]) for k in ["lng", "lat"])
    outlined = outlined | {row["id"] for row in out if row["by"] == "settlement"}
    for a, row in zip(areas, out):
        if not row["called"]:
            continue
        xy, rings = a["xy"], a["rings"]
        (x0, y0), (x1, y1) = xy.min(0), xy.max(0)
        near = np.flatnonzero((px >= x0) & (px <= x1) & (py >= y0) & (py <= y1))
        inside = [cities[i] for i in near if LIB.inside(pointer(xy), pointer(rings), ctypes.c_int64(len(rings) - 1), ctypes.c_double(px[i]), ctypes.c_double(py[i]))]
        if not inside:
            continue
        city = max(inside, key=lambda p: p["people"])
        main = re.fullmatch("PPL[AC]", city["code"])
        # A Chinese county's seat often lists the county among its other names, and so does a London suburb its borough.
        listed = city["other"].split(",") if main or country in ["BY", "UA", "GR", "XK", "AL", "CY"] else []
        spelled = {fold(n) for n in [city["name"], city["ascii"], *listed]}
        if country in ["CN", "JP"]:
            same = fold(row["called"]) in [fold(city["name"]), fold(city["ascii"])]
        else:
            same = any(len(n) > 3 and f" {n}" in f" {fold(called)}" for n in spelled for called in [row["called"], a["name"]])
        middle = city["people"] >= 50000 and city["people"] > 2 * row["people"] and a["km2"] < 80 and city["id"] not in outlined and (main or a["level"] not in ["county", "localadmin"])
        if city["id"] != row["id"] and latin(city["name"]) and (middle or same and row["by"] != "settlement"):
            row |= {"by": "city", "was": row["called"], "called": city["name"], "code": city["code"], "people": city["people"], "id": city["id"], "lat": city["lat"], "lng": city["lng"]}
    return out


def visible(rows, side=14):
    """Leaves out areas that the benchmark's towns cover, judged by a grid of points in each one's box."""
    truth = Labels()
    at = (np.arange(side) + 0.5) / side
    xy, rings = np.concatenate([r["xy"] for r in rows]), np.concatenate([[0], np.cumsum(np.concatenate([np.diff(r["rings"]) for r in rows]))]).astype(np.int64)
    layer = Layer(xy, rings, np.concatenate([[0], np.cumsum([len(r["rings"]) - 1 for r in rows])]).astype(np.int64))
    box = np.array([[*r["xy"].min(0), *r["xy"].max(0)] for r in rows]) / 2000
    lng = (box[:, 0, None, None] + (box[:, 2] - box[:, 0])[:, None, None] * at).repeat(side, 1).reshape(len(rows), -1)
    lat = (box[:, 1, None, None] + (box[:, 3] - box[:, 1])[:, None, None] * at[:, None]).repeat(side, 2).reshape(len(rows), -1)
    gap = truth.label(lat.ravel(), lng.ravel())["town"].reshape(lat.shape) < 0
    first = layer.containing(lat.ravel(), lng.ravel()).reshape(lat.shape) == np.arange(len(rows))[:, None]
    return [r for r, seen in zip(rows, (gap & first).sum(1)) if seen]


def main():
    began = time.time()
    say = lambda *words: print(f"{time.time() - began:5.0f}s", *words, flush=True)
    OUT.mkdir(parents=True, exist_ok=True)
    with ProcessPoolExecutor(CORES) as pool:
        rows = [row for part in pool.map(read, OUTLINES, chunksize=2) for row in part]
    say(len(rows), "outlines in", len(OUTLINES), "files")
    known = set(pq.read_table(ROOT / "data/reverse/towns.parquet", columns=["division_id"])["division_id"].to_pylist())
    by_country = collections.defaultdict(list)
    for r in rows:
        r["known"] = r["division"] in known
        by_country[r["country"]].append(r)
    say("towns already:", sum(r["known"] for r in rows))
    settled, admin = tables(ROOT / "data/geonames-all/populated.tsv"), tables(OUT / "admins.tsv")
    say(settled.num_rows, "settlements,", admin.num_rows, "administrative areas")

    import pyarrow.compute as pc
    of = lambda table, country: table.filter(pc.equal(table["country"], country)).to_pylist()
    outlined = {t["place"] for t in json.loads((ROOT / "data/reverse/index/towns.json").read_text())}
    jobs = ((c, [r for r in areas if not r["known"]], {"settlement": of(settled, c), "area": of(admin, c)}, outlined) for c, areas in sorted(by_country.items(), key=lambda kv: -len(kv[1])))
    linked = {}
    with ProcessPoolExecutor(CORES) as pool:
        for part in pool.map(link, jobs):
            linked |= {r["division"]: r for r in part}
    say("linked")

    def order(r):
        """0 for the areas that answer first, 1 for those behind them, 2 for none."""
        named, level = linked[r["division"]], MUNICIPALITY.get(r["country"])
        if not named["called"] or not (named["by"] or r["level"] == level):
            return 2
        if level:
            return 0 if r["level"] == level else 1 if r["level"] in ["county", "localadmin", "locality"] and r["country"] != "CN" else 2
        return 0

    rows = [r for r in rows if not r["known"]]
    for r in rows:
        r["order"] = order(r)
    rows = sorted((r for r in rows if r["order"] < 2), key=lambda r: (r["order"], r["km2"], r["division"]))
    rows = visible(rows)
    say(len(rows), "of them seen between the towns")
    np.save(OUT / "areas_xy.npy", np.concatenate([r["xy"] for r in rows]))
    np.save(OUT / "areas_rings.npy", np.concatenate([[0], np.cumsum(np.concatenate([np.diff(r["rings"]) for r in rows]))]).astype(np.int64))
    np.save(OUT / "areas_areas.npy", np.concatenate([[0], np.cumsum([len(r["rings"]) - 1 for r in rows])]).astype(np.int64))
    (OUT / "areas.json").write_text(json.dumps([linked[r["division"]] for r in rows], ensure_ascii=False))
    print(len(rows), "areas kept:", dict(collections.Counter(r["country"] for r in rows).most_common()))
    renamed = sorted((r for r in (linked[r["division"]] for r in rows) if r["by"] == "city"), key=lambda r: -r["people"])
    print(len(renamed), "called by their city:", "; ".join(f"{r['was']} -> {r['called']} {r['country']}" for r in renamed))
    say("done")


shared = f"import {{ COUNTRIES, LEVELS }} from {json.dumps((HERE.parent / 'test/countries.ts').as_uri())}; console.log(JSON.stringify([COUNTRIES, LEVELS]))"
COUNTRIES, MUNICIPAL = (json.loads(subprocess.run(["node", "--input-type=module", "-e", shared], check=True, capture_output=True, text=True).stdout))
if __name__ == "__main__":
    main()
