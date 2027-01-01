"""From repo root: mise exec -- datasets/streets/.venv/bin/python3 evals/streets/check-registers.py"""

import json
import subprocess
import sys
from collections import Counter, defaultdict
from hashlib import file_digest
from itertools import batched, pairwise
from pathlib import Path

import duckdb
import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq
import zstandard as zstd

sys.dont_write_bytecode = True
import national

root = Path("datasets/streets")
release = "2026-12-16.0"
raw, postal = root / "src" / release, root / "src/postal"
official, scratch = root / "scratch/registers", root / "scratch/register-check"
scratch.mkdir(exist_ok=True)
files = [f"{i:02}.parquet" for i in range(64)]


def layout(path):
    m = pq.read_metadata(path)
    groups = [m.row_group(i) for i in range(m.num_row_groups)]
    return [g.num_rows for g in groups]


def bounds(path):
    m = pq.read_metadata(path)
    for axis in ("x", "y"):
        j = m.schema.names.index(axis)
        stats = [m.row_group(i).column(j).statistics for i in range(m.num_row_groups)]
        assert not any(s.null_count for s in stats)
        yield min(s.min for s in stats), max(s.max for s in stats)


def digest(path):
    with path.open("rb") as f:
        return file_digest(f, "sha256").hexdigest()


def scan():
    # Exact DISTINCT per shard fits in memory. Any duplicates that straddle
    # shards must lie in the intersection of their Parquet bounding boxes.
    boxes = {f: list(bounds(raw / f)) for f in files}
    db = duckdb.connect(
        config={
            "threads": 2,
            "memory_limit": "2300MB",
            "temp_directory": str(scratch / "tmp"),
        }
    )
    db.execute("set enable_progress_bar=false")
    counts, sources = defaultdict(Counter), defaultdict(list)
    samples, groups = [], 0
    overlap = Counter()
    for name in files:
        rows = layout(raw / name)
        assert rows == layout(postal / name)
        groups += len(rows)
        hashes = [name, digest(raw / name), digest(postal / name)]
        db.execute(f"""
            create or replace temp table pts as
            select cc, x, y, coalesce(trim(street),'') street, coalesce(trim(number),'') as num,
                coalesce(trim(city),'') city, coalesce(trim(postcode),'') postcode,
                min(a.file_row_number) as i, count(*) as n
            from read_parquet('{raw / name}', file_row_number=true) a
            positional join read_parquet('{postal / name}', file_row_number=true) b
            where if(a.file_row_number = b.file_row_number, true, error('postal row order'))
            group by all""")
        summary = (
            db.sql("""
            select cc, sum(n)::bigint as input, sum(n * (num='')::int)::bigint as noNumberOrPosition,
                sum(n * (num<>'' and street<>'')::int)::bigint as withStreet,
                sum(n * (num<>'' and city<>'')::int)::bigint as withCity,
                countif(num<>'') as points, countif(num<>'' and street<>'') as postings,
                countif(num<>'' and city='') as missingCity,
                countif(num<>'' and street<>'' and city='') as postingsWithoutCity
            from pts group by cc""")
            .to_arrow_table()
            .to_pylist()
        )
        assert sum(r["input"] for r in summary) == sum(rows)
        for item in summary:
            cc = item.pop("cc")
            counts[cc].update({k: int(v) for k, v in item.items()})
            sources[cc].append(hashes)
        intersections = []
        for other, box in boxes.items():
            if name == other:
                continue
            x, y = [(max(a, c), min(b, d)) for (a, b), (c, d) in zip(boxes[name], box)]
            if x[0] <= x[1] and y[0] <= y[1]:
                intersections.append(
                    f"(x between {x[0]} and {x[1]} and y between {y[0]} and {y[1]})"
                )
        if intersections:
            overlap.update(
                db.sql(f"""select cc,x,y,num,street,city,postcode from pts
                where num<>'' and ({" or ".join(intersections)})""").fetchall()
            )
        # Physical source ordinals, independent of output page order and query results.
        probes = (
            db.sql("""
            with chosen as (select cc, unnest(list_concat(
                arg_min(i, hash(i), 12) filter (num<>'' and street<>'' and city<>''),
                [min(i) filter (num=''), min(i) filter (num<>'' and street=''),
                 min(i) filter (num<>'' and city=''), min(i) filter (num<>'' and n>1),
                 min(i) filter (num<>'' and abs(x%1000000)<20)])) as i
                from pts group by cc)
            select distinct cc, i, x, y, street, num as number, city, postcode, n
            from pts semi join chosen using(cc,i) order by cc,i""")
            .to_arrow_table()
            .to_pylist()
        )
        samples.extend(dict(file=name, **r) for r in probes)
        db.execute("drop table pts")
        print(name, sum(rows), len(probes), flush=True)
    db.close()
    for (cc, _, _, _, street, city, _), copies in overlap.items():
        for field, applies in (
            ("points", True),
            ("postings", street),
            ("missingCity", not city),
            ("postingsWithoutCity", street and not city),
        ):
            if applies:
                counts[cc][field] -= copies - 1
    for c in counts.values():
        c["duplicates"] = c["input"] - c["noNumberOrPosition"] - c["points"]
        c["noStreetOrPlace"] = c["points"] - c["postings"]
    assert len(counts) == 41 and sum(c["input"] for c in counts.values()) == 475287173
    return {
        "counts": counts,
        "sources": sources,
        "samples": samples,
        "groups": groups,
        "crossShardDuplicates": sum(overlap.values()) - len(overlap),
    }


