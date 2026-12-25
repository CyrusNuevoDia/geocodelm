"""python gather.py [from=made] [least=2]   ->   work/made.*.bin and made.tsv: the names invent.py wrote, as training rows

Left out: names the training rows or another place already own, and names written fewer than `least` times. Prints how many
searches kept aside (half A) the names cover, next to the romanised ones. made.tsv lists place, times written, best chance
and text, for whoever wants to store some of them instead."""
import sys

import numpy as np
import torch

from data import *
from halves import in_half_a
from variants import fold

o = dict(source="made", out="made", least=2, share=1.0)
for a in sys.argv[1:]:
    k, v = a.split("=", 1)
    o[k] = type(o[k])(v)
parts = [np.load(p) for p in sorted(WORK.glob(f"{o['source']}.[0-9]*.npz"))]
place, tokens, times, chance = (np.concatenate([p[k] for p in parts]) for k in ("place", "tokens", "times", "chance"))
population = np.fromfile(WORK / "places.population.bin", np.float32)
print(len(parts), "folds,", len(place), "names,", times.sum(), "written")
text = np.array(["".join(VOCABULARY[i - 2] for i in row if i > 1).strip() for row in tokens.tolist()], object)
folded = np.array([fold(t) for t in text], object)

old_place, old_kind = (np.fromfile(WORK / f"train.{c}.bin", np.int32) for c in ("place", "kind"))
old = (WORK / "train.txt").read_text().split("\n")
owned = {}
for i in np.flatnonzero((old_kind == NAME) | (old_kind == LATIN) | (old_kind == OTHER)):
    owned[fold(old[i])] = old_place[i]
for i, n in enumerate((WORK / "places.txt").read_text().split("\n")):
    owned.setdefault(fold(n), i)
owner = np.array([owned.get(f, -1) for f in folded])
fresh = (owner < 0) & np.array([len(f) >= 2 for f in folded])
print(f"{(owner == place).mean():.1%} are names the place is known by, {((owner >= 0) & (owner != place)).mean():.1%} belong to another place, {fresh.sum()} are new")

# One text goes to one place: the likeliest, with a head start for large ones, as searches favour them.
strength = np.log(times) + 0.3 * np.log(population[place] + 10)
order = np.lexsort((-strength, text.astype(str)))
first = np.ones(len(order), bool)
first[1:] = text[order][1:] != text[order][:-1]
winner = np.zeros(len(order), bool)
winner[order[first]] = True

kept_tokens, kept_place, kept_kind = table("validation", ("place", np.int32), ("kind", np.int32))
rows = ((kept_kind == LATIN) | (kept_kind == OTHER)).nonzero().squeeze(1)
rows = rows[in_half_a(kept_tokens[rows])]
kinds, want = kept_kind[rows].numpy(), kept_place[rows].numpy()
wide = tokens.shape[1]
key = lambda p, t: np.concatenate([np.ascontiguousarray(p, np.int32).view(np.int16).reshape(-1, 2), t.astype(np.int16)], 1)
wanted = [r.tobytes() for r in key(want, kept_tokens[rows][:, :wide].numpy())]
weight = inclusion(torch.from_numpy(population[want]), 500 * max(1, len(rows) / 180_000)).numpy()
roman = {r.tobytes() for r in key(np.fromfile(WORK / "roman.place.bin", np.int32), np.fromfile(WORK / "roman.tokens.bin", np.uint16).reshape(-1, MAX)[:, :wide])}
by_roman = np.array([w in roman for w in wanted])
print("romanised:", *(f"{100 * by_roman[kinds == k].mean():.1f}% / {100 * weight[(kinds == k) & by_roman].sum() / weight[kinds == k].sum():.1f}%" for k in (LATIN, OTHER)), f"({len(roman)} names)")
for least in (1, 2, 3, 4, 6, 10, 20):
    use = fresh & winner & (times >= least)
    have = {r.tobytes() for r in key(place[use], tokens[use])}
    hit = np.array([w in have for w in wanted])
    print(f"written {least}+ times: {use.sum()} names;", *(f"{n} {100 * hit[kinds == k].mean():.1f}% / {100 * weight[(kinds == k) & hit].sum() / weight[kinds == k].sum():.1f}%, with romanised {100 * (hit | by_roman)[kinds == k].mean():.1f}%;" for n, k in (("Latin", LATIN), ("other", OTHER))), flush=True)
use = fresh & winner & (times >= o["least"])
full = np.zeros((use.sum(), MAX), np.uint16)
full[:, :wide] = tokens[use]
full.tofile(WORK / f"{o['out']}.tokens.bin")
place[use].astype(np.int32).tofile(WORK / f"{o['out']}.place.bin")
times[use].astype(np.int32).tofile(WORK / f"{o['out']}.times.bin")
np.full(use.sum(), MADE, np.int32).tofile(WORK / f"{o['out']}.kind.bin")
with open(WORK / f"{o['out']}.tsv", "w") as f:
    for i in np.flatnonzero(use):
        print(place[i], times[i], f"{chance[i]:.1f}", text[i], sep="\t", file=f)
print("wrote", use.sum(), "rows")
