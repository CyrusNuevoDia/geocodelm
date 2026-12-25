"""python train/train.py out=<name> [key=value...]   ->   work/<name>.pt

Queries learn by softmax over every place, then a reranker learns to pick from the shortlist or say "none of these".
"""
import math
import sys
import time
from types import SimpleNamespace

import torch
import torch.nn.functional as F
from torch import nn

import model as M
from data import *

CONFIG = dict(
    d=128, wide=256, heads=4, blocks="caca", char=24, trigram=128, D=128, drop=0.1,
    pair=64, pair_heads=4, pair_blocks=2, shortlist=16,
    steps=20000, batch=1024, pairs=256, fakes=64, window=61440, rerank_from=0.3, coarse=0.0, coarse_from=0.6,
    lr=2e-3, decay=0.05, uniform=0.3, final=0, start="", out="model",
)  # fmt: skip
SHARES = {NAME: 0.03, LATIN: 0.36, OTHER: 0.34, TYPO: 0.25, CODE: 0.02}
DEVICE = "mps"


def config(arguments):
    c = dict(CONFIG)
    for a in arguments:
        k, v = a.split("=", 1)
        c[k] = type(c[k])(v)
    return SimpleNamespace(**c)


class World:
    """Every place as tensors, with names spelled as ids of distinct trigrams. The most populous come first, shuffled; then the rest, shuffled, so any run of them is a random sample."""

    HEAD = 40_960

    def __init__(self):
        tokens, country, population, self.lat, self.lng = table("places", ("country", np.int32), ("population", np.float32), ("lat", np.float32), ("lng", np.float32))
        g = torch.Generator().manual_seed(0)
        ranked = torch.argsort(population, descending=True, stable=True)
        order = torch.cat([part[torch.randperm(len(part), generator=g)] for part in (ranked[: self.HEAD], ranked[self.HEAD :])])
        self.seat = torch.argsort(order)
        tokens, country, population, self.lat, self.lng = (x[order] for x in (tokens[:, : M.NAME_MAX].long(), country, population, self.lat, self.lng))
        self.count, self.countries, self.population = len(tokens), int(country.max()) + 1, population
        ids, self.spelled = spell(tokens)
        self.trigram, self.edge = ids.to(DEVICE), edges(tokens).to(DEVICE)
        self.spelled = self.spelled.to(DEVICE)
        self.country, self.bucket = country.long().to(DEVICE), buckets(population).to(DEVICE)

    def near(self, truth, found):
        t = truth[:, None]
        return distance_km(self.lat[t], self.lng[t], self.lat[found], self.lng[found]) <= 25


def buckets(population):
    return torch.log2(population + 1).round().long().clamp(0, M.POPULATIONS - 1)


