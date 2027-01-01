"""Take 50 public queries per direction after the initial 50 used for tuning."""
import json
import sys
from hashlib import sha256
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from rivals import blind, corpus

for direction in ("forward", "reverse"):
    rows, _, _ = corpus(direction, False)
    queries = [blind(row) for row in rows if row["kind"] in ("address", "reverse")]
    queries.sort(key=lambda row: sha256(("r2-latency-v1:" + row["id"]).encode()).digest())
    print(json.dumps(queries[50:100]))
