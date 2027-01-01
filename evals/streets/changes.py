"""Refresh Layercake address nodes through 2026-12-21 00:00 UTC.

From the repo root, run datasets/streets/.venv/bin/python3 evals/streets/changes.py.
Exclude every ID in src/changes/nodes.parquet from the Layercake nodes,
then append overlay rows with non-null x (longitude) and y (latitude) in E7.
A null position means deletion or loss of both housenumber and housename.
The latest base timestamp is 2026-12-08 23:58 UTC, so include all of Dec 8
and discard overlap by version. Daily replication is transaction-ordered.
Ways and relations need member geometry and stay at the Layercake snapshot.
"""

import hashlib
import json
import subprocess
from concurrent.futures import ProcessPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path

import duckdb
import osmium
import pyarrow as pa
import pyarrow.parquet as pq

ROOT = Path(__file__).resolve().parents[2] / "datasets/streets"
BASE = ROOT / "src/layercake.parquet"
SOURCE = ROOT / "src/changes"
SCRATCH = ROOT / "scratch/changes"
URL = "https://planet.openstreetmap.org/replication/day/000/005/"
START = datetime(2026, 12, 8, tzinfo=UTC)
END = datetime(2026, 12, 21, tzinfo=UTC)
DAYS = range(201, 214)
# SHA-256 of the binary digests of Layercake followed by the 13 ordered .osc.gz files.
INPUT_HASH = "d6c96e0c0d57ad689e35c760f62d876f65a57dd416f04ae13b832a2b19815109"
SCHEMA = pa.schema(
    [
        ("id", pa.int64()),
        ("version", pa.int32()),
        ("timestamp", pa.timestamp("us", "UTC")),
        ("deleted", pa.bool_()),
        ("x", pa.int32()),
        ("y", pa.int32()),
        ("street", pa.string()),
        ("number", pa.string()),
        ("city", pa.string()),
        ("postcode", pa.string()),
        ("place", pa.string()),
        ("housename", pa.string()),
    ]
)


def file_hash(path):
    with path.open("rb") as data:
        return hashlib.file_digest(data, "sha256").hexdigest()


def extract(day):
    source = SOURCE / f"{day}.osc.gz"
    output = SCRATCH / f"{day}.parquet"
    rows = []
    total = kept = 0
    pool = osmium.io.ThreadPool(1)
    with pq.ParquetWriter(output, SCHEMA, compression="zstd") as writer:
        for node in osmium.FileProcessor(source, osmium.osm.NODE, pool):
            total += 1
            version, tags = node.version, node.tags
            # An untagged creation cannot supersede an earlier address.
            if version == 1 and not tags:
                continue
            number = tags.get("addr:housenumber")
            name = tags.get("addr:housename")
            if node.deleted or (number is None and name is None):
                if version == 1:
                    continue
                fields = (None,) * 8
            else:
                loc = node.location
                if not loc.valid():
                    raise ValueError(
                        f"Invalid address position in day {day}, node {node.id}"
                    )
                fields = (
                    loc.x,
                    loc.y,
                    tags.get("addr:street"),
                    number,
                    tags.get("addr:city"),
                    tags.get("addr:postcode"),
                    tags.get("addr:place"),
                    name,
                )
            rows.append((node.id, version, node.timestamp, node.deleted, *fields))
            kept += 1
            if len(rows) == 65536:
                writer.write_table(
                    pa.Table.from_arrays(list(zip(*rows)), schema=SCHEMA)
                )
                rows.clear()
        if rows:
            writer.write_table(pa.Table.from_arrays(list(zip(*rows)), schema=SCHEMA))
    print(
        f"{day}: {total:,} node events, {kept:,} possible address changes", flush=True
    )
    return {
        "sequence": 5000 + day,
        "sha256": file_hash(source),
        "bytes": source.stat().st_size,
        "node_events": total,
        "candidates": kept,
    }


def fetch(filename):
    target = SOURCE / filename
    if not target.exists():
        partial = target.with_suffix(".partial")
        subprocess.run(
            [
                "curl",
                "-fsSL",
                "--retry",
                "3",
                "--max-time",
                "600",
                "-o",
                partial,
                URL + filename,
            ],
            check=True,
        )
        partial.replace(target)
    return target


def check_state(day):
    state = fetch(f"{day}.state.txt").read_text().replace("\\:", ":").splitlines()
    date = START + timedelta(days=day - 200)
    if (
        f"sequenceNumber={5000 + day}" not in state
        or f"timestamp={date:%Y-%m-%dT%H:%M:%SZ}" not in state
    ):
        raise ValueError(f"Unexpected replication state for {day}")


