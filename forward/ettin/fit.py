"""../../contenders/neural/.venv/bin/python fit.py out=<name> [key=value...]   ->   work/<name>.pt
../../contenders/neural/.venv/bin/python fit.py score <name or path>[@coarse]...

The dual-encoder half of base/train/train.py with a choice of query encoder. The places, the training rows, the loss and the place
encoder are that folder's own. encoder is ettin (pretrained), random (the same network, untrained) or letters (the letter-level one).
"""
import math
import sys
import time
from types import SimpleNamespace

import numpy as np
import torch
import torch.nn.functional as F
from torch import nn

import net as N
from net import WORK, M
import data
import train as base  # base/train/train.py
from muon import Muon

CONFIG = dict(
    encoder="ettin", d=256, wide=512, heads=4, blocks="cacacaca", char=48, trigram=256, D=192, drop=0.05,
    steps=6000, minutes=22.0, batch=1024, window=61440, hard=4, uniform=0.5, coarse=0.0, coarse_from=0.0,
    lr=2e-3, muon=0.02, body_lr=5e-4, body_muon=0.005, decay=0.02, warm=300, start="", out="model", device="mps", checks=1,
)  # fmt: skip


def config(arguments):
    c = dict(CONFIG)
    for a in arguments:
        k, v = a.split("=", 1)
        c[k] = type(c[k])(v)
    return SimpleNamespace(**c)


class Matcher(nn.Module):
    def __init__(self, c, countries, pretrained=False):
        super().__init__()
        self.letters = M.Table(data.VOCAB, c.char, 1.0)
        self.places = M.Places(c, self.letters, countries)
        if c.encoder == "letters":
            self.query = M.Query(c, self.letters)
        else:
            cut = N.vocabulary()
            self.query = N.Query(c, len(cut["pieces"]) + N.FIRST)
            if pretrained:
                self.query.body.load_pretrained(cut["old"])


