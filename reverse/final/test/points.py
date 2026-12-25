"""python reverse/final/test/points.py

The regional reverse test: data/regions/test/tuning.jsonl and held.jsonl. Run lists.ts first.

areas  points in the owner's regions, labelled by the outlines that contain them, by reverse/labels/sample.py's own rules
lists  the villages and postcodes of lists.ts, with the outlines' answer beside the lists' (field "said")
tiny   every country and dependency under 1,000 km2, exclaves, and small islands with people
"""
import collections, ctypes, hashlib, json, subprocess, sys, types
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(ROOT / "reverse/labels"))
import sample
from labels import LIB, Labels, pointer
from prepare import km2

OUT = ROOT / "data/regions/test"
PER_COUNTRY = {"people": {True: 600, False: 200}, "land": {True: 400, False: 120}}
SMALL_ISLAND = 300  # km2
ISLANDS_PER_COUNTRY = 12

EXCLAVES = """
ES Llívia 42.4645 1.9806|ES Ceuta 35.8894 -5.3198|ES Melilla 35.2937 -2.9383|IT Campione_d'Italia 45.9697 8.9711
DE Büsingen 47.6967 8.6900|DE Mützenich 50.5667 6.2167|BE Baarle-Hertog 51.4425 4.9290|AT Jungholz 47.5740 10.4470
RU Kaliningrad 54.7104 20.4522|AZ Nakhchivan 39.2089 45.4122|AO Cabinda -4.9000 12.5000|TL Oecusse -9.2000 124.3600
OM Musandam 26.1800 56.2500|OM Madha 25.2850 56.3330|AE Nahwa 25.2700 56.2850|BN Temburong 4.7080 115.0700|HR Dubrovnik 42.6500 18.0900
UZ Sokh 39.9600 71.1300|UZ Shohimardon 39.9830 71.8050|TJ Vorukh 39.8500 70.5800|KG Barak 40.6630 72.7660
US Point_Roberts 48.9850 -123.0600|US Northwest_Angle 49.3500 -95.0700|US Juneau 58.3010 -134.4200|BD Dahagram 26.3000 88.9500
LS Maseru -29.3100 27.4800|PS Gaza 31.5000 34.4600
""".replace("\n", "|")


def rng_of(name):
    return np.random.default_rng(int(hashlib.sha256(name.encode()).hexdigest()[:12], 16))


class World:
    def __init__(self, truth):
        self.truth = truth
        self.xy, self.rings, self.areas = truth.country_layer.keep
        self.nobody = [{**t, "population": 0} for t in truth.towns]

    def rows_of(self, country, shared=False):
        """The outlines of a country. Shared ones are claimed by others too, as Ceuta is."""
        return [i for i, c in enumerate(self.truth.countries) if country in (c["accepted"] if shared else (c["country"], c["accepted"][0]))]

    def rings_of(self, rows):
        return np.concatenate([np.arange(self.areas[r], self.areas[r + 1]) for r in rows]) if rows else np.array([], int)

    def km2(self, ring):
        a, b = self.rings[ring], self.rings[ring + 1]
        return km2(self.xy[a:b], np.array([0, b - a]))

    def in_ring(self, ring, lat, lng):
        two = np.ascontiguousarray(self.rings[ring : ring + 2])
        return bool(LIB.inside(pointer(self.xy), pointer(two), ctypes.c_int64(1), ctypes.c_double(lng * 2000), ctypes.c_double(lat * 2000)))

    def even(self, rows, n, rng, rings=None):
        """Even over the land of these countries: a ring by its area, then a point in it. Holes and overlaps drop out by the label."""
        rings = self.rings_of(rows) if rings is None else np.asarray(rings)
        size = np.array([self.km2(r) for r in rings])
        found, tries = [], 0
        while len(found) < n and tries < n * 300 + 3000:
            tries += 1
            ring = rings[rng.choice(len(rings), p=size / size.sum())] if len(rings) > 1 else rings[0]
            corner = self.xy[self.rings[ring] : self.rings[ring + 1]] / 2000
            (west, south), (east, north) = corner.min(0), corner.max(0)
            lat, lng = np.round(sample.on_sphere(rng, 1, south, north, west, east), 5)[:, 0]
            if self.in_ring(ring, lat, lng) and self.truth.country_layer.containing([lat], [lng])[0] in rows:
                found.append((lat, lng))
        return found

    def people(self, country, n, rng):
        towns = [t if t["accepted"][0] == country else z for t, z in zip(self.truth.towns, self.nobody)]
        if not any(t["population"] for t in towns):
            return []
        only = types.SimpleNamespace(town_layer=self.truth.town_layer, towns=towns, label=self.truth.label)
        return list(zip(*sample.by_people(only, rng, n)))


