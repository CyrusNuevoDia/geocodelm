"""Reverse selection audit, from the repository root.

Run after the main ten-day challenge and availability census. The original
selection and sampling protocol is in cityless.json. Replays include runtime
measurements, so check their own receipts and compare scores, not wall times.
"""

import argparse
import hashlib
import math
import subprocess
from collections import Counter, defaultdict
from pathlib import Path

import fresh
import numpy as np
import orjson
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq
from availability import METRICS, records
from rivals import FIELDS, blind, digest, forms

OUT = fresh.OUT.parent / "selection"
DESIGN = "15acb92186f15f2abe5bb7e232baecadf6eab999364bea10f304b09c5101f24b"
ENGINES = ("osm", "augmented")
GROUPS = ("original", "cityless", "combined")


def load(path):
    return orjson.loads(path.read_bytes())


def encode(value):
    return orjson.dumps(
        value,
        option=orjson.OPT_INDENT_2 | orjson.OPT_SORT_KEYS | orjson.OPT_APPEND_NEWLINE,
    )


def checksum(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def check_files():
    protocol = Path(__file__).with_suffix(".json")
    assert checksum(protocol) == DESIGN
    design = load(protocol)
    here = Path(__file__).parent
    for name, expected in design["scorerSHA256"].items():
        assert checksum(here / name) == expected
    return design


def cohorts(design):
    assert fresh.INPUT_HASH == design["dailySHA256"]
    path = fresh.SOURCE / "nodes.parquet"
    assert checksum(path) == design["sourceSHA256"]
    original, manifest = fresh.cohort()
    table = pq.read_table(
        path,
        columns=["id", "x", "y", "street", "number", "city", "usable"],
        use_threads=False,
    )
    assert len(table) == pc.count_distinct(table["id"]).as_py() == 216588

    # Arrow and DuckDB both use RE2. Keep the original strings for literal scoring.
    def present(key):
        return pc.fill_null(pc.match_substring_regex(table[key], r"\S"), False)

    eligible = pc.and_(present("street"), present("number"))
    tagged = pc.and_(eligible, present("city"))
    assert pc.all(pc.equal(tagged, table["usable"])).as_py()
    assert pc.sum(eligible).as_py() == manifest["street_number"] == 205784
    absent = table.filter(pc.and_(eligible, pc.invert(tagged))).to_pylist()
    assert len(absent) == 39963 and len(original) == 165821
    assert not {r["index"] for r in original}.intersection(r["id"] for r in absent)
    for row in absent:
        row["index"] = row.pop("id")
        row["x"] /= 10_000_000
        row["y"] /= 10_000_000
    return original, absent


def position(row):
    return row["x"], row["y"]


def replay(rows, design, execute):
    # requests orders each list in place by blinded ID, as in the original replay.
    original = digest(b"".join(fresh.requests(rows[0], "reverse")))
    assert checksum(fresh.OUT / "reverse.jsonl") == original
    masked = b"".join(fresh.requests(rows[1], "reverse"))
    path = OUT / "reverse.jsonl"
    if execute:
        path.write_bytes(masked)
    assert path.read_bytes() == masked
    receipts = {}
    for name in (*ENGINES, "availability"):
        if execute:
            print("Running", name, flush=True)
            subprocess.run(
                [
                    "mise",
                    "exec",
                    "--",
                    "node",
                    "--v8-pool-size=1",
                    Path(__file__).with_suffix(".mjs"),
                    name,
                ],
                check=True,
            )
        meta = load(OUT / f"{name}.json")
        assert meta["modelSHA256"] == design["modelSHA256"]
        assert (
            meta["dataSHA256"]
            == design["dataSHA256"]["augmented" if name == "availability" else name]
        )
        assert meta["n"] == len(rows[1]) and meta["inputSHA256"] == digest(masked)
        assert meta["outputSHA256"] == checksum(OUT / f"{name}.jsonl")
        receipts[name] = meta
    for engine in ENGINES:
        before = fresh.OUT / engine
        scores = load(before / "scores.json")
        assert scores["inputs"]["reverse"] == original
        assert scores["model_sha256"]["reverse"] == checksum(before / "reverse.jsonl")
        timing = load(before / "timing.json")
        assert all(
            timing[k] == receipts[engine][k] for k in ("dataSHA256", "modelSHA256")
        )
    return receipts


def outcomes(rows, paths, cells):
    scores = {e: Counter() for e in ENGINES}
    paired = Counter()
    with paths[0].open("rb") as osm, paths[1].open("rb") as augmented:
        for row, first, second in zip(rows, osm, augmented, strict=True):
            hits = []
            for engine, line in zip(ENGINES, (first, second), strict=True):
                result = fresh.score_row(row, line)
                scores[engine].update(result)
                hits.append(result["house1_norm"])
            paired[
                ("neither", "augmentedOnly", "osmOnly", "both")[2 * hits[0] + hits[1]]
            ] += 1
            cell = tuple(math.floor(4 * value) for value in position(row))
            cells[cell] += (1, *hits)
    return scores, paired


def summarize(rows):
    cells = [defaultdict(lambda: np.zeros(3, dtype=np.int64)) for _ in rows]
    baseline = [fresh.OUT / engine / "reverse.jsonl" for engine in ENGINES]
    omitted = [OUT / f"{engine}.jsonl" for engine in ENGINES]
    a, first = outcomes(rows[0], baseline, cells[0])
    b, second = outcomes(rows[1], omitted, cells[1])
    pooled = {e: a[e] + b[e] for e in ENGINES}
    result = {}
    for group, counts, pairs in zip(
        GROUPS, (a, b, pooled), (first, second, first + second), strict=True
    ):
        result[group] = {"paired": dict(pairs)}
        for engine, score in counts.items():
            fields = {k: score[k] for k in FIELDS + fresh.EXTRA}
            fields["coverage"] = score["with_result"] / score["n"]
            if group == "original":
                assert (
                    fields
                    == load(fresh.OUT / engine / "scores.json")["scores"]["reverse"]
                )
            assert (
                score["n"]
                == sum(pairs.values())
                == score["with_result"] + score["empty"] + score["fail"]
            )
            assert score["house1_norm"] == pairs["both"] + pairs[engine + "Only"]
            result[group][engine] = fields
    return result, cells


def geographic_sensitivity(cells):
    keys = sorted(cells[0].keys() | cells[1].keys())
    # Cell x cohort x [n, core wins, augmented wins]. Draw both groups together.
    values = np.array([[group[key] for group in cells] for key in keys])
    summary = {}
    for group, matrix in zip(
        GROUPS, (values[:, 0], values[:, 1], values.sum(axis=1)), strict=True
    ):
        occupied = matrix[matrix[:, 0] > 0]
        rates = occupied[:, 1:] / occupied[:, :1]
        summary[group] = {
            "occupied": len(occupied),
            "largest": int(occupied[:, 0].max()),
            "equalCell": dict(zip(ENGINES, rates.mean(axis=0).tolist(), strict=True)),
        }

    def rates(totals):
        m = np.vstack((totals, totals.sum(axis=0)))
        raw = m[:, 1:] / m[:, :1]
        return np.column_stack((raw, raw[:, 1] - raw[:, 0]))

    rng = np.random.default_rng(20261231)
    draws = np.empty((2000, 3, 3))
    for i in range(len(draws)):
        chosen = rng.integers(len(keys), size=len(keys))
        draws[i] = rates(values[chosen].sum(axis=0))
    observed = rates(values.sum(axis=0))
    assert np.isfinite(draws).all()
    for i, group in enumerate(GROUPS):
        for field, j in (("rate", None), ("minusOriginal", 0)):
            if i == j:
                continue
            sample = draws[:, i] if j is None else draws[:, i] - draws[:, j]
            estimate = observed[i] if j is None else observed[i] - observed[j]
            lo, hi = np.percentile(sample, [2.5, 97.5], axis=0)
            summary[group][field] = {
                name: {
                    "estimate": float(estimate[k]),
                    "p025": float(lo[k]),
                    "p975": float(hi[k]),
                }
                for k, name in enumerate((*ENGINES, "augmentationGain"))
            }
    return summary


def conflict_loss(group):
    # Every identical coordinate must share one first answer, even across cohorts.
    if len(group) < 2:
        return Counter()
    loss = Counter()
    for j, metric in enumerate(METRICS):
        votes = Counter()
        covered = 0
        for candidates in group:
            matching = [answer for answer, flags in candidates.items() if flags[j]]
            votes.update(matching)
            covered += bool(matching)
        loss[metric] = covered - max(votes.values(), default=0)
    return loss


def candidates(row, atlas, registers):
    wanted = forms(row["number"].strip().casefold())
    a = records(row, atlas, wanted)
    b = records(row, registers, wanted)
    return {"osm": a, "registers": b, "augmented": a | b}


def availability(rows, scores):
    original, omitted = rows
    archive = load(fresh.OUT / "availability.json")
    old, new = (Counter(map(position, group)) for group in rows)
    shared = old.keys() & new.keys()
    assert len(old) == archive["distinct"]["reverse"]
    # Previously scored coordinates may occur in the newly included group.
    # Reconcile only the shared group votes against the archived ceiling.
    previous = defaultdict(list)
    for row in original:
        key = position(row)
        if key in shared:
            previous[key].append(row)
    repeated = defaultdict(list)
    present = {e: Counter() for e in (*ENGINES, "registers")}
    with (OUT / "availability.jsonl").open("rb") as stream:
        for row, line in zip(omitted, stream, strict=True):
            opaque, atlas, national = orjson.loads(line)
            assert opaque == blind(row)["id"]
            key = position(row)
            current = candidates(row, atlas, national)
            for source, options in current.items():
                for metric, flags in zip(METRICS, zip(*options.values())):
                    present[source][metric] += any(flags)
            if new[key] > 1 or key in shared:
                repeated[key].append(current)
                if len(repeated[key]) == 1 and key in shared:
                    previous[key] = [
                        candidates(r, atlas, national) for r in previous[key]
                    ]

    observed = {e: Counter(v) for e, v in archive["present"].items()}
    result = {}
    for group, coords, counts in zip(
        GROUPS,
        (old, new, old + new),
        (observed, present, {e: observed[e] + present[e] for e in present}),
        strict=True,
    ):
        result[group] = {
            "distinctCoordinates": len(coords),
            "repeatedCoordinates": sum(n > 1 for n in coords.values()),
            "rowsAtRepeatedCoordinates": sum(n for n in coords.values() if n > 1),
            "present": counts,
            "deterministic": {},
            "normalizedMisses": {},
        }
    for engine in ENGINES:
        local_loss, additional_loss = Counter(), Counter()
        for key, group in repeated.items():
            new_answers = [r[engine] for r in group]
            prior = [r[engine] for r in previous.get(key, ())]
            local_loss.update(conflict_loss(new_answers))
            additional_loss.update(conflict_loss(new_answers + prior))
            additional_loss.subtract(conflict_loss(prior))
        prior_bound = Counter(archive["deterministic"][engine]["reverse"])
        for group, bound in zip(
            GROUPS,
            (
                prior_bound,
                present[engine] - local_loss,
                prior_bound + present[engine] - additional_loss,
            ),
            strict=True,
        ):
            result[group]["deterministic"][engine] = bound
            found = result[group]["present"][engine]
            actual = scores[group][engine]
            assert (
                actual["strict1"]
                <= bound["literal_street_and_number"]
                <= found["literal_street_and_number"]
            )
            assert (
                actual["house1_norm"]
                <= bound["normalized_number"]
                <= found["normalized_number"]
            )
            assert (
                actual["house5_norm"]
                <= found["normalized_number"]
                <= found["point"]
                <= actual["n"]
            )
            result[group]["normalizedMisses"][engine] = {
                "noPoint": actual["n"] - found["point"],
                "noMatchingNumberNearby": found["point"] - found["normalized_number"],
                "matchingNumberBelowFirstOrUnreturned": found["normalized_number"]
                - actual["house1_norm"],
                "unavoidableIdenticalInputLoss": found["normalized_number"]
                - bound["normalized_number"],
            }
    return {"sharedCoordinates": len(shared), **result}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("run", "verify"))
    command = parser.parse_args().command
    if not __debug__:
        raise RuntimeError("Enable Python assertions")
    design = check_files()
    OUT.mkdir(parents=True, exist_ok=True)

    pa.set_cpu_count(1)
    pa.set_io_thread_count(1)
    rows = cohorts(design)
    receipts = replay(rows, design, command == "run")
    print(
        "Checking paired scores, geographic sensitivity and candidate coverage",
        flush=True,
    )
    scores, cells = summarize(rows)
    geography = geographic_sensitivity(cells)
    change = geography["combined"]["minusOriginal"]["augmented"]["estimate"]
    assert scores["original"]["augmented"]["house1_norm"] == 141348
    report = {
        "designSHA256": DESIGN,
        "runners": {
            f.name: checksum(f)
            for f in (Path(__file__), Path(__file__).with_suffix(".mjs"))
        },
        "receipts": receipts,
        "survivingWithoutStreetOrNumber": 216588 - sum(map(len, rows)),
        "scores": scores,
        "geography": geography,
        "availability": availability(rows, scores),
        "combinedMinusOriginalPP": 100 * change,
        "materialDecline": change <= -0.02,
    }
    target = OUT / "report.json"
    data = encode(report)
    if command == "run":
        target.write_bytes(data)
    assert target.read_bytes() == data
    print(target, checksum(target))


if __name__ == "__main__":
    main()
