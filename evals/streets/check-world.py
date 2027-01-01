"""Run from the repo root with datasets/streets/.venv/bin/python3 evals/streets/check-world.py [index] [E7-reference], relative to scratch."""

import json
import os
import struct
import subprocess
import sys
from argparse import Namespace
from hashlib import file_digest, sha256
from itertools import batched, pairwise
from pathlib import Path

import numpy as np
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq
import zstandard as zstd

sys.dont_write_bytecode = True
import world_build as builder

root = Path("datasets/streets").resolve()
folder = root / "scratch" / (sys.argv[1] if len(sys.argv) > 1 else "earth")
edge = root / "scratch/world-check" / folder.name
reference = root / "scratch" / sys.argv[2] if len(sys.argv) > 2 else None
source = root / builder.SOURCE
changes = root / builder.CHANGES
meta = json.loads((folder / "world.json").read_bytes())
assert meta["version"] == 3
counts, page = meta["counts"], meta["page"]
quantum = meta.get("quantum", 1)
assert quantum > 0 and meta["step"] % quantum == 0


def synthetic():
    # One key crosses two page breaks. The other points exercise wrap and cell boundaries.
    rows = [(100 + i * 1e-7, 15, "Straße", "7") for i in range(2050)]
    rows += [
        (179.9999, 0, "A", "1"),
        (0.00501, 1, "B", "2"),
        (180, -90, "C", "3"),
        (180, 90, "D", "4"),
        (10, 20, "E", "5"),
        (10, 20, "E", "5"),
    ]
    edge.mkdir(parents=True, exist_ok=True)
    data = pa.Table.from_pylist(
        [
            {
                "geometry": struct.pack("<BIdd", 1, 1, x, y),
                "type": "node",
                "id": i,
                "addr:street": street,
                "addr:housenumber": number,
                "addr:place": "",
                "addr:city": f"N{i % 256:03}" if street != "E" else "N000",
                "addr:postcode": str(10001 + i % 2) if street == "E" else "",
            }
            for i, (x, y, street, number) in enumerate(rows)
        ]
    )
    pq.write_table(data, edge / "fixture.parquet")
    previous = Path.cwd(), builder.SOURCE
    try:
        os.chdir(edge)
        builder.SOURCE = Path("fixture.parquet")
        builder.build(
            Namespace(
                groups=1,
                changes=False,
                photon=False,
                out=".",
                level=1,
                threads=1,
                quantum=quantum if meta.get("adaptive") else 1,
            )
        )
    finally:
        os.chdir(previous[0])
        builder.SOURCE = previous[1]


