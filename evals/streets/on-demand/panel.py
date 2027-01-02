"""Prepare the public latency sample or all complete addresses and GPS points."""
import json
import sys
from hashlib import sha256
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from rivals import blind, corpus

full = sys.argv[1:] == ["--full"]
kinds = ("address", "reverse") if full else ("address", "reverse", "town")
for kind in kinds:
    direction = "reverse" if kind == "reverse" else "forward"
    rows, _, _ = corpus(direction, False)
    queries = [blind(row) for row in rows if row["kind"] == kind]
    if full:
        print(json.dumps(queries))
        continue
    queries.sort(key=lambda row: sha256(("r2-latency-v1:" + row["id"]).encode()).digest())
    print(json.dumps(queries[100:150]))
