"""Measure street-address presence around every GeoNames cities500 center.

Run datasets/streets/.venv/bin/python -B evals/streets/coverage.py from the
repo root. Index names and output paths are relative to datasets/streets/scratch.
"""

import argparse
import csv
import json
from collections import defaultdict
from hashlib import file_digest
from math import floor
from pathlib import Path

import numpy as np
import zstandard as zstd
from scipy.spatial import cKDTree

SCRATCH = Path("datasets/streets/scratch")
CITIES = Path("datasets/geonames/cities500.txt")
RADIUS_KM = 6371


def digest(path):
    with path.open("rb") as data:
        return file_digest(data, "sha256").hexdigest()


def towns():
    with CITIES.open(encoding="utf-8") as data:
        for line in data:
            if not line.strip() or line.startswith("#"):
                continue
            geoname, name, _, _, lat, lon, _, kind, cc, *_ = line.split("\t")
            # Match the coordinates served by towns.mjs, including Math.round ties.
            y, x = (floor(float(v) * 1e5 + 0.5) / 1e5 for v in (lat, lon))
            yield int(geoname), name, cc, kind, y, x


def points(folder, meta, stride=1):
    """Read independently compressed point pages in bounded, latitude-ordered batches."""
    page, total = meta["page"], meta["counts"]["points"]
    quantum = meta.get("quantum", 1)
    center = 0 if meta.get("cc") else quantum // 2
    offsets = np.fromfile(folder / "points.idx", "<u8").reshape(-1, 2)[:, 1].tolist()
    if (
        len(offsets) != (total + page - 1) // page + 1
        or offsets[-1] != (folder / "points.bin").stat().st_size
    ):
        raise ValueError(f"Invalid point directory in {folder}")
    decoder = zstd.ZstdDecompressor()
    with (folder / "points.bin").open("rb") as data:
        pages = range(0, len(offsets) - 1, stride)
        for start in range(0, len(pages), 1024):
            batch = pages[start : start + 1024]
            blocks = []
            for i in batch:
                if stride != 1:
                    data.seek(offsets[i])
                blocks.append(
                    decoder.decompress(data.read(offsets[i + 1] - offsets[i]))
                )
            # Decode only x, y, street, number, flags. Each page restarts its deltas.
            planes = np.frombuffer(b"".join(blocks), "u1").reshape(
                len(batch), 7, 4, page
            )
            words = (
                planes[:, [0, 1, 2, 3, 6]]
                .transpose(1, 0, 3, 2)
                .copy()
                .view("<u4")[..., 0]
            )
            delta = (words >> 1) ^ -(words & 1)
            n = len(batch) * page - max(0, (batch[-1] + 1) * page - total)
            x, y, street, number, flags = delta.cumsum(axis=2, dtype="i4").reshape(
                5, -1
            )[:, :n]
            keep = (street > 0) & (number > 0) & ((flags & 2) == 0)
            if not keep.any():
                continue
            # OSM preserves residuals for close neighbors. Registers use grid origins.
            residual = (flags[keep] >> 2) - 1
            lon = x[keep] * quantum + np.where(residual < 0, center, residual % quantum)
            lat = y[keep] * quantum + np.where(
                residual < 0, center, residual // quantum
            )
            yield np.minimum(lat, 900000000) / 1e7, np.minimum(lon, 1800000000) / 1e7


def sphere(lat, lon):
    y, x = np.radians(lat), np.radians(lon)
    return np.column_stack((np.cos(y) * np.cos(x), np.cos(y) * np.sin(x), np.sin(y)))


def nearest_km(lat, lon, centers):
    # Chord length increases monotonically with arc distance, even across ±180°.
    tree = cKDTree(sphere(lat, lon), compact_nodes=False, balanced_tree=False)
    chord, _ = tree.query(centers)
    return 2 * RADIUS_KM * np.arcsin(np.minimum(1, chord / 2))


def coverage(rows, world, registers):
    lat, lon = np.array([row[-2:] for row in rows]).T
    centers = sphere(lat, lon)
    meta = json.loads((world / "world.json").read_bytes())
    # A sparse sample provides an upper bound only. Revisit every page below.
    best = np.full(len(rows), np.inf)
    for y, x in points(world, meta, stride=128):
        best = np.minimum(best, nearest_km(y, x, centers))

    def scan(folder, index):
        count = 0
        for y, x in points(folder, index):
            count += len(y)
            # Latitude separation alone is a lower bound on great-circle distance.
            margin = np.degrees(best / RADIUS_KM)
            mask = (lat + margin >= y.min()) & (lat - margin <= y.max())
            if mask.any():
                best[mask] = np.minimum(best[mask], nearest_km(y, x, centers[mask]))
        print(folder.name, count, flush=True)
        return {
            "points": index["counts"]["points"],
            "eligiblePoints": count,
            "version": index["version"],
            "page": index["page"],
            "quantum": index.get("quantum", 1),
            "pointsSHA256": digest(folder / "points.bin"),
            "directorySHA256": digest(folder / "points.idx"),
        }

    sources = {"osm": scan(world, meta)}
    osm = best.copy()
    catalog = json.loads((registers / "catalog.json").read_bytes())
    for cc, counts in sorted(catalog.items()):
        folder = registers / cc
        index = json.loads((folder / "world.json").read_bytes())
        if index.get("cc") != cc or index["counts"] != counts:
            raise ValueError(f"Catalog mismatch in {folder}")
        sources[cc] = scan(folder, index)
    return osm, best, sources


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--world", default="earth")
    parser.add_argument("--registers", default="registers")
    parser.add_argument("--out", default="coverage")
    args = parser.parse_args()
    rows = list(towns())
    if len({r[0] for r in rows}) != len(rows):
        raise ValueError("Duplicate GeoNames ID")
    osm, augmented, sources = coverage(
        rows, SCRATCH / args.world, SCRATCH / args.registers
    )
    countries = defaultdict(list)
    for i, row in enumerate(rows):
        countries[row[2]].append(i)

    def summary(indices):
        def hits(km):
            return {
                str(radius): int(np.count_nonzero(km <= radius))
                for radius in (1, 5, 10)
            }

        return {
            "towns": len(osm[indices]),
            "osm": hits(osm[indices]),
            "augmented": hits(augmented[indices]),
        }

    report = {
        "cities500SHA256": digest(CITIES),
        "world": args.world,
        "registers": args.registers,
        "sources": sources,
        "earthRadiusKM": RADIUS_KM,
        "augmented": "OSM plus all registers in catalog.json, regardless of the center country.",
        "metric": "Centers with at least one indexed street and house number within each radius in km, inclusive.",
        "limitations": [
            "One nearby point measures presence only. It does not establish completeness, correctness or searchability.",
            "Countries group centers. A point can belong to another locality or country and can serve multiple centers.",
            "We exclude addr:place fallbacks. Nonempty street and number IDs can include punctuation or placeholders.",
        ],
        "overall": summary(slice(None)),
        "byCountry": {cc: summary(ids) for cc, ids in sorted(countries.items())},
    }
    out = SCRATCH / args.out
    out.mkdir(parents=True, exist_ok=True)
    with (out / "towns.csv").open("w", newline="", encoding="utf-8") as data:
        writer = csv.writer(data)
        writer.writerow(
            ["geonameId", "name", "cc", "kind", "lat", "lon", "osmKM", "augmentedKM"]
        )
        for row, before, after in zip(rows, osm, augmented, strict=True):
            writer.writerow([*row, before, after])
    (out / "summary.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report["overall"]))


if __name__ == "__main__":
    main()
