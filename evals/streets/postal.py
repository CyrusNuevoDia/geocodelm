"""Run datasets/streets/.venv/bin/python evals/streets/postal.py from the repo root.

Read the Overture address objects pinned by sources/overture.py. The sidecar is positional:
one nullable locality and region per register row, including unlabelled addresses.
"""

import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import duckdb
import numpy as np
import pyarrow as pa
import pyarrow.dataset as ds
import pyarrow.parquet as pq
from pyarrow import fs

SRC = Path(__file__).resolve().parents[2] / "datasets/streets/src"
REGISTER = SRC / "2026-12-16.0"
OUTPUT = SRC / "postal"
KEY = ["country", "street", "number", "postcode"]


def localities(raw):
    # Audited the level sequences in this release by country and source. For
    # instance CZ postal_city often names a neighbourhood, NZ puts suburbs
    # second, and GL puts its municipality after the settlement.
    with duckdb.connect(config={"threads": 1}) as db:
        # DuckDB can buffer short Arrow batches and emit them out of order.
        index = pa.array(np.arange(len(raw), dtype=np.int32))
        db.register("addresses", raw.append_column("idx", index))
        db.execute("""
            CREATE MACRO us_city(s) AS
                IF(regexp_matches(s, '[a-zA-Z]') AND NOT regexp_matches(
                    upper(s), 'COUNTY$|UNINC|UNORGANIZED TERRITORY|^(UNKNOWN|RURAL|NO TOWN)$'
                ), s, NULL)
        """)
        result = db.sql("""
            WITH parts AS (
                SELECT idx, country AS cc, postal_city AS postal,
                       address_levels[1].value AS a, address_levels[2].value AS b,
                       address_levels[3].value AS c
                FROM addresses
            )
            SELECT idx, CASE
                WHEN cc IN ('AT','CH','CZ','ES','FI','FR','GL','HR','IS','LI',
                            'LT','LU','NC','NL','NZ','PF','PT','RS','SG') THEN a
                WHEN cc IN ('AU','BE','BR','CA','CL','CO','DE','DK','FO','HK',
                            'JP','MX','SK','UY') THEN b
                WHEN cc IN ('IT','PL') THEN c
                WHEN cc IN ('NO','SI') THEN postal
                WHEN cc = 'EE' THEN IF(ends_with(c, ' linnaosa'), b, coalesce(c, b))
                WHEN cc = 'LV' THEN IF(ends_with(b, ' pag.'), NULL, coalesce(b, a))
                WHEN cc = 'TW' THEN IF(ends_with(a, '市'), a, b)
                WHEN cc = 'US' THEN CASE
                    WHEN length(postal) <= 3 AND starts_with(upper(b), upper(postal))
                         AND NOT contains(b, ' ') THEN us_city(b)
                    ELSE coalesce(us_city(postal), us_city(b))
                END
                ELSE error('Unreviewed address hierarchy for ' || cc)
            END AS city,
            CASE
                WHEN cc = 'GL' THEN b
                WHEN cc = 'LV' AND b IS NOT NULL THEN a
                WHEN cc IN ('AU','BE','BR','CA','CL','CO','DE','DK','EE','FO','HK',
                            'IT','JP','MX','PL','SI','SK','TW','US','UY') THEN a
            END AS region
            FROM parts ORDER BY idx
        """).to_arrow_table()
        if not result["idx"].equals(pa.chunked_array([index])):
            raise ValueError("Locality projection lost register row order")
        return result.drop(["idx"])


def write_sidecar(raw, register):
    labels = localities(raw)
    layout = pq.read_metadata(register)
    if len(labels) != layout.num_rows:
        raise ValueError(f"Wrong locality count for {register}")
    dest = OUTPUT / register.name
    tmp = dest.with_suffix(".tmp")
    offset = 0
    with pq.ParquetWriter(tmp, labels.schema, compression="zstd") as writer:
        for i in range(layout.num_row_groups):
            count = layout.row_group(i).num_rows
            writer.write_table(labels.slice(offset, count))
            offset += count
    tmp.replace(dest)
    return (
        labels.append_column("cc", raw["country"])
        .group_by("cc")
        .aggregate([([], "count_all"), ("city", "count"), ("region", "count")])
    )


def project(i, url, s3):
    register = REGISTER / f"{i:02}.parquet"
    # Prefetch byte ranges for these columns only. The shared columns are
    # adjacent to the locality fields and let us verify order on every row.
    options = ds.ParquetFragmentScanOptions(cache_options=pa.CacheOptions(lazy=False))
    upstream = ds.dataset(url, filesystem=s3, format="parquet").to_table(
        columns=KEY + ["postal_city", "address_levels"], fragment_scan_options=options
    )
    cached = pq.read_table(register, columns=["cc", *KEY[1:]])
    if not upstream.select(KEY).equals(cached.rename_columns(KEY)):
        raise ValueError(f"Upstream rows differ from {register}")
    return write_sidecar(
        upstream.select(["country", "postal_city", "address_levels"]), register
    )


if __name__ == "__main__":
    OUTPUT.mkdir(exist_ok=True)
    urls = json.loads((REGISTER / "upstream.json").read_text())
    s3 = fs.S3FileSystem(anonymous=True, region="us-west-2")
    pa.set_io_thread_count(24)
    with ThreadPoolExecutor(2) as pool:
        jobs = [pool.submit(project, i, url, s3) for i, url in enumerate(urls)]
        counts = pa.concat_tables([job.result() for job in jobs])
    totals = counts.group_by("cc").aggregate(
        [(c, "sum") for c in counts.column_names[1:]]
    )
    print(json.dumps(totals.sort_by("cc").to_pylist(), indent=2))
