"""python errors.py <name> [kind=latin] [rows=1500]   ->   where half A searches go wrong, on the CPU"""
import sys
from collections import Counter
from types import SimpleNamespace

import torch

import model as M
import train as T
from data import *
from flat import Flat

name = sys.argv[1]
options = dict(a.split("=") for a in sys.argv[2:])
kind, count = options.get("kind", "latin"), int(options.get("rows", 1500))
world = T.World("cpu")
validation = T.Validation(world)
saved = torch.load(WORK / f"{name}.pt", map_location="cpu")
c = SimpleNamespace(**{**T.CONFIG, **saved["config"]})
net = M.Matcher(c, world.countries)
net.load_state_dict(saved["net"])
Flat(net, T.kind).lend(c.coarse, torch.float32)
net.eval()
spelled = table("places")[0][world.order]
text = lambda t: "".join(VOCABULARY[i - 2] if i > 1 else "?" for i in t.tolist() if i)
rows, weight, _ = validation.kinds[kind]
pick = torch.arange(rows.start, rows.stop)[torch.multinomial(weight, count, generator=torch.Generator().manual_seed(3))]
with torch.no_grad():
    bank, prior, trigrams, regions = T.encode_places(net, world)
    lines, tally = [], Counter()
    for r in pick.split(250):
        tokens = T.trim(validation.tokens[r]).int()
        e, h, none = net.query(tokens)
        scores = e @ bank.T * net.places.scale.exp() + prior
        score, top = scores.topk(32)
        logits = T.read_names(net, world, trigrams, regions, h, tokens, top, score)
        for q in range(len(r)):
            truth = validation.place[r[q]]
            ok = world.near(truth[None], top[q][None])[0]
            best = int(logits[q].argmax())
            rank = int(ok.int().argmax()) if ok.any() else int((scores[q] > scores[q, truth]).sum())
            outcome = "right" if ok[best] else "missed" if not ok.any() else f"rank {'1' if rank == 0 else '2-12' if rank < 12 else '13-32'}"
            tally[outcome] += 1
            if outcome != "right":
                at = lambda p: f"{text(spelled[p])} ({int(world.population[p]):,})"
                gap = float(logits[q, best] - logits[q][ok].max()) if ok.any() else 0
                lines.append(f"{outcome:10} {rank + 1:6} {text(validation.tokens[r[q]]):28} want {at(truth):34} chose {at(top[q, best]):34} behind {gap:.1f} none {float(none[q] - logits[q, best]):.1f}")
print(dict(tally))
print("\n".join(lines))
