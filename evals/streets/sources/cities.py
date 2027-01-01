"""Match GeoNames city centres to November Overture administrative boundaries."""

import argparse
import json
import math
import re
import unicodedata
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import pyarrow.parquet as pq
import shapely as sh
from snapshot import (
    AREAS,
    COUNTRIES,
    GEONAMES,
    SHA256,
    require_files,
    verify,
    write_snapshot,
)

PRIORITY = {
    "locality": 0,
    "localadmin": 1,
    "county": 2,
    "region": 3,
    "country": 4,
    "dependency": 4,
}
PLACES = {"PPL", "PPLA", "PPLA2", "PPLA3", "PPLA4", "PPLA5", "PPLC", "PPLG"}


def fold(name):
    return "".join(
        c for c in unicodedata.normalize("NFKD", name.casefold()) if c.isalnum()
    )


def names(name):
    # The municipality may include an administrative prefix or suffix.
    yield fold(name)
    clean = re.sub(
        "^(?:city of|municipality of|città di|comune di|stad|town of|gemeinde|kreisfreie stadt|"
        "commune de|gmina|stadt|stadtgemeinde|ciudad de|municipio de|ville de|cité de) ",
        "",
        name.lower(),
    )
    clean = re.sub(
        r"(?: municipality| kommun| kommune| city| город| stad| sar|\s*\(.+\)|市|區|区|町|市區|都市)$",
        "",
        clean,
    )
    yield fold(clean)


def centres():
    result = {}
    with GEONAMES.open() as src:
        for line in src:
            a = line.rstrip().split("\t")
            pop = int(a[14])
            if a[8] not in COUNTRIES or pop < 20_000 or a[7] not in PLACES:
                continue
            aliases = {
                s for name in [a[1], a[2], *a[3].split(",")] for s in names(name) if s
            }
            result[int(a[0])] = {
                "id": int(a[0]),
                "name": a[1],
                "cc": a[8],
                "pop": pop,
                "x": float(a[5]),
                "y": float(a[4]),
                "aliases": aliases,
            }
    return result


def init():
    global cities, lookup
    cities = centres()
    lookup = defaultdict(set)
    for c in cities.values():
        for name in c["aliases"]:
            lookup[c["cc"], name].add(c["id"])


def candidates(part):
    for j, row in enumerate(part.to_pylist()):
        if (
            row["subtype"] not in PRIORITY
            or not row["names"]
            or not row["names"]["primary"]
        ):
            continue
        # HK and SG may have only a single administrative polygon.
        if row["subtype"] in ("country", "dependency") and row["country"] not in (
            "HK",
            "SG",
        ):
            continue
        b = row["bbox"]
        matches = set.union(
            *(
                lookup.get((row["country"], k), set())
                for k in names(row["names"]["primary"])
            )
        )
        for gid in matches:
            c = cities[gid]
            if b["xmin"] <= c["x"] <= b["xmax"] and b["ymin"] <= c["y"] <= b["ymax"]:
                yield gid, j, row


def file_matches(path):
    by_id = defaultdict(list)
    columns = [
        "country",
        "names.primary",
        "region",
        "subtype",
        "division_id",
        "bbox",
        "is_land",
    ]
    with pq.ParquetFile(path) as file:
        for i in range(file.num_row_groups):
            found = list(candidates(file.read_row_group(i, columns=columns)))
            if not found:
                continue
            blobs = file.read_row_group(i, columns=["geometry"]).column(0)
            for gid, j, row in found:
                c = cities[gid]
                geo = sh.from_wkb(blobs[j].as_py())
                if not sh.contains_xy(geo, c["x"], c["y"]):
                    continue
                if not sh.is_valid(geo):
                    geo = sh.make_valid(geo)
                # Simplify to about one metre while preserving holes.
                geo = sh.simplify(geo, 0.000008)
                km2 = geo.area * 111.195**2 * math.cos(math.radians(c["y"]))
                if not (1 <= km2 <= 14_000 and 30 <= c["pop"] / km2 <= 60_000):
                    continue
                match = (
                    0 if fold(row["names"]["primary"]) in set(names(c["name"])) else 1
                )
                rank = (
                    PRIORITY[row["subtype"]],
                    match,
                    not row["is_land"],
                    -km2,
                    row["division_id"],
                )
                by_id[gid].append((rank, geo, row))
    print(path.name, len(by_id), flush=True)
    return by_id


def select(centres, matched):
    seen = set()
    selected = []
    # Exclude duplicate divisions first, then overlapping municipalities in population order.
    for gid in sorted(matched, key=lambda k: -centres[k]["pop"]):
        c = centres[gid].copy()
        del c["aliases"]
        rank, g, row = min(matched[gid], key=lambda x: x[0])
        if row["division_id"] in seen:
            continue
        seen.add(row["division_id"])
        selected.append(
            (
                c
                | {
                    "boundary": row["names"]["primary"],
                    "region": row["region"],
                    "level": row["subtype"],
                    "division": row["division_id"],
                    "area": round(-rank[3], 2),
                },
                g,
            )
        )
    tree = sh.STRtree([g for _, g in selected])
    used = set()
    for i, (c, g) in enumerate(selected):
        if any(
            j in used
            and g.intersection(selected[j][1]).area
            > 0.01 * min(g.area, selected[j][1].area)
            for j in tree.query(g)
        ):
            continue
        used.add(i)
        yield c | {"wkb": g.wkb_hex}


def main():
    verify(GEONAMES)
    if AREAS.exists():
        verify(AREAS)
        return
    folder = Path("src/divisions")
    paths = sorted(p for p in SHA256 if p.parent == folder and p.suffix == ".parquet")
    require_files(folder, {p.name for p in paths})
    for path in paths:
        verify(path)
    matched = defaultdict(list)
    with ProcessPoolExecutor(4, initializer=init) as pool:
        for part in pool.map(file_matches, paths):
            for gid, rows in part.items():
                matched[gid].extend(rows)
    areas = list(select(centres(), matched))
    write_snapshot(AREAS, json.dumps(areas, ensure_ascii=False))
    print(len(areas), "municipalities")


if __name__ == "__main__":
    argparse.ArgumentParser(description=__doc__).parse_args()
    main()
