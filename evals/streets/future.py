"""Build the evaluation-only, post-freeze OSM address challenge. Never index it.

Run datasets/streets/.venv/bin/python3 -B evals/streets/future.py from the repo root.
Require a v1 creation timestamp in [2026-12-21, 2026-12-31) UTC. A node can
acquire an address later. Count every node ever addressed during the window
before excluding deletions and removals, and keep incomplete surviving rows.
For a raw forward query, usable requires street, number and city. Postcode
and place are optional. Never use coordinates as forward hints.
New OSM IDs do not establish that a physical address was previously unknown.
"""

import hashlib
import json
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from datetime import UTC, datetime

import changes
import duckdb
import osmium
import pyarrow as pa
import pyarrow.parquet as pq

SOURCE = changes.ROOT / "src/future"
SCRATCH = changes.ROOT / "scratch/future"
START = changes.END
END = datetime(2026, 12, 31, tzinfo=UTC)
DAYS = range(214, 224)
# SHA-256 of the ten binary .osc.gz digests in replication order.
INPUT_HASH = "f1c016ee4b5f32f2a926b0364e3f1820a404dc8a99475dfbf40b2c3b00d5fa1b"
BIRTH = pa.schema(
    [changes.SCHEMA.field("id"), ("created_at", pa.timestamp("us", "UTC"))]
)
SCHEMA = changes.SCHEMA.append(BIRTH.field("created_at")).append(
    pa.field("usable", pa.bool_())
)


def use_evaluation_paths():
    # The importer and its spawned workers must never write to the indexed snapshot.
    changes.SOURCE, changes.SCRATCH = SOURCE, SCRATCH


def download(day):
    changes.check_state(day)
    changes.fetch(f"{day}.osc.gz")


def extract(day):
    receipt = changes.extract(day)
    # The overlay extractor skips unaddressed creations. Record every v1 ID
    # independently to distinguish later tagging from edits to older nodes.
    pool = osmium.io.ThreadPool(1)
    births = []
    with pq.ParquetWriter(
        SCRATCH / f"birth-{day}.parquet", BIRTH, compression="zstd"
    ) as writer:
        for node in osmium.FileProcessor(
            SOURCE / f"{day}.osc.gz", osmium.osm.NODE, pool
        ):
            if node.version != 1:
                continue
            births.append((node.id, node.timestamp))
            if len(births) == 131072:
                writer.write_table(
                    pa.Table.from_arrays(list(zip(*births)), schema=BIRTH)
                )
                births.clear()
        if births:
            writer.write_table(pa.Table.from_arrays(list(zip(*births)), schema=BIRTH))
    return receipt


def cohort(db):
    db.execute(r"CREATE MACRO present(t) AS coalesce(regexp_matches(t, '\S'), false)")
    db.execute(
        """
        CREATE TEMP TABLE cohort AS
        WITH addresses AS (
            SELECT id, max(version) AS version,
                   min(version) FILTER (x IS NOT NULL) AS first_address_version
            FROM events WHERE timestamp < ?
            GROUP BY id HAVING count(x) > 0
        )
        SELECT e.*, b.created_at, present(street) AND present(number) AND present(city) AS usable,
               a.first_address_version
        FROM births b JOIN addresses a USING (id)
        JOIN events e ON e.id = a.id AND e.version = a.version
        WHERE b.created_at >= ? AND b.created_at < ?
    """,
        [END, START, END],
    )


def build(days):
    hashes = b"".join(bytes.fromhex(day["sha256"]) for day in days)
    if hashlib.sha256(hashes).hexdigest() != INPUT_HASH:
        raise ValueError("The daily diffs differ from the frozen challenge sources.")
    db = duckdb.connect(
        config={
            "threads": 4,
            "memory_limit": "4GB",
            "TimeZone": "UTC",
            "temp_directory": str(SCRATCH),
        }
    )
    for view, prefix in [("births", "birth-"), ("events", "")]:
        db.read_parquet(
            [str(SCRATCH / f"{prefix}{day}.parquet") for day in DAYS]
        ).create_view(view)
    cohort(db)
    stats = (
        db.sql(
            """
        SELECT count(*) AS ever_addressed, count(DISTINCT id) AS unique_ids,
               count(*) FILTER (first_address_version > 1) AS first_tagged_later,
               count(*) FILTER (deleted) AS deleted,
               count(*) FILTER (NOT deleted AND x IS NULL) AS removed,
               count(x) AS surviving,
               count(*) FILTER (x IS NOT NULL AND NOT usable) AS incomplete,
               count(*) FILTER (x IS NOT NULL AND present(street) AND present(number)) AS street_number,
               count(*) FILTER (usable) AS usable,
               count(*) FILTER (usable AND present(postcode)) AS usable_with_postcode,
               count(*) FILTER (timestamp < created_at OR timestamp >= ? OR
                                (x IS NULL) <> (y IS NULL)) AS invalid
        FROM cohort
    """,
            params=[END],
        )
        .to_arrow_table()
        .to_pylist()[0]
    )
    created = db.sql(
        """
        SELECT count(DISTINCT id) FROM births WHERE created_at >= ? AND created_at < ?
    """,
        params=[START, END],
    ).fetchall()[0][0]
    if (
        stats["invalid"]
        or stats["unique_ids"] != stats["ever_addressed"]
        or stats["surviving"] != stats["usable"] + stats["incomplete"]
        or stats["ever_addressed"]
        != stats["surviving"] + stats["deleted"] + stats["removed"]
    ):
        raise ValueError("Inconsistent challenge cohort")
    path = SOURCE / "nodes.parquet"
    live = db.sql(
        "SELECT * EXCLUDE(first_address_version) FROM cohort WHERE x IS NOT NULL ORDER BY id"
    )
    partial = path.with_suffix(".partial")
    pq.write_table(live.to_arrow_table().cast(SCHEMA), partial, compression="zstd")
    if pq.read_metadata(partial).num_rows != stats["surviving"]:
        raise ValueError("Incomplete challenge output")
    partial.replace(path)
    report = {
        "evaluation_only": True,
        "source": changes.URL,
        "start": START.isoformat(),
        "end_exclusive": END.isoformat(),
        "new_nodes": created,
        **stats,
        "bytes": path.stat().st_size,
        "sha256": changes.file_hash(path),
        "days": days,
    }
    (SOURCE / "manifest.json").write_text(json.dumps(report, indent=2) + "\n")
    print(
        f"{stats['usable']:,} usable of {stats['ever_addressed']:,} newly created address nodes"
    )


def main():
    use_evaluation_paths()
    SOURCE.mkdir(parents=True, exist_ok=True)
    SCRATCH.mkdir(parents=True, exist_ok=True)
    changes.check_state(213)
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(download, DAYS))
    with ProcessPoolExecutor(4, initializer=use_evaluation_paths) as pool:
        days = list(pool.map(extract, DAYS))
    build(days)
    for day in DAYS:
        (SOURCE / f"{day}.osc.gz").unlink()
        (SCRATCH / f"{day}.parquet").unlink()
        (SCRATCH / f"birth-{day}.parquet").unlink()


if __name__ == "__main__":
    main()
