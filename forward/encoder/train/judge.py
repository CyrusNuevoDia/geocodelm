"""python train/judge.py <out.json> [without=memory|rules]

Fits the small network that weighs the reader's score against spelling evidence, on what collect.ts recorded. Half the
searches fit it and the other half say whether that worked, with the benchmark's cut-off of 5% of invented names.
`without` hides what the memory says, or that and the spelling evidence, to see what each is worth.
"""
import json
import sys
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F

from data import WORK

meta = json.loads((WORK / "judge.json").read_text())
K, N = meta["candidates"], meta["features"]


def read(name, dtype):
    return torch.from_numpy(np.concatenate([np.fromfile(WORK / f"judge.{name}.{i}.bin", dtype) for i in range(meta["shards"])]))


x, near, group = read("features", np.float32).view(-1, K, N), read("near", np.uint8).view(-1, K), read("group", np.uint8).long()
hidden = {"without=memory": range(5, 9), "without=rules": range(5, N)}.get(sys.argv[2] if len(sys.argv) > 2 else "", [])
x[:, :, list(hidden)] = 0
names, fake = meta["groups"], meta["groups"].index("fake")
held = torch.arange(len(x)) % 2 == 1
HIDDEN = 24
torch.manual_seed(0)
spread = x[near > 0].std(0).clamp(min=1e-3)


def scores(p, x):
    return x @ p["skip"] + F.relu(x @ p["up"].T + p["bias"]) @ p["down"]


def report(p, rows, title):
    s = (scores(p, x[rows]) if p else x[rows][:, :, 0]).masked_fill(near[rows] == 0, -1e9)
    none = p["none"] if p else 0
    best, at = s.max(1)
    right = near[rows].gather(1, at[:, None])[:, 0] == 1
    g = group[rows]
    cutoff = (best - none)[g == fake].sort(descending=True).values
    cutoff = cutoff[int(len(cutoff) * 0.05)]
    line, mean = [], []
    for i, name in enumerate(names):
        if i == fake:
            continue
        of = g == i
        kept = (right & (best - none > cutoff))[of].float().mean().item() * 100
        found = (near[rows][of] == 1).any(1).float().mean().item() * 100
        mean.append(kept)
        line.append(f"{name:22} found {found:5.1f} first {right[of].float().mean().item() * 100:5.1f} kept {kept:5.1f}")
    print(title, f"mean {sum(mean) / len(mean):.2f}", *line, sep="\n   ")
    return sum(mean) / len(mean)


report(None, held, "reader alone")
p = {
    "skip": torch.zeros(N), "up": torch.randn(HIDDEN, N) / spread * 0.3, "bias": torch.randn(HIDDEN) * 0.3, "down": torch.zeros(HIDDEN), "none": torch.zeros(()),
}  # fmt: skip
p["skip"][0] = 1.0
for t in p.values():
    t.requires_grad_()
sizes = torch.bincount(group, minlength=len(names)).float()
weight = 1 / sizes[group]
weight[group == fake] *= 6  # an answer only counts if it beats all but 5% of the invented names
fit = (~held).nonzero()[:, 0]
usable = (near == 1).any(1) | (group == fake)
fit = fit[usable[fit]]
steps = 3000
optimiser = torch.optim.AdamW(p.values(), lr=0.01, weight_decay=1e-3)
schedule = torch.optim.lr_scheduler.CosineAnnealingLR(optimiser, steps)
for step in range(steps):
    rows = fit[torch.multinomial(weight[fit], 1024, replacement=True)]
    s = scores(p, x[rows]).masked_fill(near[rows] == 0, -1e9)
    every = torch.cat([p["none"].expand(len(rows), 1), s], 1)
    wanted = torch.cat([(group[rows] == fake)[:, None], near[rows] == 1], 1)
    loss = (every.logsumexp(1) - every.masked_fill(~wanted, -1e9).logsumexp(1)).mean()
    optimiser.zero_grad()
    loss.backward()
    optimiser.step()
    schedule.step()
with torch.no_grad():
    report(p, held, f"judged, loss {loss.item():.3f}")
tidy = lambda t: json.loads(json.dumps(t.detach().tolist()), parse_float=lambda v: round(float(v), 4))
Path(sys.argv[1]).write_text(json.dumps({k: tidy(v) for k, v in p.items()}, separators=(",", ":")))
