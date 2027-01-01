"""Choose a deterministic city panel using raw coverage alone."""

import argparse
import csv
import io
import json
import math
from collections import Counter, defaultdict
from hashlib import sha256
from pathlib import Path

import duckdb
from snapshot import (
    AREAS,
    BASE,
    CLIPPED_ROWS,
    PANEL,
    publish,
    require_files,
    verify,
    write_snapshot,
)

SEED = "geocodelm-city-2026"


def hash_key(city):
    return sha256(f"{SEED}:{city['id']}".encode()).digest()


def stats(kind):
    path = Path("scratch/final") / kind
    target = Path("scratch") / f"panel-{kind}-counts.json"
    expected = (
        {f"{i:04}.parquet" for i in range(0, 1525, 25)}
        if kind == "osm"
        else {f"{i:02}.parquet" for i in range(64)}
    )
    require_files(path, expected, CLIPPED_ROWS[kind])
    if target.exists():
        return {int(k): v for k, v in json.loads(target.read_text()).items()}
    valid = (
        "nullif(trim(street),'') is not null and nullif(trim(number),'') is not null"
    )
    with duckdb.connect(
        config={"memory_limit": "18GB", "threads": 8, "temp_directory": "scratch/duck"}
    ) as con:
        rows = con.execute(f"""
            select gid, count(*), count(*) filter({valid}),
                count(distinct(street,number)) filter({valid})
            from read_parquet('{path}/*.parquet') group by gid""").fetchall()
    result = {k: v for k, *v in rows}
    tmp = target.with_suffix(".tmp")
    tmp.write_text(json.dumps(result, sort_keys=True))
    publish(tmp, target)
    return result


def choose(pool, n, largest=False):
    # D'Hondt allocation with square-root weights limits the share of large countries.
    buckets = defaultdict(list)
    for c in pool:
        buckets[c["cc"]].append(c)
    for rows in buckets.values():
        rows.sort(key=hash_key)
    selected = []
    weights = {cc: math.sqrt(len(v)) for cc, v in buckets.items()}
    if largest:
        for cc, rows in sorted(buckets.items()):
            top = max(rows, key=lambda c: c["pop"])
            rows.remove(top)
            selected.append(top)
    taken = Counter(c["cc"] for c in selected)
    while len(selected) < n:
        cc = max(
            (cc for cc in buckets if buckets[cc]),
            key=lambda cc: (weights[cc] / (1 + taken[cc]), cc),
        )
        selected.append(buckets[cc].pop())
        taken[cc] += 1
    return selected


def main():
    verify(AREAS)
    sources = [("osm", stats("osm")), ("reg", stats(BASE))]
    data = json.loads(AREAS.read_text())
    eligible = []
    for city in data:
        del city["wkb"]
        for k, source in sources:
            city[k + "All"], city[k + "Complete"], city[k + "Keys"] = source.get(
                city["id"], [0] * 3
            )
        if city["osmKeys"] >= 500 and city["regKeys"] >= 3000:
            eligible.append(city)
    pilot = choose(eligible, 100, True)
    tune = choose([c for c in eligible if c not in pilot], 125)
    expansion = choose([c for c in eligible if c not in pilot + tune], 900)
    panel = [
        c | {"split": split}
        for split, rows in [("pilot", pilot), ("expansion", expansion), ("tune", tune)]
        for c in rows
    ]
    write_snapshot(PANEL, json.dumps(panel, ensure_ascii=False, indent=1))
    population = io.StringIO(newline="")
    writer = csv.DictWriter(population, fieldnames=list(data[0]))
    writer.writeheader()
    writer.writerows(data)
    write_snapshot(Path("scratch/population.csv"), population.getvalue())
    print(
        f"{len(data)} municipalities, {len(eligible)} eligible, {len(panel)} selected"
    )


if __name__ == "__main__":
    argparse.ArgumentParser(description=__doc__).parse_args()
    main()
