"""python forward/places/train.py <benchmark|release> <names> <tag> [minutes=4] [d=48] [buckets=65536] [grams=4] [settle=0.6] [lr=0.003] [batch=4096] [seed=0]

Learns which of GeoNames' admin1 regions a settlement is in from the letters of its name, for build.ts and reader.ts.

It is trained on the very names that will be stored, because its only job is to make those cheaper. There is nothing
to generalise to, and nothing to hold out: what it costs is its own size. So the loss is the total size of the file,
bits per name plus the model's bits shared over the names. Each row of weights learns how many bits it deserves,
and rows that don't pay for themselves shrink to nothing.
"""
import json, math, sys, time
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

which, count, tag = sys.argv[1], int(sys.argv[2]), sys.argv[3]
opt = {"minutes": 4, "d": 48, "buckets": 65536, "grams": 4, "settle": 0.6, "lr": 0.003, "batch": 4096, "seed": 0} | {k: float(v) for k, v in (a.split("=") for a in sys.argv[4:])}
D, B, GRAMS, BATCH = (int(opt[k]) for k in ("d", "buckets", "grams", "batch"))
DATA = Path(__file__).resolve().parents[2] / "data/villages"
LONGEST, ROW_COST = 32, 5.0
torch.manual_seed(int(opt["seed"]))
dev = "cuda" if torch.cuda.is_available() else "cpu"

rows = [line.rstrip("\n").split("\t") for line, _ in zip(open(DATA / f"{which}.tsv", encoding="utf8"), range(count))]
regions = sorted({r[3] for r in rows})
countries = sorted({c.split(".")[0] for c in regions})
country_of = torch.tensor([countries.index(c.split(".")[0]) for c in regions], device=dev)
numbered = {c: i for i, c in enumerate(regions)}
y = torch.tensor([numbered[r[3]] for r in rows], device=dev)
share = torch.bincount(y).float() / len(y)


def letters(name):
    """0 pads, 1 opens, 2 closes, 3 is a space, 4-29 are a-z, 30-39 are digits, and any other letter is its own number in Unicode."""
    out = [1]
    for c in name[: LONGEST - 2]:
        out.append(ord(c) - 93 if "a" <= c <= "z" else 3 if c == " " else ord(c) - 18 if "0" <= c <= "9" else ord(c))
    out.append(2)
    return out + [0] * (LONGEST - len(out))


x = torch.tensor(np.array([letters(r[0]) for r in rows], dtype=np.int32), device=dev)


class Q(nn.Module):
    """Weights with a learned width per row: `bits` wide in steps of 2^step."""

    def __init__(self, n, d, scale):
        super().__init__()
        self.w = nn.Parameter(torch.randn(n, d) * scale)
        self.step = nn.Parameter(torch.full((n, 1), math.log2(scale) - 1.0))
        self.bits = nn.Parameter(torch.full((n, 1), 4.0))

    def whole(self):
        top = 2 ** (self.bits.clamp(0, 8) - 1)
        v = torch.minimum(torch.maximum(self.w / 2.0**self.step, -top), top - 1)
        return (v.round() - v).detach() + v

    def forward(self):
        return self.whole() * 2.0**self.step

    def size(self):
        b = self.bits.clamp(0, 8)
        return (b * self.w.shape[1]).sum() + ROW_COST * (b > 0).sum()

    @torch.no_grad()
    def settle(self):
        """Rounds widths and scales to what the file can hold."""
        self.bits.copy_(self.bits.clamp(0, 8).round())
        self.step.copy_((self.step * 4).round() / 4)


def grams(x):
    """Hashed runs of 1 to GRAMS letters, as in reader.ts. B where the run is past the end."""
    out = []
    for n in range(1, GRAMS + 1):
        h = torch.zeros_like(x[:, : LONGEST - n + 1])
        for k in range(n):
            h = (h * 41 + x[:, k : LONGEST - n + 1 + k]) % 2**31
        out.append(torch.where(x[:, n - 1 :] > 0, ((h * 8 + n) * 40503) % 1000003 % B, B))
    return torch.cat(out, 1)


