"""Materialize city inputs. Membership and freshness flags belong only to the judge."""

import argparse
import csv as records
import hashlib
import itertools
import json
from collections import Counter
from contextlib import ExitStack
from pathlib import Path

import duckdb
import numpy as np
from pyarrow import csv
from snapshot import verify, write_snapshot

LAYERS = {
    "reg": "2026-11-18.0",
    "old": "old",
    "osm": "osm",
    "photon": "photon",
    "audit": "osm",
}
SCRATCH = Path("scratch")
PHOTON = Path("src/photon")
COMPLETE = "nullif(trim(street),'') is not null and nullif(trim(number),'') is not null"


def training_addresses(db, stats):
    # A road way may contribute thousands of points along an interpolated
    # range. Check the whole source so a way crossing a border is not split.
    db.execute(f"""create table ranges as
        select osm_id from '{PHOTON}/*.parquet' where type='W'
        group by osm_id having min(x)<>max(x) or min(y)<>max(y)""")
    # Some features have both a street address and a locality address
    # for the same entrance. Prefer the street if the object supplies both.
    db.execute(f"""create table physical as
        select *,coalesce(street in (city,suburb,district,locality,county,state),false) as alias
        from clipped c anti join ranges r on c.type='W' and c.osm_id=r.osm_id
        where {COMPLETE}""")
    db.execute("""create table specific as select distinct type,osm_id from physical
        semi join (select type,osm_id from physical where alias) using (type,osm_id)
        where not alias""")
    db.execute("""create view addresses as select p.* from physical p
        anti join specific s on p.alias and p.type=s.type and p.osm_id=s.osm_id""")
    physical = db.execute("select count(*) from physical").fetchall()[0][0]
    stats["rangePoints"] = stats["complete"] - physical
    stats["localityAliases"] = (
        physical - db.execute("select count(*) from addresses").fetchall()[0][0]
    )


def evaluation_addresses(db):
    # A feature seen anywhere in the earlier projection counts as known, even
    # when it lacked a street, changed its label or moved across a boundary.
    db.execute(f"""create table known as
        select distinct p.type as token, p.osm_id as oid from '{PHOTON}/*.parquet' p
        semi join (select upper(left(type,1)) as token,osm_id from clipped) c
        on c.token=p.type and c.osm_id=p.osm_id""")
    db.execute(f"""create view addresses as select *, (oid is not null)::int as seen
        from clipped left join known on upper(left(type,1))=known.token and osm_id=known.oid
        where {COMPLETE}""")


def stream(db, layer):
    def clean(col):
        return f"regexp_replace(trim({col}), '[\\x00-\\x1F]', ' ', 'g')"

    columns = [
        clean("street") + " s",
        clean("number") + " h",
        "coalesce(" + clean("postcode") + ",'') p",
        "x",
        "y",
    ]
    if layer in ("osm", "audit"):
        cutoff = "2023-06-01" if layer == "osm" else "2026-12-07"
        columns += ["(type='node')::int", f"(version=1 and ts>='{cutoff}')::int"]
    if layer == "audit":
        columns.append("seen")
    ordered = db.sql(f"select gid, {','.join(columns)} from addresses order by all")
    for batch in ordered.to_arrow_reader(batch_size=200000):
        ids = batch["gid"].to_numpy()
        limits = np.r_[0, np.flatnonzero(ids[:-1] != ids[1:]) + 1, len(ids)]
        for begin, end in itertools.pairwise(limits):
            yield int(ids[begin]), batch.slice(begin, end - begin).remove_column(0)


def export(db, layer, panel, folder=SCRATCH):
    dest = folder / "records" / layer
    dest.mkdir(parents=True, exist_ok=True)
    if layer in ("audit", "photon"):
        assert (PHOTON / "projected.json").exists(), "Incomplete Photon projection"
    db.execute("create table panel (gid integer)")
    db.executemany("insert into panel values (?)", [(city["id"],) for city in panel])
    db.execute(f"""create view clipped as select * from
        '{SCRATCH}/final/{LAYERS[layer]}/*.parquet' semi join panel using(gid)""")
    total, complete = db.execute(
        f"select count(*), count(*) filter({COMPLETE}) from clipped"
    ).fetchall()[0]
    stats = {"input": total, "complete": complete, "missing": total - complete}
    if layer == "photon":
        training_addresses(db, stats)
    elif layer == "audit":
        evaluation_addresses(db)
    else:
        db.execute(f"create view addresses as select * from clipped where {COMPLETE}")

    # Sorting by city avoids thousands of open files. Strings are always
    # quoted. The JS reader can split on tabs after the control-byte pass.
    opts = csv.WriteOptions(
        include_header=False, delimiter="\t", quoting_style="needed"
    )
    counts = Counter()
    last = -1
    with ExitStack() as files:
        for city, batch in stream(db, layer):
            if last != city:
                assert city > last
                files.close()
                output = files.enter_context((dest / f"{city}.tmp").open("wb"))
                last = city
            csv.write_csv(batch, output, write_options=opts)
            counts[city] += len(batch)
    assert sum(counts.values()) == complete - stats.get("rangePoints", 0) - stats.get(
        "localityAliases", 0
    )
    expected = {"reg": "regComplete", "osm": "osmComplete", "audit": "osmComplete"}.get(
        layer
    )
    hashes = {}
    for city in panel:
        gid = city["id"]
        if expected:
            assert counts[gid] == city[expected], (gid, counts[gid], city[expected])
        path = dest / f"{gid}.tsv"
        if counts[gid]:
            path.with_suffix(".tmp").replace(path)
        else:
            path.write_bytes(b"")
        with path.open("rb") as f:
            hashes[str(gid)] = [
                counts[gid],
                hashlib.file_digest(f, "sha256").hexdigest(),
            ]
    stats["rows"] = sum(counts.values())
    print(layer, stats, flush=True)
    (dest / "manifest.json").write_text(json.dumps({"stats": stats, "cities": hashes}))


def remaining(panel):
    path = SCRATCH / "population.csv"
    verify(path)
    selected = {c["id"] for c in panel}
    rows = []
    for row in records.DictReader(path.read_text().splitlines()):
        if int(row["id"]) in selected:
            continue
        city = {k: row[k] for k in ("name", "cc")}
        city.update(
            {
                k: int(row[k])
                for k in (
                    "id",
                    "osmKeys",
                    "osmComplete",
                    "osmAll",
                    "regKeys",
                    "regComplete",
                    "regAll",
                )
            }
        )
        city["x"] = float(row["x"])
        city["y"] = float(row["y"])
        city["split"] = (
            "additional"
            if city["osmKeys"] >= 500 and city["regKeys"] >= 3000
            else "sparse"
        )
        rows.append(city)
    write_snapshot(
        SCRATCH / "extra/panel.json", json.dumps(rows, ensure_ascii=False, indent=1)
    )
    return rows


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("layers", choices=list(LAYERS), nargs="+")
    parser.add_argument(
        "--extra",
        action="store_true",
        help="Export the remaining 6,444 municipalities separately",
    )
    args = parser.parse_args()
    verify(SCRATCH / "panel.json")
    panel = json.loads((SCRATCH / "panel.json").read_text())
    if args.extra:
        panel = remaining(panel)
    for layer in args.layers:
        with duckdb.connect(
            config={
                "memory_limit": "18GB",
                "threads": 7,
                "temp_directory": "scratch/duck",
            }
        ) as db:
            export(db, layer, panel, SCRATCH / "extra" if args.extra else SCRATCH)
