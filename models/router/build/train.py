"""Trains the router's reader: hashed letters and words of a search in, a country (or 0, no place) out.

    python models/router/build/train.py out=r1 [bits=16] [dim=24] [hidden=96] [steps=12000] [batch=16384] [lr=0.004] [seed=1]

Reads datasets/packs/router/<data>, writes datasets/packs/router/models/<out>.npz. The embedding is trained to survive 4 bits a number.
"""
import json, os, sys, time
import numpy as np
import torch
import torch.nn.functional as F

o = dict(out="r1", bits=16, dim=24, hidden=96, steps=12000, batch=16384, lr=0.004, seed=1, drop=0.1, levels=7, smooth=0.0, span=2.6, data="train", start="") | dict(a.split("=") for a in sys.argv[1:])
for k in o:
    if k not in ("out", "data", "start"): o[k] = type(dict(bits=1, dim=1, hidden=1, steps=1, batch=1, lr=1.0, seed=1, drop=0.1, levels=1, smooth=0.0, span=1.0)[k])(o[k])
torch.manual_seed(o["seed"])
D = "datasets/packs/router"
dev = "cuda"
COUNTRIES = 253  # 0 is "no place", then countryInfo.txt by code
t = time.time()
shards = []  # data=a:48,b takes shard 48 and later of a, then all of b
for part in o["data"].split(","):
    folder, _, least = part.partition(":")
    shards += [f"{folder}/{i}" for i in sorted(int(f[:-4]) for f in os.listdir(f"{D}/{folder}") if f.endswith(".bin")) if i >= int(least or 0)]
feats = torch.cat([torch.from_numpy(np.fromfile(f"{D}/{s}.bin", np.uint32).astype(np.int64) >> (32 - o["bits"])).to(torch.int32) for s in shards]).to(dev)
lens = torch.cat([torch.from_numpy(np.fromfile(f"{D}/{s}.len", np.uint8)) for s in shards]).to(dev).long()
labels = torch.cat([torch.from_numpy(np.fromfile(f"{D}/{s}.lab", np.uint16).astype(np.int64)) for s in shards]).to(dev)
starts = torch.cat([torch.zeros(1, dtype=torch.long, device=dev), lens.cumsum(0)[:-1]])
n = len(lens)
print(f"{n} searches, {len(feats) / n:.1f} features each, {time.time() - t:.0f} s to load", flush=True)
held = 200_000  # the end of the last shard, for watching only

def half(w):  # 4 bits: whole steps of a scale per dimension, kept straight-through
    scale = w.detach().abs().amax(0).clamp_min(1e-6) * 0 + (w.detach().pow(2).mean(0).sqrt() * o["span"] / o["levels"]).clamp_min(1e-6)
    q = (w / scale).round().clamp(-o["levels"], o["levels"]) * scale
    return w + (q - w).detach()

class Reader(torch.nn.Module):
    def __init__(self):
        super().__init__()
        self.table = torch.nn.Parameter(torch.randn(2 ** o["bits"], o["dim"]) * 0.1)
        self.a = torch.nn.Linear(o["dim"], o["hidden"])
        self.b = torch.nn.Linear(o["hidden"], COUNTRIES)
        self.u = torch.nn.Parameter(torch.zeros(o["dim"]))  # lets a feature say how much it counts
    def forward(self, ids, offs, counts, drop):
        table = half(self.table)
        weight = (table @ self.u).clamp(-4, 4).exp()[ids]
        if drop: weight = weight * (torch.rand(len(ids), device=dev) > drop)
        x = F.embedding_bag(ids, table, offs, mode="sum", per_sample_weights=weight)
        total = torch.zeros(len(counts), device=dev).index_add_(0, torch.arange(len(counts), device=dev).repeat_interleave(counts), weight ** 2)
        x = x / total.clamp_min(0.01).sqrt()[:, None]
        return self.b(F.relu(self.a(x)))

