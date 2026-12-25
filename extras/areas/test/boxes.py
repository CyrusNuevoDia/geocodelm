"""Writes data/areas-test/overture.jsonl: name, code and extent of every country and region outline in Overture.

    cloud/run note=test-areas -- 'python extras/areas/test/boxes.py'

A second source beside GeoNames. A box is [south, west, north, east], and west > east when it crosses the 180th meridian.
"""
import json

import numpy as np
import pyarrow.parquet as pq

rows = pq.read_table("data/reverse/regions.parquet").to_pylist()
with open("data/areas-test/overture.jsonl", "w", encoding="utf8") as out:
    for r in rows:
        lng, lat = np.array(r["points"]).reshape(-1, 2).T / 2000  # reverse/labels/prepare.py stores 2,000 to a degree
        # The box is what's left of the globe without the widest gap in longitude.
        turns = np.unique(np.mod(lng, 360))
        gaps = np.diff(np.append(turns, turns[0] + 360))
        west, east = turns[(gaps.argmax() + 1) % len(turns)], turns[gaps.argmax()]
        wrap = lambda v: round(float((v + 180) % 360 - 180), 3)
        box = [float(lat.min()), wrap(west), float(lat.max()), wrap(east)]
        out.write(json.dumps({"level": "region" if r["admin1"] or r["subtype"] in ("region", "macroregion") else "country", "subtype": r["subtype"], "country": r["accepted"][0] if r["accepted"] else r["country"], "name": r["name"], "admin1": r["admin1"], "km2": r["km2"], "box": box}, ensure_ascii=False) + "\n")
print(len(rows), "outlines")
