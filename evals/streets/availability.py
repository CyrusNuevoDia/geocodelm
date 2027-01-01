"""Can the original indexes supply a correct answer for each new OSM node?

Run after fresh.py score. Only the blind coordinates reach the Node process.
The evaluator may pick an answer from any point within 100 m, even when a
forward query would not find that point. This gives an optimistic upper bound.
"""

from collections import Counter
from hashlib import sha256
from pathlib import Path
from subprocess import PIPE, Popen

import orjson
from fresh import OUT, cohort, requests
from rivals import blind, distance, forms

METRICS = ("point", "normalized_number", "literal_number", "literal_street_and_number")


def records(row, hits, wanted):
    result = {}
    for lon, lat, number, street in hits:
        if distance(row, lon, lat) > 100:
            continue
        same = number == row["number"]
        result[lon, lat, number, street] = (
            True,
            bool(forms(number.strip().casefold()) & wanted),
            same,
            same and street == row["street"],
        )
    return result


def bound(rows):
    distinct = {}
    repeated = {}
    for direction in ("forward", "reverse"):
        keys = Counter(
            r["q"] if direction == "forward" else (r["x"], r["y"]) for r in rows
        )
        distinct[direction] = len(keys)
        repeated[direction] = {key: [] for key, n in keys.items() if n > 1}
    digest = sha256()
    for line in requests(rows, "reverse"):
        digest.update(line)
    seen = set()
    totals = {source: Counter() for source in ("osm", "registers", "augmented")}
    command = ["mise", "exec", "--", "node", str(Path(__file__).with_suffix(".mjs"))]
    with Popen(command, stdout=PIPE) as process:
        header = orjson.loads(process.stdout.readline())
        if header["n"] != len(rows) or header["inputSHA256"] != digest.hexdigest():
            raise ValueError("Changed coordinate requests")
        for line in process.stdout:
            i, opaque, atlas, registers = orjson.loads(line)
            if i in seen or not 0 <= i < len(rows) or blind(rows[i])["id"] != opaque:
                raise ValueError("Invalid or repeated request")
            seen.add(i)
            row = rows[i]
            wanted = forms(row["number"].strip().casefold())
            a = records(row, atlas, wanted)
            b = records(row, registers, wanted)
            both = a | b
            for direction, key in (
                ("forward", row["q"]),
                ("reverse", (row["x"], row["y"])),
            ):
                if key in repeated[direction]:
                    repeated[direction][key].append({"osm": a, "augmented": both})
            for source, candidates in (
                ("osm", a),
                ("registers", b),
                ("augmented", both),
            ):
                for field, flags in zip(METRICS, zip(*candidates.values())):
                    totals[source][field] += any(flags)
        if process.wait() or len(seen) != len(rows):
            raise ValueError("Incomplete enumeration")
    # Identical inputs must share their first answer. Count an ID only once
    # per eligible answer, then choose the most useful record for each group.
    consistent = {}
    for model in ("osm", "augmented"):
        receipt = orjson.loads((OUT / model / "timing.json").read_bytes())
        if any(receipt[k] != v for k, v in header[model].items()):
            raise ValueError("Serving index or code changed after scoring")
        consistent[model] = {}
        for direction, groups in repeated.items():
            loss = Counter()
            for group in groups.values():
                for j, metric in enumerate(METRICS):
                    votes = Counter()
                    covered = 0
                    for item in group:
                        answers = [
                            key for key, flags in item[model].items() if flags[j]
                        ]
                        covered += bool(answers)
                        votes.update(answers)
                    loss[metric] += covered - max(votes.values(), default=0)
            consistent[model][direction] = totals[model] - loss
    return {
        "enumeration": header,
        "distinct": distinct,
        "present": totals,
        "deterministic": consistent,
    }


if __name__ == "__main__":
    rows, _ = cohort()
    report = bound(rows)
    path = OUT / "availability.json"
    path.write_bytes(
        orjson.dumps(report, option=orjson.OPT_INDENT_2 | orjson.OPT_APPEND_NEWLINE)
    )
    print(path, report["deterministic"])
