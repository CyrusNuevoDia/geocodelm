"""Build the optional routing directory. Score single-file requests separately."""

import argparse
import csv
import io
import os
import struct
import subprocess
from collections import Counter

import orjson
import zstandard
from fresh import OUT, ROOT, cohort, requests, score_row
from rivals import blind, digest

scratch = ROOT / "scratch"
directory = scratch / "downloads/centers.zst"
results = OUT / "local"


def encode(rows):
    points = []
    seen = set()
    for row in rows:
        key, cc = int(row["id"]), row["cc"]
        assert key not in seen
        seen.add(key)
        if not row["file"]:
            assert not int(row["bytes"])
            continue
        x, y = round(float(row["lon"]) * 1e5), round(float(row["lat"]) * 1e5)
        radius = int(row["metres"])
        assert (
            1 <= radius <= 5000
            and 0 < int(row["bytes"]) <= 32000
            and int(row["inside"]) > 0
        )
        assert len(cc) == 2 and cc.isalpha() and row["file"] == f"{cc}/{key}.gca"
        points.append((y, x, key, radius, cc.encode("ascii")))
    raw = b"".join(struct.pack("<iiIH2s", *point) for point in sorted(points))
    packed = zstandard.ZstdCompressor(level=15, write_checksum=True).compress(raw)
    return len(seen), len(points), packed


def read_directory():
    catalog = scratch / "reports/downloads.csv"
    with catalog.open(newline="") as data:
        n, k, packed = encode(csv.DictReader(data))
    counts = orjson.loads(catalog.with_suffix(".json").read_bytes())
    assert n == counts["centers"] == 237941 and k == counts["files"]
    route = ROOT.parent.parent / "evals/streets"
    code = b"".join(
        (route / name).read_bytes()
        for name in (
            "nearby.mjs",
            "towns.mjs",
            "../../models/autocomplete/index.ts",
            "../../packages/core/src/spelling.ts",
        )
    )
    return packed, {
        "catalogSHA256": digest(catalog.read_bytes()),
        "routerSHA256": digest(code),
        "townsSHA256": digest((scratch / "towns/towns.zst").read_bytes()),
        "inputsSHA256": digest((scratch / "downloads/inputs.json").read_bytes()),
        "files": k,
        "bytes": len(packed),
        "sha256": digest(packed),
    }


def inputs(rows, direction):
    # Validate against the original public endpoint fields, then split
    # the same forward text into exactly three structured fields.
    text = b"".join(requests(rows, direction))
    assert text == (OUT / f"{direction}.jsonl").read_bytes()
    if direction == "reverse":
        return text
    batch = io.BytesIO()
    for q in rows:
        assert q["q"] == f"{q['street']} {q['number']}, {q['city']}"
        row = {
            "id": blind(q)["id"],
            "city": q["city"],
            "street": q["street"],
            "number": q["number"],
        }
        batch.write(orjson.dumps(row, option=orjson.OPT_APPEND_NEWLINE))
    return batch.getvalue()


def score(rows, direction, run):
    text = inputs(rows, direction)
    dest = results / f"{direction}.jsonl"
    if run:
        with dest.open("wb") as stream:
            subprocess.run(
                ["node", "evals/streets/nearby.mjs", "--batch"],
                env={**os.environ, "STREETS": str(scratch.resolve())},
                input=text,
                stdout=stream,
                check=True,
            )
    subset = Counter()
    total = Counter()
    baseline = Counter()
    files = Counter()
    global_file = OUT / "augmented" / dest.name
    with dest.open("rb") as a, global_file.open("rb") as b:
        for query, line, control in zip(rows, a, b, strict=True):
            counts = score_row(query, line)
            total.update(counts)
            file = orjson.loads(line)["file"]
            if not file:
                assert not counts["with_result"]
                continue
            files[file] += 1
            subset.update(counts)
            baseline.update(score_row(query, control))
    assert total["n"] == len(rows) and subset["n"] == baseline["n"]
    assert not total["fail"] and not baseline["fail"]
    # Bind the selected bytes to the same checked catalog as the router.
    with (scratch / "reports/downloads.csv").open(newline="") as csvfile:
        used = {
            r["file"]: r["sha256"]
            for r in csv.DictReader(csvfile)
            if r["file"] in files
        }
    assert used.keys() == files.keys()
    for file, sha in used.items():
        assert digest((scratch / "downloads" / file).read_bytes()) == sha
    selected = (
        "n",
        "with_result",
        "empty",
        "top1",
        "house1_norm",
        "house1_literal",
        "strict1",
    )
    return {
        "inputSHA256": digest(text),
        "outputSHA256": digest(dest.read_bytes()),
        "comparisonSHA256": digest(global_file.read_bytes()),
        "files": len(files),
        "usedSHA256": digest(orjson.dumps(used, option=orjson.OPT_SORT_KEYS)),
        "largestGroup": max(files.values()),
        **{
            label: {key: c[key] for key in selected}
            for label, c in (
                ("all", total),
                ("routed", subset),
                ("matchedGlobal", baseline),
            )
        },
    }


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("action", choices=("build", "run", "check"))
    args = p.parse_args()
    packed, meta = read_directory()
    if args.action == "build":
        directory.write_bytes(packed)
        print(meta)
        return
    assert directory.read_bytes() == packed
    run = args.action == "run"
    results.mkdir(exist_ok=True)
    rows, _ = cohort()
    report = {
        "directory": meta,
        **{
            direction: score(rows, direction, run)
            for direction in ("forward", "reverse")
        },
    }
    path = results / "scores.json"
    if run:
        path.write_bytes(
            orjson.dumps(report, option=orjson.OPT_INDENT_2 | orjson.OPT_APPEND_NEWLINE)
        )
    else:
        assert report == orjson.loads(path.read_bytes())
    print(orjson.dumps(report).decode())


if __name__ == "__main__":
    main()
