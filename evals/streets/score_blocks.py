"""Score the free-text block lookup using the same blinded requests as the full service."""

import argparse
from collections import Counter
from math import ceil
from pathlib import Path

import orjson

import fresh
import prospective
import rivals

BASE = Path("datasets/streets/scratch")
REPORTS = BASE / "reports"


def distribution(values):
    values.sort()
    return {
        key: values[ceil(len(values) * p) - 1]
        for key, p in (("p50", 0.5), ("p95", 0.95), ("p99", 0.99), ("max", 1))
    }


def transfers(predictions):
    counts = Counter()
    for r in predictions:
        assert 0 <= r["bytes"] <= 32000
        assert 0 <= r["loaded"] <= r["count"] <= r["bytes"] // 8
        assert not r.get("error") and bool(r["hits"]) == (r["reason"] == "found")
        assert not r["hits"] or r["loaded"] > 0
        counts[r["reason"]] += 1
    return {
        "n": len(predictions),
        "reasons": counts,
        **{
            k: distribution([r[k] for r in predictions])
            for k in ("bytes", "count", "loaded", "ms")
        },
    }


def grade(name):
    raw = (REPORTS / f"address-{name}.jsonl").read_bytes()
    lines = raw.splitlines()
    predictions = list(map(orjson.loads, lines))
    result = {"outputSHA256": rivals.digest(raw), "transfers": transfers(predictions)}
    if name == "public":
        rivals.sources(False)
        queries, _, meta = rivals.corpus("forward", False)
        result["inputSHA256"] = meta["sha256"]
        result["categories"] = rivals.summarize(
            queries, rivals.model_outcomes(queries, raw)
        )
        mask = [i for i, q in enumerate(queries) if q["kind"] == "address"]
        assert len(mask) == 4363
        result["addresses"] = transfers([predictions[i] for i in mask])
        queries = [queries[i] for i in mask]
        lines = [lines[i] for i in mask]
    else:
        if name == "future":
            queries, _ = fresh.cohort()
            folder = fresh.OUT
        else:
            queries, info = prospective.extract(prospective.window(False))
            folder = prospective.OUT
            assert info == orjson.loads(
                (prospective.SOURCE / "manifest.json").read_bytes()
            )
        text = b"".join(fresh.requests(queries, "forward"))
        assert text == (folder / "forward.jsonl").read_bytes()
        result["inputSHA256"] = rivals.digest(text)
    result["scores"], _ = fresh.score(queries, lines)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--initial", action="store_true")
    args = parser.parse_args()
    trials = ["public", "future"]
    if not args.initial:
        trials.append("prospective")
    data = {name: grade(name) for name in trials}
    print(orjson.dumps(data).decode())
