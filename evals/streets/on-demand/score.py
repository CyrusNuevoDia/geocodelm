"""Score the public HTTPS replay in request order, including misses and errors."""
import math
import sys
from pathlib import Path

import orjson

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from rivals import corpus, model_outcomes, sources, summarize


def percentile(rows, key, p):
    return sorted(row[key] for row in rows)[math.ceil(p * len(rows)) - 1]


sources(False)
lines = Path(sys.argv[1]).read_bytes().splitlines()
results = [orjson.loads(line) for line in lines]
if len(results) != 10363:
    raise ValueError("Expected 4,363 addresses and 6,000 GPS points")

for direction, kind in (("forward", "address"), ("reverse", "reverse")):
    queries, _, _ = corpus(direction, False)
    queries = [q for q in queries if q["kind"] == kind]
    rows = [r for r in results if r["direction"] == direction]
    data = b"\n".join(orjson.dumps(row) for row in rows)
    score = summarize(queries, model_outcomes(queries, data))["all"]
    print(direction, score)
    for key in ("ms", "gets", "bytes"):
        print(key, "p50 / p95", *(percentile(rows, key, p) for p in (0.5, 0.95)))
    print("Single GET", sum(r["gets"] == 1 for r in rows))
    print("Below 128 KB", sum(r["bytes"] < 128000 for r in rows))