class Model(nn.Module):
    def __init__(self):
        super().__init__()
        self.bag, self.mix, self.back = Q(B, D, 0.05), Q(2 * D, D, 0.1), Q(D, 2 * D, 0.05)
        self.region, self.country = Q(len(regions), D, 0.05), Q(len(countries), D, 0.05)
        self.bias = nn.Parameter(torch.log(share))
        self.tables = [self.bag, self.mix, self.back, self.region, self.country]  # the order in the file

    def forward(self, x):
        h = F.embedding(grams(x.long()), torch.cat([self.bag(), torch.zeros(1, D, device=x.device)])).sum(1)
        h = h + F.relu(h @ self.mix().T) @ self.back().T
        return h @ (self.region() + self.country()[country_of]).T + self.bias

    def size(self):
        return sum(t.size() for t in self.tables) + 8 * len(regions)


model = Model().to(dev)
widths = [p for n, p in model.named_parameters() if n.endswith(("bits", "step"))]
others = [p for n, p in model.named_parameters() if not n.endswith(("bits", "step"))]
adam = torch.optim.Adam([{"params": others}, {"params": widths}], betas=(0.9, 0.99))
print(f"{tag}: {len(rows):,} names, {len(regions)} regions, {len(countries)} countries, regions alone {-(share * torch.log2(share)).sum():.3f} bits a name", flush=True)
started, step, shown, settled = time.time(), 0, 0.0, False
at, order = len(y), None
while (t := (time.time() - started) / (opt["minutes"] * 60)) < 1:
    if t > opt["settle"] and not settled:
        settled = True
        for table in model.tables:
            table.settle()
    rate = opt["lr"] * min(1, step / 200) * (0.5 * (1 + math.cos(math.pi * t)) * 0.98 + 0.02)
    adam.param_groups[0]["lr"], adam.param_groups[1]["lr"] = rate, 0 if settled else rate * 2
    if at + BATCH > len(y):
        order, at = torch.randperm(len(y), device=dev), 0
    pick = order[at : at + BATCH]
    at += BATCH
    with torch.autocast(dev, dtype=torch.bfloat16):
        logits = model(x[pick])
    bits = F.cross_entropy(logits.float(), y[pick]) / math.log(2)
    adam.zero_grad(set_to_none=True)
    (bits + model.size() / count).backward()
    adam.step()
    total = 0.98 * total + 0.02 * bits.detach() if step else bits.detach()
    step += 1
    if time.time() - shown > 20:
        shown = time.time()
        print(f"{t * 100:3.0f}%  step {step}  {total.item():.3f} bits a name, model {model.size().item() / 8000:.1f} KB, together {total.item() + model.size().item() / count:.3f}", flush=True)

with torch.no_grad():
    lost = sum(F.cross_entropy(model(x[i : i + 16384]), y[i : i + 16384], reduction="sum").item() for i in range(0, len(y), 16384)) / len(y) / math.log(2)
    size = model.size().item()
    print(f"RESULT {tag} {json.dumps(opt)}\n  {lost:.3f} bits a name + model {size / 8000:.1f} KB = {lost + size / count:.3f}, {step} steps, rows kept {[int((t.bits > 0).sum()) for t in model.tables]}")

    # What reader.ts's openModel reads.
    parts = []
    for table in model.tables:
        bits, step = (v[:, 0].cpu().numpy() for v in (table.bits, table.step))
        kept = [i for b in range(1, 9) for i in np.flatnonzero(bits == b)]
        quarters = (step * 4).round()[kept]
        assert abs(quarters).max(initial=0) < 128
        parts += [bits.astype(np.uint8), quarters.astype(np.int8), table.whole().cpu().numpy()[kept].astype(np.int8)]
    bias = model.bias.cpu().numpy() / math.log(2)
    parts.append(np.clip(((bias.max() - bias) * 8).round(), 0, 255).astype(np.uint8))
out = DATA / "models"
out.mkdir(exist_ok=True)
(out / f"{tag}.bin").write_bytes(b"".join(p.tobytes() for p in parts))
(out / f"{tag}.json").write_text(json.dumps({"which": which, "count": len(rows), "regions": regions, "shape": {"d": D, "buckets": B, "grams": GRAMS, "scripts": True}}))
