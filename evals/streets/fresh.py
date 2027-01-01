"""Blind post-freeze OSM node replay. Run prepare, then score --model DIR.

Replay only the requests in scratch/fresh. Keep src/future out of all indexes
and development. A new OSM node need not represent a previously unknown house.
"""

import argparse
from collections import Counter
from hashlib import sha256
from pathlib import Path

import orjson
import pyarrow.parquet as pq
from rivals import FIELDS, blind, digest, distance, model_outcomes

ROOT = Path("datasets/streets")
SOURCE = ROOT / "src/future"
OUT = ROOT / "scratch/fresh"
# The ordered daily source digests frozen in future.py, independent of Parquet encoding.
INPUT_HASH = "f1c016ee4b5f32f2a926b0364e3f1820a404dc8a99475dfbf40b2c3b00d5fa1b"
EXTRA = (
    "house1_literal",
    "house5_literal",
    "strict1",
    "strict5",
    "street_returned1",
    "street_returned5",
)


def cohort():
    source = SOURCE / "nodes.parquet"
    manifest = orjson.loads((SOURCE / "manifest.json").read_bytes())
    days = b"".join(bytes.fromhex(day["sha256"]) for day in manifest["days"])
    if (
        not manifest["evaluation_only"]
        or digest(days) != INPUT_HASH
        or digest(source.read_bytes()) != manifest["sha256"]
        or manifest["invalid"]
        or manifest["surviving"] != pq.read_metadata(source).num_rows
        or manifest["surviving"] != manifest["usable"] + manifest["incomplete"]
        or manifest["ever_addressed"]
        != manifest["surviving"] + manifest["removed"] + manifest["deleted"]
    ):
        raise ValueError("Invalid future source or cohort counts")
    table = pq.read_table(
        source,
        columns=["id", "x", "y", "street", "number", "city"],
        filters=[("usable", "=", True)],
    )
    if (
        len(table) != manifest["usable"]
        or len(table) != 165821
        or len(set(table["id"].to_pylist())) != len(table)
    ):
        raise ValueError("Incomplete or duplicated future cohort")
    rows = table.to_pylist()
    for row in rows:
        row["x"] /= 10_000_000
        row["y"] /= 10_000_000
        row["index"] = row.pop("id")
        row["q"] = f"{row['street']} {row['number']}, {row['city']}"
    return rows, manifest


def requests(rows, direction):
    """Order the cohort in place for scoring and yield only the public endpoint inputs."""
    # Separate ID domains and order prevent a positional join against the other endpoint.
    for row in rows:
        row["id"] = "fresh-" + direction
        row["kind"] = "address" if direction == "forward" else "reverse"
    rows.sort(key=lambda row: blind(row)["id"])
    previous = None
    for row in rows:
        request = blind(row)
        if request["id"] == previous:
            raise ValueError(f"Duplicate {direction} request")
        previous = request["id"]
        yield orjson.dumps(request, option=orjson.OPT_APPEND_NEWLINE)


def score_row(query, line):
    # rivals validates the submission ID, hits, error and coordinates. Its raw
    # metric strips and casefolds, so count literal labels independently too.
    (counts,) = model_outcomes([query], line)
    for rank, hit in enumerate(orjson.loads(line)["hits"], 1):
        street = hit.get("street")
        if street is not None and not isinstance(street, str):
            raise ValueError("Invalid street label")
        literal = (
            hit.get("number") == query["number"]
            and distance(query, hit["lon"], hit["lat"]) <= 100
        )
        for k in (1, 5) if rank == 1 else (5,):
            if street and street.strip():
                counts[f"street_returned{k}"] = 1
            if literal:
                counts[f"house{k}_literal"] = 1
                if street == query["street"]:
                    counts[f"strict{k}"] = 1
    return counts


def score(rows, predictions):
    totals = Counter()
    checksum = sha256()
    for i, (query, line) in enumerate(zip(rows, predictions, strict=True), 1):
        checksum.update(line)
        try:
            totals.update(score_row(query, line))
        except (ValueError, TypeError) as error:
            raise ValueError(
                f"Invalid {query['kind']} prediction on line {i}"
            ) from error
    result = {field: totals[field] for field in FIELDS + EXTRA}
    result["coverage"] = totals["with_result"] / totals["n"]
    return result, checksum.hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("prepare")
    commands.add_parser("score").add_argument("--model", type=Path, required=True)
    args = parser.parse_args()
    rows, manifest = cohort()
    prepare = args.command == "prepare"
    report = {"source": manifest, "inputs": {}, "model_sha256": {}, "scores": {}}
    print(len(rows), "usable of", manifest["ever_addressed"], "newly addressed nodes")
    for direction in ("forward", "reverse"):
        path = OUT / f"{direction}.jsonl"
        checksum = sha256()
        if prepare:
            OUT.mkdir(parents=True, exist_ok=True)
            partial = path.with_suffix(".partial")
            with partial.open("wb") as stream:
                for line in requests(rows, direction):
                    checksum.update(line)
                    stream.write(line)
            partial.replace(path)
        else:
            for line in requests(rows, direction):
                checksum.update(line)
            if checksum.hexdigest() != digest(path.read_bytes()):
                raise ValueError(f"Changed request file: {path}")
            with (args.model / path.name).open("rb") as predictions:
                scores, model_hash = score(rows, predictions)
            report["scores"][direction] = scores
            report["model_sha256"][direction] = model_hash
        report["inputs"][direction] = checksum.hexdigest()
        print(path, checksum.hexdigest())
    if not prepare:
        path = args.model / "scores.json"
        path.write_bytes(
            orjson.dumps(report, option=orjson.OPT_INDENT_2 | orjson.OPT_APPEND_NEWLINE)
        )
        print(path)


if __name__ == "__main__":
    main()
