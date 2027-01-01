"""Build independently downloadable country indexes from Overture registers.

Run inside datasets/streets. Raw files and the validated locality sidecars
have identical row groups. Keep every distinct labelled point, ignoring unit.
"""

import argparse
from collections import defaultdict
from pathlib import Path

import duckdb
import orjson
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq
from world_build import digest, export, log

RELEASE = "2026-12-16.0"
ROOT = Path("src") / RELEASE
CITY = Path("src/postal")


def inventory():
    groups = defaultdict(list)
    db = duckdb.connect(config={"threads": 4})
    for country, src, count in db.execute(f"""
        select cc,filename,count(*) from read_parquet('{ROOT}/*.parquet',filename=true)
        group by cc,filename order by cc,filename""").fetchall():
        groups[country].append((Path(src), count))
    db.close()
    assert sum(n for group in groups.values() for _, n in group) == 475287173
    return groups


def prepare(db, cc, sources):
    db.execute(
        "create table raw (x integer, y integer, street varchar, number varchar, city varchar, postcode varchar)"
    )
    hashes = []
    for path, n in sources:
        postal = CITY / path.name
        hashes.append([path.name, digest(path), digest(postal)])
        address_file, city_file = pq.ParquetFile(path), pq.ParquetFile(postal)
        assert address_file.metadata.num_rows == city_file.metadata.num_rows
        # Join physical row groups before any filtering. Postal city and
        # municipal subdivision can refer to different places.
        count = 0
        for a, b in zip(
            address_file.iter_batches(
                batch_size=256000,
                columns=["cc", "street", "number", "postcode", "x", "y"],
            ),
            city_file.iter_batches(batch_size=256000, columns=["city"]),
            strict=True,
        ):
            batch = a.append_column("city", b.column("city"))
            batch = batch.filter(pc.equal(batch.column("cc"), cc))
            if not len(batch):
                continue
            count += len(batch)
            db.register("source_batch", pa.Table.from_batches([batch]))
            db.execute("""insert into raw select x*10,y*10,coalesce(trim(street),''),trim(number),
                coalesce(trim(city),''),coalesce(trim(postcode),'') from source_batch""")
            db.unregister("source_batch")
        assert count == n
    return hashes


def build(cc, entries, folder, quantum, level):
    folder.mkdir(exist_ok=True, parents=True)
    meta = folder / "world.json"
    if meta.exists():
        saved = orjson.loads(meta.read_bytes())
        assert saved["cc"] == cc and saved["quantum"] == quantum
        return saved
    db = duckdb.connect(
        config={
            "threads": 6,
            "memory_limit": "32GB",
            "temp_directory": f"scratch/register-sort-{cc}",
        }
    )
    sources = prepare(db, cc, entries)
    total, numbered, with_street, with_city = (
        db.execute("""select count(*),count(nullif(number,'')),
        count(*) filter(where street<>'' and number<>''),count(*) filter(where city<>'' and number<>'')
        from raw""").fetchone()
    )
    assert total == sum(n for _, n in entries)
    db.execute("""create table points as select distinct x,y,street,number,city,postcode,0::utinyint as flags
        from raw where number<>''""")
    db.execute("drop table raw")
    n = db.execute("select count(*) from points").fetchone()[0]
    # These cells only route the reverse request. Search neighbourhoods cross
    # cell and country edges, and no polygon is needed to assign a point.
    cells = [
        v[0]
        for v in db.execute("""select distinct
        ((y::bigint+900000000)//10000000)*361+(x::bigint+1800000000)//10000000 as tile
        from points order by tile""").fetchall()
    ]
    counts = {
        "input": total,
        "noNumberOrPosition": total - numbered,
        "withStreet": with_street,
        "withCity": with_city,
        "duplicates": numbered - n,
        "points": n,
    }
    log("country", cc, counts)
    export(
        db,
        folder,
        counts,
        level,
        quantum,
        {"cc": cc, "source": RELEASE, "sources": sources, "cells": cells},
    )
    return orjson.loads(meta.read_bytes())


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("countries", nargs="*")
    parser.add_argument("--out", default="scratch/registers")
    parser.add_argument("--quantum", type=int, default=10)
    parser.add_argument("--level", type=int, default=6)
    args = parser.parse_args()
    groups = inventory()
    folder = Path(args.out)
    countries = args.countries or sorted(
        groups, key=lambda k: sum(row[1] for row in groups[k])
    )
    for cc in countries:
        build(cc, groups[cc], folder / cc, args.quantum, args.level)
    ready = {
        path.parent.name: orjson.loads(path.read_bytes())["counts"]
        for path in sorted(folder.glob("*/world.json"))
    }
    (folder / "catalog.json").write_bytes(orjson.dumps(ready))
    log(
        "catalog",
        len(ready),
        sum(r["input"] for r in ready.values()),
        sum(r["points"] for r in ready.values()),
    )


if __name__ == "__main__":
    main()