def spell(tokens):
    """Ids of distinct letter trigrams, 0 for padding, and the letters of each."""
    p = F.pad(tokens, (1, 1))
    code = (p[:, :-2] * VOCAB + p[:, 1:-1]) * VOCAB + p[:, 2:]
    code[tokens == 0] = 0
    distinct, ids = torch.unique(code, return_inverse=True)
    return ids, torch.stack([distinct // VOCAB // VOCAB, distinct // VOCAB % VOCAB, distinct % VOCAB], 1)


def edges(tokens):
    length = (tokens > 0).sum(1, keepdim=True)
    at = torch.arange(tokens.shape[1])[None]
    return at.clamp(max=M.EDGE - 1) * M.EDGE + (length - 1 - at).clamp(0, M.EDGE - 1)


@torch.no_grad()
def encode_places(net, world):
    t = net.places.trigrams(world.spelled)
    parts = [net.places(t, world.trigram[i], world.edge[i], world.country[i], world.bucket[i]) for i in torch.arange(world.count, device=DEVICE).split(32768)]
    return torch.cat([v for v, _ in parts]), torch.cat([p for _, p in parts]), t


def rerank(net, world, trigrams, h, tokens, candidates, scores):
    return net.reranker(h, tokens == 0, trigrams, world.trigram[candidates][:, :, : M.PAIR_MAX], net.places.country(world.country[candidates]), world.bucket[candidates], scores)


def trim(tokens):
    """Whole multiples of 8, so Metal compiles few shapes."""
    return tokens[:, : min(MAX, -(-int((tokens > 0).sum(1).max()) // 8) * 8)]


class Sampler:
    def __init__(self, world, c, splits):
        parts = [table(s, ("place", np.int32), ("kind", np.int32)) for s in splits]
        self.tokens, place, kind = (torch.cat(x) for x in zip(*parts))
        self.place = torch.where(place < 0, -1, world.seat[place.long()])
        weight = torch.zeros(len(kind))
        for k, share in SHARES.items():
            rows = kind == k
            # The benchmark draws 500 from about 5% of the aliases, or from one typo of each place.
            pools = rows.sum() / (180_000 if k in (NAME, TYPO) else 18_000)
            w = inclusion(world.population[self.place[rows]], 500 * float(pools))
            weight[rows] = share * ((1 - c.uniform) * w / w.sum() + c.uniform / rows.sum())
        # Each batch holds queries of similar length, which more than halves the padding.
        size = ((self.tokens > 0).sum(1) - 1).clamp(min=0) // 8
        fake = (kind == FAKE) | (kind == FAKE_OTHER)
        self.sizes = []
        for s in range(MAX // 8):
            rows = ((size == s) & (weight > 0)).nonzero().squeeze(1)
            w = weight[rows].double()
            # Invented names stop at 30 letters, so the longest queries borrow theirs from the size below.
            self.sizes.append((float(w.sum()), rows, w.cumsum(0) / w.sum(), ((size == min(s, 3)) & fake).nonzero().squeeze(1)))
        self.odds = torch.tensor([mass for mass, *_ in self.sizes])

    def batch(self, real, fakes):
        """Real queries first, then invented ones."""
        s = int(torch.multinomial(self.odds, 1))
        _, rows, cumulative, fake = self.sizes[s]
        i = rows[torch.searchsorted(cumulative, torch.rand(real, dtype=torch.double)).clamp(max=len(rows) - 1)]
        j = fake[torch.randint(len(fake), (fakes,))]
        return self.tokens[torch.cat([i, j]), : 8 * (s + 1)], self.place[i]


class Validation:
    def __init__(self, world):
        self.tokens, place, kind = table("validation", ("place", np.int32), ("kind", np.int32))
        self.place = torch.where(place < 0, -1, world.seat[place.long()])
        g = torch.Generator().manual_seed(1)
        self.kinds = {}
        for name, k in (("latin", LATIN), ("other", OTHER), ("typo", TYPO)):
            rows = (kind == k).nonzero().squeeze(1)
            weight = inclusion(world.population[self.place[rows]])
            even = torch.ones(len(rows))
            if k == TYPO:  # far more than needed: draw half by population, half evenly, and reweight
                share = 0.5 * weight / weight.sum() + 0.5 / len(rows)
                pick = torch.multinomial(share, 6000, generator=g)
                rows, weight, even = rows[pick], (weight / share)[pick], (even / share)[pick]
            self.kinds[name] = rows, weight, even
        self.fake = (kind == FAKE).nonzero().squeeze(1)[:4000]

    @torch.no_grad()
    def run(self, net, world, k=32, reranked=True):
        net.eval()
        bank, prior, trigrams = encode_places(net, world)
        scale = net.places.scale.exp()

        def search(rows):
            out = []
            for r in rows.split(256):
                tokens = trim(self.tokens[r]).to(DEVICE)
                e, h, none = net.query(tokens)
                score, top = (e @ bank.T * scale + prior).topk(k)
                if reranked:
                    logits = rerank(net, world, trigrams, h, tokens, top, score)
                    best = logits.argmax(1, keepdim=True)
                    out.append((top.cpu(), top.gather(1, best).cpu(), (logits.gather(1, best).squeeze(1) - none).cpu()))
                else:
                    out.append((top.cpu(), top[:, :1].cpu(), score[:, 0].cpu()))
            return (torch.cat(x) for x in zip(*out))

        _, _, sure = search(self.fake)
        cutoff = sure.sort(descending=True).values[int(len(sure) * 0.05)]
        line, headline = [], []
        for name, (rows, weight, even) in self.kinds.items():
            top, best, sure = search(rows)
            ok, first = world.near(self.place[rows], top), world.near(self.place[rows], best)[:, 0]
            mean = lambda hit, w=weight: 100 * float((hit * w).sum() / w.sum())
            kept = mean(first & (sure > cutoff))
            headline.append(kept)
            line.append(f"{name} dual@1 {mean(ok[:, 0]):.1f} @{k} {mean(ok.any(1)):.1f} rerank {mean(first):.1f} answered {kept:.1f} (even {mean(first & (sure > cutoff), even):.1f})")
        net.train()
        return "\n    ".join([f"mean {sum(headline) / 3:.2f}", *line])


def main():
    c = config(sys.argv[1:])
    torch.manual_seed(0)
    world = World()
    net = M.Matcher(c, world.countries).to(DEVICE)
    if c.start:
        net.load_state_dict(torch.load(WORK / f"{c.start}.pt", map_location=DEVICE)["net"], strict=False)
    size = lambda m: sum(p.numel() for p in m.parameters())
    print(vars(c), f"\nparameters: letters {size(net.letters)}, query {size(net.query) - size(net.letters)}, places {size(net.places) - size(net.letters)}, reranker {size(net.reranker)}, trigrams {len(world.spelled)}")

    sampler = Sampler(world, c, ["train", "validation"] if c.final else ["train"])
    validation = Validation(world)
    small = [p for p in net.parameters() if p.dim() < 2]
    large = [p for p in net.parameters() if p.dim() > 1]
    optimiser = torch.optim.AdamW([{"params": large, "weight_decay": c.decay}, {"params": small, "weight_decay": 0}], lr=c.lr, betas=(0.9, 0.98))
    schedule = torch.optim.lr_scheduler.LambdaLR(optimiser, lambda i: min(1, (i + 1) / 500) * (0.01 + 0.99 * 0.5 * (1 + math.cos(math.pi * i / c.steps))))

    groups, head = 512, world.HEAD
    tail = world.count - head
    onehot = F.one_hot(world.bucket, M.POPULATIONS).half()
    where = torch.full((world.count,), -1, device=DEVICE)
    began = time.time()
    for step in range(c.steps):
        M.Base.coarse = c.coarse if step >= c.steps * c.coarse_from else 0.0
        reranking = step >= c.steps * c.rerank_from
        if step % 200 == 0:
            bank, prior, _ = encode_places(net, world)
            bank = bank.half()
        tokens, truth = (x.to(DEVICE) for x in sampler.batch(c.batch, c.fakes if reranking else 0))
        with torch.autocast(DEVICE, dtype=torch.float16):
            vectors, h, none = net.query(tokens)
        e, scale = vectors[: c.batch], net.places.scale.exp()

        with torch.no_grad():
            # A random run of the tail stands in for all of it.
            window = c.window
            begin = head + int(torch.randint(tail - window + 1, (1,)))
            view = lambda x: torch.cat([x[:head], x[begin : begin + window]])
            seen, seen_prior = view(bank), view(prior)
            seen_prior[head:] += math.log(tail / window)
            scores = vectors.half() @ seen.T * scale.half() + seen_prior.half()
            width = scores.shape[1] // groups
            peak, at = scores[:, : groups * width].view(len(tokens), groups, width).max(-1)
            at = at + torch.arange(groups, device=DEVICE) * width
            peak, order = peak.topk(c.shortlist)
            shortlist = at.gather(1, order)
            shortlist = torch.where(shortlist < head, shortlist, shortlist - head + begin)
            live = torch.cat([truth, shortlist[: c.batch, :6].flatten()])
            seat = torch.arange(len(live), device=DEVICE)
            where[live] = seat
            keep = where[live] == seat
            scores = scores[: c.batch].masked_fill(view(where) >= 0, -1e4)
            rest = scores.logsumexp(1).float()
            share = scores.softmax(1)
            pull, pull_prior = (share @ seen).float(), (share @ view(onehot)).float()

        # Places outside `live` act on the query only, through the gradient of their log-sum.
        table_ = net.places.trigrams(world.spelled)
        live_vectors, live_prior = net.places(table_, world.trigram[live], world.edge[live], world.country[live], world.bucket[live])
        near = (e @ live_vectors.T * scale + live_prior).masked_fill(~keep, -1e4)
        slope = (e * pull).sum(1) * scale + pull_prior @ net.places.prior
        logits = torch.cat([near, (rest + slope - slope.detach())[:, None]], 1)
        loss = dual = F.cross_entropy(logits, where[truth])
        with torch.no_grad():
            bank[live], prior[live] = live_vectors.detach().half(), live_prior.detach()
            where[live] = -1

        if reranking:
            pick = torch.cat([torch.arange(c.pairs, device=DEVICE), torch.arange(c.batch, len(tokens), device=DEVICE)])
            candidates, gold = shortlist[pick], truth[: c.pairs]
            found = candidates[: c.pairs] == gold[:, None]
            missing = ~found.any(1)
            candidates[: c.pairs, -1] = torch.where(missing, gold, candidates[: c.pairs, -1])
            seat = torch.where(missing, c.shortlist - 1, found.int().argmax(1))
            marks = ((vectors[pick].detach()[:, None] * bank[candidates]).sum(-1) * scale + prior[candidates]).detach()
            with torch.autocast(DEVICE, dtype=torch.float16):
                logits = rerank(net, world, table_, h[pick], tokens[pick], candidates, marks)
            logits = torch.cat([none[pick][:, None].float(), logits], 1)
            target = torch.cat([seat + 1, torch.zeros(c.fakes, dtype=torch.long, device=DEVICE)])
            pairs = F.cross_entropy(logits, target)
            loss = loss + pairs

        optimiser.zero_grad()
        loss.backward()
        nn.utils.clip_grad_norm_(net.parameters(), 1.0)
        optimiser.step()
        schedule.step()
        if step % 500 == 499:
            print(step + 1, f"dual {dual.item():.3f}", f"pairs {pairs.item():.3f}" if reranking else "", f"scale {scale.item():.0f} {time.time() - began:.0f}s", flush=True)
        if step % 4000 == 3999 or step == c.steps - 1:
            print("   ", validation.run(net, world, reranked=reranking), flush=True)
            torch.save({"net": net.state_dict(), "config": vars(c)}, WORK / f"{c.out}.pt")


if __name__ == "__main__":
    main()