def center(e7):
    return (e7 // quantum) * quantum + quantum // 2


def samples():
    base = pq.ParquetFile(source)
    assert meta["available"] == base.num_row_groups
    if meta["changesSHA256"]:
        assert meta["groups"] == base.num_row_groups
    assert counts["input"] == sum(
        base.metadata.row_group(i).num_rows for i in range(meta["groups"])
    )
    columns = [
        "id",
        "type",
        "geometry",
        "addr:housenumber",
        "addr:street",
        "addr:place",
        "addr:city",
        "addr:postcode",
    ]
    changed = {}
    ids = np.empty(0, dtype=np.int64)
    if meta["changesSHA256"]:
        overlay = pq.ParquetFile(changes)
        ids = overlay.read(columns=["id"])["id"].to_numpy()
        assert np.all(ids[:-1] < ids[1:])
        for batch in overlay.iter_batches():
            for removed in (True, False):
                rows = batch.filter(
                    pc.is_null(batch["x"]) if removed else pc.is_valid(batch["x"])
                )
                for row in rows.slice(0, 4).to_pylist():
                    changed[row["id"]] = row
    targets = pa.array(list(changed), type=pa.int64())
    result = []

    def add(kind, row, absent=False):
        if not row["number"]:
            return
        if row["street"]:
            row["place"] = ""
        original = [row["lon"], row["lat"]]
        for axis, limit in (("lon", 180), ("lat", 90)):
            value = round(row[axis] * 1e7)
            assert abs(center(value) - value) <= quantum // 2
            row[axis] = min(limit, center(value) / 1e7)
        result.append(
            {
                "kind": kind,
                "record": row,
                "original": original,
                "absent": absent,
                "ids": [],
            }
        )

    def labels(row, fields):
        return {
            field: (row[key] or "").strip(" ")
            for field, key in zip(
                ("number", "street", "place", "city", "postcode"), fields
            )
        }

    original = {}
    rng = np.random.default_rng(81)
    for group in range(meta["groups"]):
        batch = base.read_row_group(group, columns=columns)
        selected = batch.take(rng.choice(len(batch), 3, replace=False))
        if changed:
            subset = batch.filter(pc.is_in(batch["id"], value_set=targets))
            selected = pa.concat_tables([selected, subset])
        for row in selected.to_pylist():
            if row["geometry"] is None:
                continue
            x, y = struct.unpack("<dd", row["geometry"][5:])
            record = dict(
                lon=round(x * 1e7) / 1e7,
                lat=round(y * 1e7) / 1e7,
                node=row["type"] == "node",
                **labels(row, columns[3:]),
            )
            i = ids.searchsorted(row["id"])
            if record["node"] and i < len(ids) and row["id"] == ids[i]:
                original[row["id"]] = record
            else:
                add("base", record)

    def updated(row):
        return dict(
            lon=row["x"] / 1e7,
            lat=row["y"] / 1e7,
            node=True,
            **labels(row, ("number", "street", "place", "city", "postcode")),
        )

    for key, row in changed.items():
        old = original.get(key)
        if row["x"] is None:
            assert old
            add("deleted" if row["deleted"] else "removed", old, True)
            continue
        record = updated(row)
        if old and old != record:
            add("superseded", old, True)
        add("updated" if old else "added", record)
    # A deletion and a fresh ID can have identical public fields. Check that
    # exactly the independently observed replacements remain in both indexes.
    obsolete = [sample for sample in result if sample["absent"]]
    if obsolete:
        xs = [round(sample["record"]["lon"] * 1e7) for sample in obsolete]
        replacements = []
        for batch in overlay.iter_batches():
            valid = batch.filter(pc.is_valid(batch["x"]))
            for row in valid.filter(
                np.isin(center(valid["x"].to_numpy()), xs)
            ).to_pylist():
                record = updated(row)
                record.update(lon=center(row["x"]) / 1e7, lat=center(row["y"]) / 1e7)
                if record["street"]:
                    record["place"] = ""
                replacements.append(record)
        for sample in obsolete:
            sample["replacements"] = replacements.count(sample["record"])
    return result


def blocks(field, path=folder):
    index = np.fromfile(path / (field + ".idx"), "<u8").reshape(-1, 2)
    assert len(index) == (counts[field] + page - 1) // page + 1
    decoder = zstd.ZstdDecompressor()
    with (path / (field + ".bin")).open("rb") as data:
        for (first, start), (_, end) in pairwise(index):
            assert data.tell() == start and end > start
            yield int(first), decoder.decompress(data.read(int(end - start)))
        assert not data.read(1)


def folds(field):
    digest = sha256()
    empty = []
    for first, raw in blocks(field):
        for i, label in enumerate(json.loads(raw), first):
            key = builder.key(label, field)
            if label and not key:
                empty.append(i)
            digest.update((key + "\n").encode())
    return {"digest": digest.hexdigest(), "empty": empty}


def numeric(field, cols, path=folder):
    # Decode entire batches independently of the JS reader. Check the page
    # directory against reconstructed sort keys, including partial last pages.
    for i, chunk in enumerate(batched(blocks(field, path), 512)):
        first, raw = zip(*chunk)
        planes = np.frombuffer(b"".join(raw), "u1").reshape(-1, cols, 4, page)
        words = planes.transpose(0, 1, 3, 2).copy().view("<u4")[..., 0]
        delta = (words >> 1) ^ -(words & 1)
        values = delta.cumsum(axis=2, dtype=np.uint32).view("<i4")
        if field == "postings":
            # The local index restarts at every street change within the page.
            starts = np.arange(delta.shape[0] * page).reshape(-1, page)
            starts[:, 1:][delta[:, 1, 1:] == 0] = 0
            np.maximum.accumulate(starts, axis=1, out=starts)
            local = values[:, 2]
            local -= (local - delta[:, 2].view("<i4")).ravel()[starts]
        valid = counts[field] - i * 512 * page
        yield first, values.transpose(1, 0, 2).reshape(cols, -1)[:, :valid]


def routes():
    starts, entries = [], []
    count = 0
    assert counts["routes"] == counts["street"]
    for i, (first, raw) in enumerate(blocks("routes")):
        assert first == i * page
        size = min(page, counts["street"] - first)
        words = np.frombuffer(raw, "u1").reshape(4, -1).T.copy().view("<u4").ravel()
        words = ((words >> 1) ^ -(words & 1)).cumsum(dtype=np.uint32)
        offsets = words[:size]
        assert offsets[0] == size and offsets[-1] <= len(words)
        assert np.all(offsets[1:] >= offsets[:-1])
        starts.append(offsets - size + count)
        entries.append(words[size:])
        count += len(words) - size
    return np.r_[np.concatenate(starts), count], np.concatenate(entries)


def postings():
    starts, table = routes()
    # Cut batches between keys so the eight-row hint threshold is global.
    tail = np.empty((4, 0), dtype=np.int32)
    for first, (number, street, local) in numeric("postings", 3):
        assert 0 < street.min() and street.max() < counts["street"]
        terms = number.astype("i8") * counts["street"] + street
        assert np.array_equal(terms[::page], first)
        assert local.min() >= 0 and np.all(local < starts[street + 1] - starts[street])
        pairs = table[starts[street] + local]
        rows = np.stack(
            (number, street, pairs >> 8, pairs & 255), dtype=np.int32, casting="unsafe"
        )
        rows = np.concatenate((tail, rows), axis=1)
        terms = rows[0].astype("i8") * counts["street"] + rows[1]
        assert np.all(terms[1:] >= terms[:-1])
        cut = terms.searchsorted(terms[-1])
        if cut:
            yield terms[:cut], rows[2, :cut], rows[3, :cut]
        tail = rows[:, cut:].copy()
    if tail.shape[1]:
        yield tail[0].astype("i8") * counts["street"] + tail[1], tail[2], tail[3]


def verify_postings(keys):
    # Each page supplies one stream, sorted by key and then original row.
    # Consume each stream in posting order without a second planet-sized sort.
    cursors = np.arange(0, len(keys), page)
    total = hinted = 0
    for terms, ids, hint in postings():
        assert ids.min() >= 0 and ids.max() < len(cursors)
        assert np.all((terms[1:] != terms[:-1]) | (ids[1:] >= ids[:-1]))
        sizes = np.diff(np.r_[0, np.flatnonzero(np.diff(terms)) + 1, len(terms)])
        common = np.repeat(sizes >= 8, sizes)
        order = np.argsort(ids, kind="stable")
        pages = ids[order]
        starts = np.r_[0, np.flatnonzero(np.diff(pages)) + 1]
        lengths = np.diff(np.r_[starts, len(pages)])
        positions = np.arange(len(pages)) - np.repeat(starts, lengths)
        positions += cursors[pages]
        assert np.array_equal(positions // page, pages)
        cursors[pages[starts]] += lengths
        expected = keys[positions]
        assert np.array_equal(expected >> 8, terms[order])
        assert np.array_equal(np.where(common[order], expected & 255, 0), hint[order])
        keys[positions] = 0
        hinted += int(common.sum())
        total += len(terms)
    assert total == counts["postings"] and not keys.any()
    return int(hinted)


def cell(x, y):
    return (x + 1800000000) // meta["step"] + (y + 900000000) // meta["step"] * meta[
        "width"
    ]


def decode_coords(x, y, flags):
    residual = (flags >> 2) - 1
    exact = residual >= 0
    if meta.get("adaptive"):
        assert residual.max() < quantum**2
        # Quantization divides the spatial grid exactly. Any bin spanning
        # two batches belongs to the boundary cells, which must stay exact.
        bins = (x.astype("i8") << 32) + y
        order = bins.argsort()
        paired = np.diff(bins[order]) == 0
        assert exact[order[1:][paired]].all() and exact[order[:-1][paired]].all()
    else:
        assert not exact.any()
    lon = x.astype("i8") * quantum + np.where(exact, residual % quantum, quantum // 2)
    lat = y.astype("i8") * quantum + np.where(exact, residual // quantum, quantum // 2)
    return np.minimum(lon, 1800000000), np.minimum(lat, 900000000), exact


def verify_index(records, folds):
    targets = {}
    for sample in records:
        x, y = (round(sample["record"][axis] * 1e7) for axis in ("lon", "lat"))
        targets.setdefault(cell(x, y), []).append((x, y, sample))
    wanted = np.array(sorted(targets))
    keys = np.zeros(counts["points"], dtype=np.int64)
    if reference:
        baseline = json.loads((reference / "world.json").read_bytes())
        assert baseline.get("quantum", 1) == 1
        for name in ("inputSHA256", "changesSHA256", "counts", "page"):
            assert baseline[name] == meta[name]
        for field in builder.FIELDS:
            for actual, expected in zip(
                blocks(field), blocks(field, reference), strict=True
            ):
                assert actual == expected
        original = numeric("points", 7, reference)
    exact_rows = max_delta = max_metres = 0
    offset = last = omitted = places = no_street = no_number = both = 0
    for first, rows in numeric("points", 7):
        qx, qy, street, number, city, postcode, flags = rows
        for values, field in zip((street, number, city, postcode), builder.FIELDS):
            assert values.min() >= 0 and values.max() < counts[field]
        assert flags.min() >= 0
        x, y, exact = decode_coords(qx, qy, flags)
        exact_rows += int(exact.sum())
        if reference:
            starts, raw = next(original)
            assert first == starts and np.array_equal(rows[2:6], raw[2:6])
            assert np.array_equal(flags & 3, raw[6])
            for axis, encoded, decoded in ((raw[0], qx, x), (raw[1], qy, y)):
                assert np.array_equal(encoded, axis // quantum)
                delta = abs(decoded - axis)
                assert not delta[exact].any() and delta.max() <= quantum // 2
                max_delta = max(max_delta, int(delta.max()))
            rad = np.pi / 1_800_000_000
            a = np.sin((raw[1] - y) * rad / 2) ** 2
            a += (
                np.cos(raw[1] * rad)
                * np.cos(y * rad)
                * np.sin((raw[0] - x) * rad / 2) ** 2
            )
            max_metres = max(max_metres, 12742000 * np.arcsin(np.sqrt(a.max())))
        assert abs(x).max() <= 1800000000 and abs(y).max() <= 900000000
        cells = cell(x, y)
        if meta.get("adaptive"):
            assert exact[cells == cells[0]].all() and exact[cells == cells[-1]].all()
        for target in wanted[
            wanted.searchsorted(cells[0]) : wanted.searchsorted(cells[-1], "right")
        ]:
            lo, hi = cells.searchsorted(target), cells.searchsorted(target, "right")
            for lon, lat, sample in targets[target]:
                same = (x[lo:hi] == lon) & (y[lo:hi] == lat)
                if meta.get("adaptive"):
                    a, b = (round(value * 1e7) for value in sample["original"])
                    preserved = exact[lo:hi] & (x[lo:hi] == a) & (y[lo:hi] == b)
                    if preserved.any():
                        sample["record"].update(lon=a / 1e7, lat=b / 1e7)
                        sample["preserved"] = True
                    same = preserved | (~exact[lo:hi] & same)
                sample["ids"].extend((offset + lo + np.flatnonzero(same)).tolist())
        assert np.array_equal(cells[::page], first)
        assert last <= cells[0] and np.all(cells[:-1] <= cells[1:])
        last = cells[-1]
        missing = street == 0
        blank_number = np.isin(number, folds["number"]["empty"]) & ~missing
        blank_street = np.isin(street, folds["street"]["empty"])
        no_number += int(np.count_nonzero(blank_number))
        no_street += int(np.count_nonzero(blank_street))
        both += int(np.count_nonzero(blank_number & blank_street))
        places += int(np.count_nonzero(flags & 2))
        omitted += int(np.count_nonzero(missing))
        terms = np.where(missing, -1, number.astype("i8") * counts["street"] + street)
        values = np.where(missing, 0, terms * 256 + 1 + city % 255)
        terms = np.pad(terms, (0, -len(x) % page), constant_values=-1).reshape(-1, page)
        order = np.argsort(terms.astype("u8"), axis=1, kind="stable")
        order += np.arange(len(terms))[:, None] * page
        keys[offset : offset + len(x)] = values[order.ravel()[: len(x)]]
        offset += len(x)
    assert offset == counts["points"] and omitted == counts["noStreetOrPlace"]
    assert counts["postings"] == offset - omitted
    hinted = verify_postings(keys)
    total = counts["postings"]
    blanks = no_street + no_number - both
    return {
        "points": offset,
        "postings": total,
        "noStreetOrPlace": omitted,
        "places": places,
        "residuals": exact_rows,
        "maxDeltaE7": max_delta if reference else None,
        "hinted": hinted,
        "maxMetres": float(max_metres) if reference else None,
        "emptyNumber": no_number,
        "emptyStreet": no_street,
        "both": both,
        "emptyFoldPostings": blanks,
        "searchable": total - blanks,
    }


def main():
    for path, key in ((source, "inputSHA256"), (changes, "changesSHA256")):
        if meta[key]:
            with path.open("rb") as f:
                assert file_digest(f, "sha256").hexdigest() == meta[key]
    print(folder, meta, flush=True)
    synthetic()
    records = samples()
    pa.default_memory_pool().release_unused()
    print(len(records), "source examples", flush=True)
    checks = {
        "samples": records,
        "reference": str(reference) if reference else None,
        "digests": {key: folds(key) for key in ("number", "street")},
    }
    summary = verify_index(records, checks["digests"])
    print(summary, flush=True)
    run = subprocess.run(
        ["mise", "exec", "--", "node", "evals/streets/check-world.mjs", folder, edge],
        input=json.dumps(checks),
        text=True,
        stdout=subprocess.PIPE,
        check=True,
    )
    report = {
        "audit": summary,
        "searches": json.loads(run.stdout),
        "reference": reference.name if reference else None,
        "meta": meta,
    }
    (edge / "audit.json").write_text(json.dumps(report, indent=2, default=int))
    print(run.stdout, flush=True)


if __name__ == "__main__":
    main()
