"""python posthoc.py <name>   ->   would a plain correction of the reader's scores by population help? Half A, on the CPU."""
import sys
from types import SimpleNamespace

import torch

import model as M
import train as T
from data import *
from flat import Flat

torch.set_num_threads(2)
world = T.World("cpu")
validation = T.Validation(world)
saved = torch.load(WORK / f"{sys.argv[1]}.pt", map_location="cpu")
c = SimpleNamespace(**{**T.CONFIG, **saved["config"]})
net = M.Matcher(c, world.countries)
net.load_state_dict(saved["net"])
Flat(net, T.kind).lend(c.coarse, torch.float32)
net.eval()
print("trust", float(net.reader.trust), "lift", float(net.reader.lift), "prior", [round(x, 1) for x in net.places.prior.tolist()])
kept = {}
with torch.no_grad():
    bank, prior, trigrams, regions = T.encode_places(net, world)
    for kind, (rows, weight, even) in validation.kinds.items():
        w = weight / weight.sum() + even / even.sum()
        pick = torch.arange(rows.start, rows.stop)[torch.multinomial(w, 500, generator=torch.Generator().manual_seed(3))]
        out = []
        for r in pick.split(250):
            tokens = T.trim(validation.tokens[r]).int()
            e, h, none = net.query(tokens)
            score, top = (e @ bank.T * net.places.scale.exp() + prior).topk(32)
            out.append((T.read_names(net, world, trigrams, regions, h, tokens, top, score), score, top, world.near(validation.place[r], top)))
        kept[kind] = [torch.cat(x) for x in zip(*out)]
        print(kind, end=" ", flush=True)
torch.save(kept, WORK / f"{sys.argv[1]}.posthoc.pt")
size = torch.log2(world.population + 1)
print()
for a in (0, 0.05, 0.1, 0.15, 0.2, 0.3):
    for b in (0, 0.1, 0.3):
        for k in (12, 32):
            hits = [ok[:, :k].gather(1, (l + a * size[top] + b * (s - s[:, :1]).clamp(min=-20))[:, :k].argmax(1, keepdim=True)).float().mean().item() * 100 for l, s, top, ok in kept.values()]
            print(f"population {a} search {b} of {k}:", f"mean {sum(hits) / len(hits):.2f}", *(f"{h:.1f}" for h in hits))