def check_points(folder, meta):
    # The encoder sorts on these fields. Strict ascent proves uniqueness even
    # over page breaks. A zero number ID is padding, never a retained point.
    size = meta["page"]
    index = np.fromfile(folder / "points.idx", "<u8").reshape(-1, 2)
    decoder = zstd.ZstdDecompressor()
    previous = None
    totals = Counter()
    with (folder / "points.bin").open("rb") as f:
        for pages in batched(pairwise(index), 256):
            blocks = []
            for (_, a), (_, b) in pages:
                assert f.tell() == a
                blocks.append(decoder.decompress(f.read(int(b - a))))
            planes = np.frombuffer(b"".join(blocks), "u1").reshape(-1, 7, 4, size)
            words = planes.transpose(0, 1, 3, 2).copy().view("<u4")[..., 0]
            values = ((words >> 1) ^ -(words & 1)).cumsum(axis=2, dtype="u4").view("i4")
            rows = values.transpose(1, 0, 2).reshape(7, -1)
            n = np.count_nonzero(rows[3])
            assert (
                n
                and not rows[:, n:].any()
                and (n == rows.shape[1] or f.tell() == index[-1][1])
            )
            x, y, street, number, city, postcode, flags = rows[:, :n]
            assert not flags.any() and number.min() > 0
            totals.update(
                points=n,
                postings=np.count_nonzero(street),
                missingCity=n - np.count_nonzero(city),
                postingsWithoutCity=np.count_nonzero((street != 0) & (city == 0)),
            )
            cell = (y.astype("i8") + 90000000) // 5000 * 72001 + (x + 180000000) // 5000
            assert np.array_equal(cell[::size], [pair[0][0] for pair in pages])
            keys = cell, street, city, number, x, y, postcode
            if previous is not None:
                assert previous < tuple(k[0] for k in keys)
            previous = tuple(k[-1] for k in keys)
            equal = np.ones(n - 1, dtype=bool)
            for k in keys:
                assert not (equal & (k[1:] < k[:-1])).any()
                equal &= k[1:] == k[:-1]
            assert not equal.any()
        assert not f.read(1)
    return {k: int(v) for k, v in totals.items()}


def outputs():
    catalog = json.loads((official / "catalog.json").read_text())
    assert len(catalog) == 41
    result = {}
    for cc, counts in sorted(catalog.items()):
        folder = official / cc
        meta = json.loads((folder / "world.json").read_text())
        assert (
            meta["counts"] == counts and meta["cc"] == cc and meta["source"] == release
        )
        assert meta["quantum"] == 10 and not meta.get("adaptive")
        result[cc] = check_points(folder, meta)
        print(cc, result[cc], flush=True)
    return result


def edges():
    # Interleave two countries in one physical file, including a pair just
    # across a grid boundary. City IDs differing by 255 share a posting hint.
    out = scratch / "edges"
    national.CITY = out / "postal"
    national.CITY.mkdir(parents=True, exist_ok=True)
    rows = [
        ("AA", 999990, 0, "7", "N000"),
        ("BB", 1000010, 0, "7", "N000"),
        ("AA", 180000000, 0, "8", "East"),
        ("BB", -179999990, 0, "9", "West"),
        ("AA", 180000000, 90000000, "10", "North"),
        ("BB", 0, -90000000, "11", "South"),
    ]
    rows += [("AA", 2000000 + i, 0, "7", f"N{i:03}") for i in range(256)]
    data = pa.Table.from_pylist(
        [
            {
                "cc": cc,
                "x": x,
                "y": y,
                "street": "Straße",
                "number": num,
                "city": city,
                "postcode": "",
            }
            for cc, x, y, num, city in rows
        ]
    )
    path = out / "input.parquet"
    pq.write_table(data.drop(["city"]), path, row_group_size=7)
    pq.write_table(data.select(["city"]), national.CITY / path.name, row_group_size=7)
    catalog = {}
    for cc in ("AA", "BB"):
        (out / cc / "world.json").unlink(missing_ok=True)
        n = sum(row[0] == cc for row in rows)
        catalog[cc] = national.build(cc, [(path, n)], out / cc, 10, 1)["counts"]
    (out / "catalog.json").write_text(json.dumps(catalog))
    return out


def check(data, decoded):
    counts = data["counts"]
    assert counts.keys() == decoded.keys()
    for cc, source in counts.items():
        meta = json.loads((official / cc / "world.json").read_text())
        assert meta["sources"] == data["sources"][cc], cc
        for k, value in source.items():
            if k not in ("missingCity", "postingsWithoutCity"):
                assert meta["counts"][k] == value, (cc, k, meta["counts"][k], value)
        for k, value in decoded[cc].items():
            assert source[k] == value, (cc, k, source[k], value)
    totals = Counter()
    for source in counts.values():
        totals.update(source)
    numbered = totals["input"] - totals["noNumberOrPosition"]
    totals["rawWithoutStreet"] = numbered - totals["withStreet"]
    totals["rawWithoutCity"] = numbered - totals["withCity"]
    totals["uniqueWithStreetAndCity"] = (
        totals["postings"] - totals["postingsWithoutCity"]
    )
    command = [
        "node",
        str(Path(__file__).with_suffix(".mjs")),
        str(official),
        str(edges()),
    ]
    samples = sorted(data["samples"], key=lambda s: (s["cc"], s["file"], s["i"]))
    report = dict(
        counts=totals,
        rowGroups=data["groups"],
        crossShardDuplicates=data["crossShardDuplicates"],
        sampleRows=len(samples),
        **json.loads(
            subprocess.check_output(command, input=json.dumps(samples).encode())
        ),
    )
    (scratch / "audit.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2)
    )
    print(json.dumps(report, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    data = scan()
    (scratch / "sample.json").write_text(json.dumps(data))
    check(data, outputs())