def merge(db):
    # Pick the last version before checking tags. Otherwise a removal can
    # resurrect an older address, including one created within this window.
    db.execute("""
        CREATE TEMP TABLE latest AS
        WITH versions AS (SELECT id, max(version) AS version FROM events GROUP BY id)
        SELECT versions.*, base.version AS base_version
        FROM versions LEFT JOIN base USING (id)
    """)
    db.execute("""
        CREATE TEMP TABLE overlay AS
        SELECT DISTINCT events.*, latest.base_version
        FROM events JOIN latest USING (id, version)
        WHERE version > base_version OR (base_version IS NULL AND x IS NOT NULL)
    """)


def build(days):
    base_hash = file_hash(BASE)
    hashes = [base_hash, *(day["sha256"] for day in days)]
    if hashlib.sha256(bytes.fromhex("".join(hashes))).hexdigest() != INPUT_HASH:
        raise ValueError(
            "The Layercake file or a daily diff differs from the frozen sources."
        )

    db = duckdb.connect(
        config={
            "threads": 4,
            "memory_limit": "4GB",
            "TimeZone": "UTC",
            "temp_directory": str(SCRATCH),
        }
    )
    db.read_parquet(str(BASE)).create_view("layercake")
    db.sql("SELECT id, version FROM layercake WHERE type = 'node'").create_view("base")
    db.read_parquet([str(SCRATCH / f"{day}.parquet") for day in DAYS]).create_view(
        "events"
    )
    base_max, node_max, nodes = db.sql("""
        SELECT max(timestamp), max(timestamp) FILTER (type = 'node'), count(*) FILTER (type = 'node')
        FROM layercake
    """).fetchall()[0]
    if db.sql("SELECT max(timestamp) FROM events").fetchall()[0][0] > END:
        raise ValueError("A changed node is newer than the cutoff.")
    merge(db)
    rows, unique, additions, updates, deletions, removals, newest = db.sql("""
        SELECT count(*), count(DISTINCT id), count(*) FILTER (base_version IS NULL),
               count(*) FILTER (base_version IS NOT NULL AND x IS NOT NULL),
               count(*) FILTER (deleted), count(*) FILTER (NOT deleted AND x IS NULL),
               max(timestamp)
        FROM overlay
    """).fetchall()[0]
    if rows != unique or rows != additions + updates + deletions + removals:
        raise ValueError("Inconsistent address changes")
    reader = db.sql(
        "SELECT * EXCLUDE(base_version) FROM overlay ORDER BY id"
    ).to_arrow_reader(65536)
    path = SOURCE / "nodes.parquet"
    partial = path.with_suffix(".partial")
    with pq.ParquetWriter(partial, SCHEMA, compression="zstd") as writer:
        for batch in reader:
            writer.write_batch(batch.cast(SCHEMA))
    partial.replace(path)
    report = {
        "base_sha256": base_hash,
        "base_max_timestamp": base_max.isoformat(),
        "base_node_max_timestamp": node_max.isoformat(),
        "base_nodes": nodes,
        "source": URL,
        "cutoff": END.isoformat(),
        "latest_change": newest.isoformat(),
        "rows": rows,
        "additions": additions,
        "updates": updates,
        "deletions": deletions,
        "address_removals": removals,
        "result_nodes": nodes + additions - deletions - removals,
        "bytes": path.stat().st_size,
        "sha256": file_hash(path),
        "days": days,
    }
    (SOURCE / "manifest.json").write_text(json.dumps(report, indent=2) + "\n")
    print(
        f"{rows:,} changed nodes, {report['result_nodes']:,} address nodes after applying the overlay"
    )


def main():
    SOURCE.mkdir(parents=True, exist_ok=True)
    SCRATCH.mkdir(parents=True, exist_ok=True)
    check_state(200)
    for day in DAYS:
        check_state(day)
        fetch(f"{day}.osc.gz")
    with ProcessPoolExecutor(6) as pool:
        days = list(pool.map(extract, DAYS))
    build(days)
    # Raw diffs carry editor metadata. Keep only the hashes and address data.
    for day in DAYS:
        (SOURCE / f"{day}.osc.gz").unlink()
        (SCRATCH / f"{day}.parquet").unlink()


if __name__ == "__main__":
    main()
