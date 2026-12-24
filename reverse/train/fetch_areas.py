# /// script
# requires-python = ">=3.11"
# dependencies = ["pyarrow", "numpy"]
# ///
"""uv run reverse/train/fetch_areas.py [--only N]

Streams Overture's border polygons (4.6 GB, ODbL) and keeps coarse land outlines in data/overture/areas,
one file per row group. Safe to stop and rerun: finished row groups are skipped.

Each outline is stored as `points` (lng, lat pairs in 1/GRID degrees) and `rings` (points per ring).
Holes are ordinary rings, so test containment with the even-odd rule.
"""
import argparse, os, struct, sys, time
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

import numpy as np
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq
from pyarrow import fs

ROOT = "overturemaps-us-west-2/release/2026-12-16.0/theme=divisions/type=division_area/"
OUT = Path(__file__).resolve().parents[2] / "data/overture/areas"
COLUMNS = ["division_id", "subtype", "class", "country", "region", "names.primary", "geometry"]
# Neighbours share border points, so snapping to one grid (about 55 m) keeps their borders identical.
GRID = 2000
POLYGON, MULTIPOLYGON = 3, 6


def rings(wkb):
    """Every ring of a little-endian WKB polygon or multipolygon, as an (n, 2) array of degrees."""
    kind, count = struct.unpack_from("<II", wkb, 1)
    if wkb[0] != 1 or kind not in (POLYGON, MULTIPOLYGON):
        raise ValueError(f"unexpected geometry: byte order {wkb[0]}, type {kind}")
    at = 9
    for _ in range(count if kind == MULTIPOLYGON else 1):
        if kind == MULTIPOLYGON:
            count = struct.unpack_from("<I", wkb, at + 5)[0]
            at += 9
        for _ in range(count):
            n = struct.unpack_from("<I", wkb, at)[0]
            yield np.frombuffer(wkb, "<f8", 2 * n, at + 4).reshape(n, 2)
            at += 4 + 16 * n


def outline(wkb):
    points, sizes = [], []
    for ring in rings(wkb):
        p = np.rint(ring * GRID).astype(np.int32)[:-1]
        p = p[(p != np.roll(p, 1, 0)).any(1)]
        if len(p) > 2:
            before, after = p - np.roll(p, 1, 0), np.roll(p, -1, 0) - p
            p = p[before[:, 0].astype(np.int64) * after[:, 1] != before[:, 1].astype(np.int64) * after[:, 0]]
        if len(p) > 2:
            points.append(p.ravel())
            sizes.append(len(p))
    return (np.concatenate(points) if points else np.empty(0, np.int32)), np.array(sizes, np.int32)


def fetch(path, group, out):
    table = pq.ParquetFile(source().open_input_file(path)).read_row_group(group, columns=COLUMNS)
    table = table.filter(pc.equal(table["class"], "land"))
    outlines = [outline(g.as_buffer().to_pybytes()) for g in table["geometry"]]
    keep = np.array([len(sizes) > 0 for _, sizes in outlines], bool)
    result = pa.table({
        **{c: table[c] for c in ["division_id", "subtype", "country", "region"]},
        "name": pc.struct_field(table["names"], "primary"),
        "points": pa.array([p for p, _ in outlines], pa.list_(pa.int32())),
        "rings": pa.array([s for _, s in outlines], pa.list_(pa.int32())),
    }).filter(pa.array(keep))
    partial = out.with_suffix(".partial")
    pq.write_table(result, partial, compression="zstd")
    os.replace(partial, out)
    return result.num_rows, int((~keep).sum()), table["geometry"].nbytes


def source():
    return fs.S3FileSystem(anonymous=True, region="us-west-2")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--only", type=int, help="fetch just the first N row groups")
    only = parser.parse_args().only
    OUT.mkdir(parents=True, exist_ok=True)
    s3, jobs = source(), []
    for number, file in enumerate(sorted(f.path for f in s3.get_file_info(fs.FileSelector(ROOT)) if f.is_file)):
        groups = pq.ParquetFile(s3.open_input_file(file)).metadata.num_row_groups
        jobs += [(file, g, OUT / f"{number}-{g:04}.parquet") for g in range(groups)]
    total = len(jobs)
    jobs = [j for j in jobs[:only] if not j[2].exists()]
    print(f"{total} row groups, {len(jobs)} to fetch", flush=True)
    start, rows, dropped, raw, failed = time.time(), 0, 0, 0, 0
    with ProcessPoolExecutor(6) as pool:
        running = {pool.submit(fetch, *job): job for job in jobs}
        for done, future in enumerate(as_completed(running), 1):
            try:
                kept, tiny, size = future.result()
                rows, dropped, raw = rows + kept, dropped + tiny, raw + size
            except Exception as error:
                failed += 1
                print("failed", running[future][2].name, repr(error)[:200], flush=True)
            if done % 50 == 0 or done == len(jobs):
                print(f"{done}/{len(jobs)}: {rows:,} areas, {dropped} too small, {raw / 1e9:.2f} GB in {time.time() - start:.0f}s", flush=True)
    files = list(OUT.glob("*.parquet"))
    print(f"kept {sum(f.stat().st_size for f in files) / 1e6:.0f} MB in {len(files)} files, {failed} failed", flush=True)
    sys.exit(bool(failed))


if __name__ == "__main__":
    main()
