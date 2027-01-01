"""Select the same 50 public addresses and GPS points as v2, plus 50 towns."""
import json
import sys
from hashlib import sha256
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from rivals import blind, corpus

for kind in ("address", "reverse", "town"):
    direction = "reverse" if kind == "reverse" else "forward"
    rows, _, _ = corpus(direction, False)
    queries = [blind(row) for row in rows if row["kind"] == kind]
    queries.sort(key=lambda row: sha256(("r2-latency-v1:" + row["id"]).encode()).digest())
    print(json.dumps(queries[100:150]))
