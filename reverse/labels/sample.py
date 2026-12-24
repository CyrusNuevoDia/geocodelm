"""uv run --offline --no-project --with numpy python reverse/labels/sample.py

Draws the reverse benchmark's points: data/reverse/dev.jsonl and data/reverse/held.jsonl.
"""
import collections, ctypes, json

import numpy as np

from labels import DATA, LIB, RURAL, TOWN, Labels, pointer
from prepare import load_places

SEEDS = {"dev": 20261224, "held": 7_301_998}
SIZES = {"people": 1600, "land": 1200, "town border": 600, "region border": 600}
REACH = {"town border": 1.0, "region border": 5.0}
NEAR_KM = 10.0
KINDS = ["town", "rural", "unmapped"]
KM_PER_DEGREE = 6371 * np.pi / 180
CROWDED = 40_000  # people per km2. Beyond this the area is a core like Manhattan, not the city the population counts.
WESTERN_SAHARA = 27.667  # Overture draws it as part of Morocco, GeoNames as EH.


def on_sphere(rng, n, south=-90.0, north=90.0, west=-180.0, east=180.0):
    low, high = np.sin(np.radians([south, north]))
    return np.degrees(np.arcsin(rng.uniform(low, high, n))), rng.uniform(west, east, n)


def by_people(truth, rng, n):
    """Towns by population, then a uniform point inside each one's smallest area with room for its people."""
    layer = truth.town_layer
    xy, rings, areas = layer.keep
    area_of = {}
    for i, t in enumerate(truth.towns):
        chosen = area_of.get(t["place"])
        if chosen is None or t["population"] > CROWDED * truth.towns[chosen]["km2"]:
            area_of[t["place"]] = i
    homes = np.array(list(area_of.values()))
    people = np.array([truth.towns[i]["population"] for i in homes], float)
    points = []
    for town in rng.choice(homes, n, p=people / people.sum()):
        a, b = areas[town], areas[town + 1]
        corner = xy[rings[a] : rings[b]] / 2000
        (west, south), (east, north) = corner.min(0), corner.max(0)
        while True:
            lat, lng = np.round(on_sphere(rng, 1, south, north, west, east), 5)[:, 0]
            if LIB.inside(pointer(xy), pointer(rings[a : b + 1]), ctypes.c_int64(b - a), ctypes.c_double(lng * 2000), ctypes.c_double(lat * 2000)) and truth.label([lat], [lng])["kind"][0] == TOWN:
                break
        points.append((lat, lng))
    return np.array(points).T


def by_land(truth, rng, n):
    lat, lng = np.round(on_sphere(rng, n * 8), 5)
    keep = np.flatnonzero(usable(truth, lat, lng))[:n]
    return lat[keep], lng[keep]


def by_border(border, reach):
    ends = np.stack([border.xy[border.edges], border.xy[border.edges + 1]]) / 2000
    shrink = np.cos(np.radians(ends[0, :, 1]))
    length = np.hypot((ends[1, :, 0] - ends[0, :, 0]) * shrink, ends[1, :, 1] - ends[0, :, 1])
    total = np.cumsum(length)

    def draw(truth, rng, n):
        """Borders by length, then a uniform point in the circle of `reach` km around a spot on one."""
        pick = np.searchsorted(total, rng.uniform(0, total[-1], n * 4))
        spot = ends[0, pick] + (ends[1, pick] - ends[0, pick]) * rng.uniform(0, 1, len(pick))[:, None]
        away, turn = reach * np.sqrt(rng.uniform(0, 1, len(pick))) / KM_PER_DEGREE, rng.uniform(0, 2 * np.pi, len(pick))
        lat = np.round(spot[:, 1] + away * np.sin(turn), 5)
        lng = np.round(spot[:, 0] + away * np.cos(turn) / shrink[pick], 5)
        keep = np.flatnonzero(usable(truth, lat, lng) & (np.abs(lng) <= 180) & (border.km(lat, lng) <= reach))[:n]
        return lat[keep], lng[keep]

    return draw


def usable(truth, lat, lng):
    """On land, and not in Antarctica, which has no towns or regions to ask about."""
    country = truth.country_layer.containing(lat, lng)
    antarctica = next(i for i, c in enumerate(truth.countries) if c["country"] == "AQ")
    return (country >= 0) & (country != antarctica)


def km(lat, lng, lats, lngs):
    a, b = np.radians(lat), np.radians(lats)
    h = np.sin((b - a) / 2) ** 2 + np.cos(a) * np.cos(b) * np.sin(np.radians(lngs - lng) / 2) ** 2
    return 2 * 6371 * np.arcsin(np.sqrt(h))


def main():
    truth = Labels()
    places, _ = load_places()
    place_lat, place_lng = (np.array([p[k] for p in places]) for k in ["lat", "lng"])
    town_border, region_border = truth.border_layers
    areas = np.load(truth.index / "town_areas.npy")
    owner = np.repeat(np.arange(len(areas) - 1, dtype=np.int32), np.diff(truth.town_layer.keep[1][areas]))
    samplers = {"people": by_people, "land": by_land, "town border": by_border(town_border, REACH["town border"]), "region border": by_border(region_border, REACH["region border"])}
    for split, seed in SEEDS.items():
        rng = np.random.default_rng(seed)
        rows = []
        for sample, size in SIZES.items():
            lat, lng = samplers[sample](truth, rng, size)
            assert len(lat) == size, f"{sample}: {len(lat)} points"
            answer = truth.label(lat, lng)
            town_km, region_km = truth.borders(lat, lng)
            regions = truth.region_layer.containing(lat, lng, 4)
            neighbours = town_border.owners(owner, np.ascontiguousarray(lat), np.ascontiguousarray(lng), NEAR_KM, 256)
            for i in range(size):
                country, town = answer["country"][i], answer["town"][i]
                accepted = truth.countries[country]["accepted"]
                row = {"sample": sample, "lat": float(lat[i]), "lng": float(lng[i]), "kind": KINDS[answer["kind"][i]]}
                row["country"] = [*accepted, "EH"] if accepted == ["MA"] and lat[i] < WESTERN_SAHARA else accepted
                row["region"] = list(dict.fromkeys(n for r in regions[i] if r >= 0 for n in truth.regions[r]["names"])) or None
                row["town"] = {k: truth.towns[town][k] for k in ["place", "names", "lat", "lng"]} if town >= 0 else None
                if answer["kind"][i] == RURAL:
                    near = [truth.towns[t]["names"] for t in neighbours[i] if 0 <= t < len(truth.towns)]
                    near += [places[p]["names"] for p in np.flatnonzero(km(lat[i], lng[i], place_lat, place_lng) <= NEAR_KM)]
                    row["near"] = sorted({name for names in near for name in names})
                rows.append({**row, "townKm": round(float(town_km[i]), 3), "regionKm": round(float(region_km[i]), 3)})
        path = DATA / f"{split}.jsonl"
        path.unlink(missing_ok=True)
        path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows))
        path.chmod(0o444)
        print(split, len(rows), dict(collections.Counter((r["sample"], r["kind"]) for r in rows)), f"{path.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
