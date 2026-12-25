"""python train/parity.py <name>   ->   work/parity.json: what PyTorch says about a few queries, to hold the WASM engine to."""
import json
import sys
from types import SimpleNamespace

import torch

import model as M
from data import WORK, table
import train as T

saved = torch.load(WORK / f"{sys.argv[1]}.pt", map_location="cpu")
world = T.World("cpu")
net = M.Matcher(SimpleNamespace(**saved["config"]), world.countries)
net.load_state_dict(saved["net"])
net.eval()
M.Base.coarse = saved["config"]["coarse"] or 0.1
(tokens,) = table("validation")
texts = (WORK / "validation.txt").read_text().split("\n")
rows = list(range(0, len(texts), len(texts) // 60))
with torch.no_grad():
    bank, prior, trigrams, regions = T.encode_places(net, world)
    out = []
    for r in rows:
        t = T.trim(tokens[r][None]).int()
        e, h, none = net.query(t)
        score, top = (e @ bank.T * net.places.scale.exp() + prior).topk(32)
        logits = T.read_names(net, world, trigrams, regions, h, t, top, score)
        out.append(dict(text=texts[r], places=world.order[top[0]].tolist(), near=(score[0] - net.places.scale.exp()).tolist(), read=logits[0].tolist(), none=none.item()))
(WORK / "parity.json").write_text(json.dumps(out))