class Rows:
    """The searches of one split, spelled for one encoder."""

    def __init__(self, split, c, world):
        self.kind, place = (torch.from_numpy(data.read(f"{split}.{column}", np.int32)) for column in ("kind", "place"))
        self.place = torch.where(place < 0, -1, world.seat[place.long()])
        self.tokens = data.table(split)[0] if c.encoder == "letters" else torch.from_numpy(np.fromfile(WORK / f"{split}.pieces.bin", np.int16).reshape(len(place), -1))

    def read(self, i, device):
        """The tokens of rows i, cut to a few shapes, since Metal compiles each one."""
        t = self.tokens[i]
        return t[:, : -(-int((t > 0).sum(1).max()) // 4) * 4].int().to(device)


class Sampler:
    """Draws rows as base.Sampler does. Each batch holds searches of similar length."""

    STEP = 4

    def __init__(self, world, c):
        self.rows = rows = Rows("train", c, world)
        weight = torch.zeros(len(rows.place), dtype=torch.double)
        for k, share in base.SHARES.items():
            i = (rows.kind == k).nonzero().squeeze(1)
            if k in (data.MESSY, data.LONG):  # already drawn by population
                weight[i] = share / len(i)
                continue
            pools = len(i) / (180_000 if k in (data.NAME, data.TYPO, data.HINTED) else 18_000)
            w = data.inclusion(world.population[rows.place[i]], 500 * pools)
            weight[i] = (share * ((1 - c.uniform) * w / w.sum() + c.uniform / len(i))).double()
        size = ((rows.tokens > 0).sum(1) - 1).clamp(min=0) // self.STEP
        self.sizes = []
        for s in range(int(size.max()) + 1):
            i = ((size == s) & (weight > 0)).nonzero().squeeze(1)
            if len(i):
                self.sizes.append((float(weight[i].sum()), i, weight[i].cumsum(0) / weight[i].sum()))
        self.odds = torch.tensor([mass for mass, *_ in self.sizes])

    def draw(self, n):
        _, rows, cumulative = self.sizes[int(torch.multinomial(self.odds, 1))]
        return rows[torch.searchsorted(cumulative, torch.rand(n, dtype=torch.double)).clamp(max=len(rows) - 1)]


class Validation:
    """The rows and weights contenders/neural validates on, then the newer kinds, every row counting once."""

    CUTS = (1, 8, 16, 32)

    def __init__(self, world, c):
        self.rows = Rows("validation", c, world)
        g = torch.Generator().manual_seed(1)
        self.kinds = {}
        for name, k in (("latin", data.LATIN), ("other", data.OTHER), ("typo", data.TYPO), ("messy", data.MESSY), ("hinted", data.HINTED), ("long", data.LONG)):
            i = (self.rows.kind == k).nonzero().squeeze(1)
            weight = even = torch.ones(len(i))
            if k in (data.LATIN, data.OTHER, data.TYPO):
                weight = data.inclusion(world.population[self.rows.place[i]])
            if k == data.TYPO:
                share = 0.5 * weight / weight.sum() + 0.5 / len(i)
                pick = torch.multinomial(share, 6000, generator=g)
                i, weight, even = i[pick], (weight / share)[pick], (even / share)[pick]
            self.kinds[name] = i, weight, even

    @torch.no_grad()
    def run(self, net, world):
        """Per kind, the percentage found within 25 km in the first 1, 8, 16 and 32: weighted as the benchmark draws, then with every row equal."""
        net.eval()
        bank, prior, *_ = base.encode_places(net, world)
        found = {}
        for name, (rows, *weights) in self.kinds.items():
            top = []
            for r in rows.split(256):
                top.append((net.query(self.rows.read(r, world.device))[0] @ bank.T * net.places.scale.exp() + prior).topk(max(self.CUTS)).indices.cpu())
            near = world.near(self.rows.place[rows], torch.cat(top)).cumsum(1) > 0
            found[name] = [[round(100 * float((near[:, k - 1] * w).sum() / w.sum()), 1) for k in self.CUTS] for w in weights]
        net.train()
        return found


def show(found):
    return "\n".join(f"    {name:6} @1/8/16/32 weighted {'/'.join(map(str, w))}  even {'/'.join(map(str, e))}" for name, (w, e) in found.items())


def load(name, world):
    """A checkpoint of ours, or a path to one of forward/encoder's. "name@0.5" rounds its weights to other steps than it learned with."""
    name, _, coarse = name.partition("@")
    saved = torch.load(name if "/" in name else WORK / f"{name}.pt", map_location=world.device, weights_only=True)
    c = SimpleNamespace(**{**CONFIG, "encoder": "letters", **saved["config"]})
    net = Matcher(c, world.countries).to(world.device)
    net.load_state_dict({k: v for k, v in saved["net"].items() if not k.startswith("reader.")})
    c.coarse = float(coarse or c.coarse)
    M.Base.coarse = c.coarse
    return net, c


def optimisers(net, c):
    """Muon for matrices and Adam for the rest, as base/train/train.py has it, with their own rates for whatever a pretrained start fills in."""
    body = set(net.query.body.parameters()) if c.encoder != "letters" else set()
    tables = {net.letters.weight, net.places.country.weight, net.query.body.pieces.weight if body else net.query.position}
    adam, muon = [], []
    for p in net.parameters():
        old, matrix = p in body, p.dim() == 2 and min(p.shape) > 8 and p not in tables
        if matrix and (c.body_muon if old else c.muon):
            muon.append({"params": [p], "lr": c.body_muon if old else c.muon})
        else:
            # The softmax scale has to grow a hundredfold, which one step size for everything would hold up.
            rate = 5 * c.lr if p is net.places.scale else c.body_lr if old else c.lr
            adam.append({"params": [p], "lr": rate, "weight_decay": c.decay if p.dim() > 1 else 0})
    merged = {}
    for g in muon:
        merged.setdefault(g["lr"], []).extend(g["params"])
    made = [torch.optim.AdamW(adam, betas=(0.9, 0.98)), Muon([{"params": ps, "lr": lr} for lr, ps in merged.items()], weight_decay=c.decay)]
    for o in made:
        for g in o.param_groups:
            g["rate"] = g["lr"]
    return made


def train(c):
    base.DEVICE = c.device
    fast = torch.float16 if c.device == "mps" else torch.float32
    torch.manual_seed(0)
    world = base.World(c.device)
    net = Matcher(c, world.countries, pretrained=c.encoder == "ettin").to(c.device)
    if c.start:
        net.load_state_dict(torch.load(WORK / f"{c.start}.pt", map_location=c.device, weights_only=True)["net"])
    count = lambda m: sum(p.numel() for p in m.parameters())
    print(vars(c), f"\nparameters: query {count(net.query)}, places {count(net.places)}", flush=True)
    sampler, validation = Sampler(world, c), Validation(world, c)
    made = optimisers(net, c)

    parts, head = 512, world.HEAD
    tail = world.count - head
    onehot = F.one_hot(world.bucket, M.POPULATIONS).to(fast)
    where = torch.full((world.count,), -1, device=c.device)
    log, step, progress, checked = [], 0, 0.0, 0
    began = time.time()
    while progress < 1:
        # Running out of minutes anneals early instead of stopping a half-trained model.
        progress = max((step + 1) / c.steps, (time.time() - began) / 60 / c.minutes)
        pace = min(1, (step + 1) / c.warm) * (0.01 + 0.99 * 0.5 * (1 + math.cos(math.pi * min(progress, 1))))
        for o in made:
            for g in o.param_groups:
                g["lr"] = g["rate"] * pace
        M.Base.coarse = c.coarse if progress >= c.coarse_from else 0.0
        if step % 200 == 0:
            bank, prior, *_ = base.encode_places(net, world)
            bank = bank.to(fast)
        rows = sampler.draw(c.batch)
        truth = sampler.rows.place[rows].to(c.device)
        with torch.autocast(c.device, dtype=fast, enabled=c.device == "mps"):
            e = net.query(sampler.rows.read(rows, c.device))[0]
        scale = net.places.scale.exp()

        with torch.no_grad():
            # A random run of the tail stands in for all of it.
            begin = head + int(torch.randint(tail - c.window + 1, (1,)))
            view = lambda x: torch.cat([x[:head], x[begin : begin + c.window]])
            seen, seen_prior = view(bank), view(prior)
            seen_prior[head:] += math.log(tail / c.window)
            scores = e.to(fast) @ seen.T * scale.to(fast) + seen_prior.to(fast)
            width = scores.shape[1] // parts
            peak, at = scores[:, : parts * width].view(c.batch, parts, width).max(-1)
            hard = (at + torch.arange(parts, device=c.device) * width).gather(1, peak.topk(c.hard).indices)
            live = torch.cat([truth, torch.where(hard < head, hard, hard - head + begin).flatten()])
            seat = torch.arange(len(live), device=c.device)
            where[live] = seat
            keep = where[live] == seat
            scores = scores.masked_fill(view(where) >= 0, -1e4)
            rest = scores.logsumexp(1).float()
            share = scores.softmax(1)
            pull, pull_prior = (share @ seen).float(), (share @ view(onehot)).float()

        # Places outside `live` act on the query only, through the gradient of their log-sum.
        trigrams = net.places.trigrams(world.spelled)
        vectors, live_prior = base.encode(net, world, live, trigrams, net.places.regions(trigrams, world.region_trigram))
        near = (e @ vectors.T * scale + live_prior).masked_fill(~keep, -1e4)
        slope = (e * pull).sum(1) * scale + pull_prior @ net.places.prior
        loss = F.cross_entropy(torch.cat([near, (rest + slope - slope.detach())[:, None]], 1), where[truth])
        with torch.no_grad():
            bank[live], prior[live] = vectors.detach().to(fast), live_prior.detach()
            where[live] = -1

        for o in made:
            o.zero_grad()
        loss.backward()
        nn.utils.clip_grad_norm_(net.parameters(), 1.0)
        for o in made:
            o.step()
        step += 1
        if step % 25 == 0:
            log.append(loss.item())
        if step % 250 == 0:
            print(step, f"loss {sum(log[-10:]) / 10:.3f} scale {scale.item():.0f} progress {progress:.2f} {time.time() - began:.0f}s", flush=True)
        if progress >= (checked + 1) / c.checks or progress >= 1:
            checked += 1
            torch.save({"net": net.state_dict(), "config": vars(c), "step": step}, WORK / f"{c.out}.pt")
            print(f"{step} steps, {time.time() - began:.0f}s\n{show(validation.run(net, world))}", flush=True)


def score(names, device="cpu"):
    base.DEVICE = device
    world = base.World(device)
    for name in names:
        net, c = load(name, world)
        print(name, f"\n{show(Validation(world, c).run(net, world))}", flush=True)


if __name__ == "__main__":
    score(sys.argv[2:]) if sys.argv[1] == "score" else train(config(sys.argv[1:]))