def take(rows):
    c = lens[rows]
    offs = torch.cat([torch.zeros(1, dtype=torch.long, device=dev), c.cumsum(0)[:-1]])
    total = int(c.sum())
    at = torch.arange(total, device=dev) - offs.repeat_interleave(c) + starts[rows].repeat_interleave(c)
    return feats[at], offs.to(torch.int32), c, labels[rows]

net = Reader().to(dev)
if o["start"]:  # goes on from a trained model. One with half as many rows gives each row to both of its halves, which changes no answer.
    m = np.load(f"{D}/models/{o['start']}.npz")
    table = (torch.from_numpy(m["q"]).float() * torch.from_numpy(m["scale"])).repeat_interleave(2 ** o["bits"] // len(m["q"]), 0)
    with torch.no_grad():
        for p, v in ((net.table, table), (net.u, m["u"]), (net.a.weight, m["aw"]), (net.a.bias, m["ab"]), (net.b.weight, m["bw"]), (net.b.bias, m["bb"])): p.copy_(torch.as_tensor(v))
opt = torch.optim.AdamW([{"params": [net.table], "weight_decay": 0.0}, {"params": [*net.a.parameters(), *net.b.parameters(), net.u], "weight_decay": 0.01}], lr=o["lr"], betas=(0.9, 0.99))
plan = torch.optim.lr_scheduler.OneCycleLR(opt, o["lr"], total_steps=o["steps"], pct_start=0.05)
average = [p.detach().clone() for p in net.parameters()]
def check():
    net.eval()
    loss = right = three = 0
    with torch.no_grad():
        for i in range(n - held, n, 20000):
            ids, offs, c, y = take(torch.arange(i, min(n, i + 20000), device=dev))
            z = net(ids, offs, c, 0)
            loss += F.cross_entropy(z, y, reduction="sum").item()
            top = z.topk(3).indices
            right += (top[:, 0] == y).sum().item()
            three += (top == y[:, None]).any(1).sum().item()
    net.train()
    return f"loss {loss / held:.4f} first {100 * right / held:.2f} first three {100 * three / held:.2f}"
for step in range(o["steps"]):
    ids, offs, c, y = take(torch.randint(0, n - held, (o["batch"],), device=dev))
    with torch.autocast(dev, dtype=torch.bfloat16, enabled=False):
        loss = F.cross_entropy(net(ids, offs, c, o["drop"] if step % 2 else 0), y, label_smoothing=o["smooth"])
    opt.zero_grad(set_to_none=True)
    loss.backward()
    opt.step()
    plan.step()
    if step > o["steps"] * 0.5:
        for a, p in zip(average, net.parameters()): a.lerp_(p.detach(), 0.002)
    elif step % 50 == 0:
        for a, p in zip(average, net.parameters()): a.copy_(p.detach())
    if step % 1000 == 0 or step == o["steps"] - 1: print(f"{o['out']} step {step} {loss.item():.4f} | {check()} | {time.time() - t:.0f} s", flush=True)
last = [p.detach().clone() for p in net.parameters()]
for p, a in zip(net.parameters(), average): p.data.copy_(a)
print(o["out"], "averaged", check(), flush=True)
with torch.no_grad():
    w = net.table
    scale = (w.pow(2).mean(0).sqrt() * o["span"] / o["levels"]).clamp_min(1e-6)
    q = (w / scale).round().clamp(-o["levels"], o["levels"]).to(torch.int8)
os.makedirs(f"{D}/models", exist_ok=True)
np.savez(f"{D}/models/{o['out']}.npz", q=q.cpu().numpy(), u=net.u.detach().cpu().numpy(), scale=scale.cpu().numpy(), aw=net.a.weight.detach().cpu().numpy(), ab=net.a.bias.detach().cpu().numpy(), bw=net.b.weight.detach().cpu().numpy(), bb=net.b.bias.detach().cpu().numpy())
json.dump(o, open(f"{D}/models/{o['out']}.json", "w"))
import brotli
raw = ((q.cpu().numpy().astype(np.int16) + 8).astype(np.uint8)).reshape(-1)
print(o["out"], "embedding", len(brotli.compress((raw[::2] | raw[1::2] << 4).tobytes(), quality=9, lgwin=24)), "bytes after brotli", flush=True)