exact_km, by_latitude = sample.km, {}


def quick_km(lat, lng, lats, lngs):
    """The same numbers within 10 km, and infinity beyond. sample.py measures to every town in the world for every point."""
    if id(lats) not in by_latitude:
        order = np.argsort(lats)
        by_latitude[id(lats)] = order, lats[order]
    order, ordered = by_latitude[id(lats)]
    low, high = np.searchsorted(ordered, [lat - 0.1, lat + 0.1])
    out = np.full(len(lats), np.inf)
    out[order[low:high]] = exact_km(lat, lng, lats[order[low:high]], lngs[order[low:high]])
    return out


def labelled(truth, points):
    """Rows as in data/reverse/dev.jsonl, made by the same code."""
    lat, lng = np.array([(a, b) for a, b in points], float).T
    sample.Labels, sample.DATA, sample.km = (lambda: truth), OUT, quick_km
    sample.SEEDS, sample.SIZES = {"working": 1}, {"people": len(points)}
    sample.by_people = lambda *_: (lat, lng)
    sample.main()
    path = OUT / "working.jsonl"
    rows = [json.loads(line) for line in path.read_text().splitlines()]
    path.unlink()
    for row in rows:
        row.pop("sample")
    return rows


def tiny(world, settlements):
    truth, points, missing = world.truth, [], []
    codes = [line.split("\t") for line in open(ROOT / "data/geonames/countryInfo.txt", encoding="utf8") if not line.startswith("#")]
    for c in codes:
        code, name, km = c[0], c[4], float(c[6] or 0)
        # Uninhabited specks have no answer anyone needs.
        if km >= 1000 or not int(c[7] or 0):
            continue
        rows, rng = world.rows_of(code), rng_of(f"tiny:{code}")
        spots = world.even(rows, 5, rng) if rows else []
        towns = sorted((s for s in settlements if s[2] == code), key=lambda s: -s[4])[:4]
        spots += [(lat, lng) for lat, lng, *_ in towns if rows and truth.country_layer.containing([lat], [lng])[0] in rows]
        if not spots:
            missing.append(f"{code} {name}")
        points += [{"set": "tiny", "type": "small country", "place": f"{name}, {code}", "country_code": code, "at": p} for p in spots]
    for line in filter(None, EXCLAVES.split("|")):
        code, name, lat, lng = line.split(" ")
        lat, lng, rows = float(lat), float(lng), world.rows_of(code, shared=True)
        rings = [r for r in world.rings_of(rows) if world.in_ring(r, lat, lng)]
        inside = bool(rings and truth.country_layer.containing([lat], [lng])[0] in rows)
        if not inside:
            # Exclaves of a few hectares: the closest piece of the country, if there's one within about 10 km.
            away = {r: np.hypot(*(world.xy[world.rings[r] : world.rings[r + 1]].mean(0) / 2000 - [lng, lat])) for r in world.rings_of(rows)}
            rings = [r for r in sorted(away, key=away.get)[:1] if away[r] < 0.1]
        if not rings:
            missing.append(f"exclave {code} {name}")
            continue
        ring = min(rings, key=world.km2)
        spots = [(lat, lng)] * inside + world.even(rows, 5, rng_of(f"exclave:{code}{name}"), [ring])
        points += [{"set": "tiny", "type": "exclave", "place": f"{name.replace('_', ' ')}, {code}", "country_code": code, "at": p} for p in spots]

    # Islands: small rings of a country's outline that hold a settlement with people.
    boxes, counted = collections.defaultdict(list), 0
    owner = np.repeat(np.arange(len(world.areas) - 1), np.diff(world.areas))
    for ring in range(len(owner)):
        corner = world.xy[world.rings[ring] : world.rings[ring + 1]]
        (x0, y0), (x1, y1) = corner.min(0), corner.max(0)
        if x1 - x0 > 2000 or y1 - y0 > 2000 or world.km2(ring) > SMALL_ISLAND:
            continue
        for x in range(x0 // 1000, x1 // 1000 + 1):
            for y in range(y0 // 1000, y1 // 1000 + 1):
                boxes[x, y].append(ring)
    islands = {}
    for lat, lng, code, name, people in settlements:
        for ring in boxes.get((int(lng * 2000 // 1000), int(lat * 2000 // 1000)), []):
            if ring in islands and islands[ring][4] >= people or not world.in_ring(ring, lat, lng):
                continue
            if truth.country_layer.containing([lat], [lng])[0] == owner[ring]:
                islands[ring] = (lat, lng, code, name, people)
    by_country = collections.defaultdict(list)
    for ring, spot in islands.items():
        by_country[spot[2]].append((hashlib.sha256(f"{spot[0]},{spot[1]}".encode()).hexdigest(), ring, spot))
    for code, found in by_country.items():
        for _, ring, (lat, lng, _, name, _) in sorted(found)[:ISLANDS_PER_COUNTRY]:
            counted += 1
            spots = [(lat, lng)] + world.even([owner[ring]], 1, rng_of(f"island:{lat},{lng}"), [ring])
            points += [{"set": "tiny", "type": "small island", "place": f"{name}, {code}", "country_code": code, "at": p} for p in spots]
    print(f"{len(islands)} islands under {SMALL_ISLAND} km2 with people, {counted} used. Not in the outlines: {', '.join(missing) or 'none'}")
    return points


def main():
    shared = f"import {{ GROUPS, FOCUS }} from {json.dumps((HERE / 'countries.ts').as_uri())}; console.log(JSON.stringify([GROUPS, [...FOCUS]]))"
    groups, focus = json.loads(subprocess.run(["node", "--input-type=module", "-e", shared], check=True, capture_output=True, text=True).stdout)
    countries = [c for group in groups.values() for c in group]
    print({name: len(codes) for name, codes in groups.items()}, len(focus), "in focus")
    truth = Labels()
    by_people, world = sample.by_people, World(truth)

    points = []
    for code in countries:
        rng = rng_of(f"areas:{code}")
        rows = world.rows_of(code)
        for kind, sizes in PER_COUNTRY.items():
            n = sizes[code in focus]
            found = world.people(code, n, rng) if kind == "people" else world.even(rows, n, rng)
            points += [{"set": "areas", "type": kind, "place": code, "country_code": code, "at": p} for p in found]
    print("areas", len(points))

    lists = [json.loads(line) for line in (OUT / "lists.jsonl").read_text().splitlines()]
    lat, lng = np.array([(r["lat"], r["lng"]) for r in lists], float).T
    inside = truth.country_layer.containing(lat, lng)
    good = [i >= 0 and r["country"] in truth.countries[i]["accepted"] for i, r in zip(inside, lists)]
    dropped = collections.Counter((r["country"], r["source"]) for r, ok in zip(lists, good) if not ok)
    print("lists", sum(good), "kept; at sea or in another country by the outlines:", dict(dropped))
    points += [{"set": "lists", "type": r["sample"], "place": r["country"], "country_code": r["country"], "at": (r["lat"], r["lng"]), "said": {k: r[k] for k in ["source", "name", "municipality", "region", "town", "also"]}} for r, ok in zip(lists, good) if ok]

    populated = [line.rstrip("\n").split("\t") for line in open(OUT / "peopled.tsv", encoding="utf8")]
    points += tiny(world, [(float(c[4]), float(c[5]), c[8], c[1], int(c[14])) for c in populated])

    rows = labelled(truth, [p["at"] for p in points])
    halves = {"tuning": [], "held": []}
    order = collections.Counter()
    for point, row in zip(points, rows):
        place = point["place"]
        if point["set"] == "tiny":
            # Both halves see every tiny area.
            order[place] += 1
            odd = (int(hashlib.sha256(place.encode()).hexdigest(), 16) + order[place]) % 2
        else:
            # By a cell of about 25 km, so that a town doesn't end up in both halves.
            cell = f"{np.floor(row['lat'] * 4):.0f},{np.floor(row['lng'] * 4):.0f}"
            odd = int(hashlib.sha256(f"half:{cell}".encode()).hexdigest(), 16) % 2
        point.pop("at")
        halves["held" if odd else "tuning"].append({**point, **row})
    for name, chosen in halves.items():
        path = OUT / f"{name}.jsonl"
        path.unlink(missing_ok=True)
        path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in chosen))
        path.chmod(0o444)
        kinds = collections.Counter((r["set"], r["type"]) for r in chosen)
        print(name, len(chosen), dict(kinds), hashlib.sha256(path.read_bytes()).hexdigest())


if __name__ == "__main__":
    main()
