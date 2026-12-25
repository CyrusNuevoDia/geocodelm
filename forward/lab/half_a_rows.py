"""python half_a_rows.py   ->   work/half_a.jsonl: the yardstick's searches as text, for package.ts"""
import json

import torch

import train as T
from data import *

torch.set_num_threads(2)
world = T.World("cpu")
validation = T.Validation(world)
text = lambda t: "".join(VOCABULARY[i - 2] if i > 1 else "�" for i in t.tolist() if i)
with open(WORK / "half_a.jsonl", "w") as f:
    for name, (rows, weight, even) in {**validation.kinds, "fake": (validation.fake, torch.ones(4000), torch.ones(4000))}.items():
        for r in range(rows.start, min(rows.stop, rows.start + 800)):
            p = int(validation.place[r])
            i = r - rows.start
            print(json.dumps({"kind": name, "text": text(validation.tokens[r]), "lat": float(world.lat[p]), "lng": float(world.lng[p]), "weight": float(weight[i]), "even": float(even[i])}, ensure_ascii=False), file=f)
