"""Assign every source, including Photon, to the same 7,569 municipality polygons."""

import argparse
import json
import multiprocessing
import os
from concurrent.futures import ProcessPoolExecutor
from contextlib import ExitStack
from pathlib import Path

import numpy as np
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq
import shapely as sh
from points import microdegrees
from snapshot import (
    AREAS,
    CLIPPED_ROWS,
    LAYERCAKE,
    OLD,
    SHA256,
    publish,
    require_files,
    verify,
)


def init():
    global tree, shapes, ids
    pa.set_cpu_count(1)
    groups = json.loads(AREAS.read_text())
    ids = np.array([g["id"] for g in groups], dtype=np.int32)
    shapes = sh.from_wkb([bytes.fromhex(g["wkb"]) for g in groups])
    sh.prepare(shapes)
    tree = sh.STRtree(shapes)


def locate(x, y):
    x, y = x / 1e6, y / 1e6
    ix, which = tree.query(sh.points(x, y))
    inside = sh.contains_xy(shapes[which], x[ix], y[ix])
    # The polygons are in descending population order, so a larger city wins overlaps.
    res = np.full(len(x), len(ids), dtype=np.int32)
    np.minimum.at(res, ix[inside], which[inside])
    keep = np.flatnonzero(res < len(ids))
    return keep, ids[res[keep]]


def osm(batch):
    if batch.column("geometry").null_count:
        batch = batch.filter(pc.is_valid(batch.column("geometry")))
    xy = microdegrees(batch.column("geometry"))
    return pa.record_batch(
        [
            batch.column("addr:street"),
            batch.column("addr:housenumber"),
            batch.column("addr:postcode"),
            xy[:, 0],
            xy[:, 1],
            batch.column("type"),
            batch.column("id"),
            batch.column("timestamp"),
            batch.column("version"),
        ],
        names=[
            "street",
            "number",
            "postcode",
            "x",
            "y",
            "type",
            "osm_id",
            "ts",
            "version",
        ],
    )


def process(job):
    path, groups, dest = job
    tmp = dest.with_suffix(".tmp")
    columns = (
        [
            "addr:street",
            "addr:housenumber",
            "addr:postcode",
            "type",
            "id",
            "timestamp",
            "version",
            "geometry",
        ]
        if path == LAYERCAKE
        else None
    )
    rows = 0
    with pq.ParquetFile(path) as file, ExitStack() as stack:
        writer = None
        for batch in file.iter_batches(
            batch_size=100_000, row_groups=groups, columns=columns, use_threads=False
        ):
            if path == LAYERCAKE:
                batch = osm(batch)
            keep, city = locate(
                batch.column("x").to_numpy(), batch.column("y").to_numpy()
            )
            chosen = batch.take(keep).append_column("gid", pa.array(city))
            if writer is None:
                writer = stack.enter_context(
                    pq.ParquetWriter(tmp, chosen.schema, compression="zstd")
                )
            if len(chosen):
                writer.write_batch(chosen)
                rows += len(chosen)
        if writer is None:
            raise ValueError(f"Empty input: {path}")
    publish(tmp, dest)
    print(dest, rows, flush=True)


def jobs(key):
    dest = Path("scratch/final") / key
    dest.mkdir(parents=True, exist_ok=True)
    if key == "osm":
        verify(LAYERCAKE)
        n = pq.read_metadata(LAYERCAKE).num_row_groups
        return [
            (LAYERCAKE, list(range(i, min(i + 25, n))), dest / f"{i:04}.parquet")
            for i in range(0, n, 25)
        ]
    src = Path("src") / key
    paths = sorted(src.glob("*.parquet"))
    if key == "photon":
        # A partial projection or a previous panel-only clip must never enter the full join.
        rows = json.loads((src / "projected.json").read_text())["rows"]
        if not paths or sum(pq.read_metadata(p).num_rows for p in paths) != rows:
            raise ValueError("Incomplete Photon projection")
        expected = {f"{i:04}.parquet" for i in range(len(paths))}
        marker = dest / "areas.sha256"
        if marker.exists():
            if marker.read_text().strip() != SHA256[AREAS]:
                raise ValueError(f"{dest}: polygons changed")
        else:
            require_files(dest, set())
            marker.write_text(SHA256[AREAS] + "\n")
    elif key == "old":
        expected = {p.with_suffix("").with_suffix(".parquet").name for p in OLD}
    else:
        expected = {f"{i:02}.parquet" for i in range(64)}
    require_files(src, expected)
    return [(path, None, dest / path.name) for path in paths]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sources", nargs="+", choices=[*CLIPPED_ROWS, "photon"])
    args = parser.parse_args()
    verify(AREAS)
    by_source = {key: jobs(key) for key in args.sources}
    todo = [
        job for group in by_source.values() for job in group if not job[-1].exists()
    ]
    if todo:
        with ProcessPoolExecutor(
            int(os.environ.get("JOBS", "6")),
            initializer=init,
            mp_context=multiprocessing.get_context("spawn"),
        ) as pool:
            list(pool.map(process, todo))
    for key, group in by_source.items():
        require_files(
            Path("scratch/final") / key,
            {dest.name for _, _, dest in group},
            CLIPPED_ROWS.get(key),
        )
