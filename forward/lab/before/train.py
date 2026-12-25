"""python train/train.py out=<name> [key=value...]   ->   work/<name>.pt

Queries learn by softmax over every place, then a reader learns to pick from the shortlist or say "none of these".
The schedule follows whichever runs out first, `steps` or `minutes`, so a busy machine still gets a finished model.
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
from muon import Muon

CONFIG = dict(
    d=256, wide=512, heads=4, blocks="cacacaca", char=48, trigram=256, D=192, drop=0.05,
    pair=160, pair_wide=320, pair_heads=4, pair_blocks=3, shortlist=12,
    steps=20000, minutes=28.0, batch=1024, pairs=320, fakes=96, window=61440, rerank_from=0.25, coarse=0.0, coarse_from=0.65,
    lr=2e-3, muon=0.02, decay=0.02, uniform=0.5, final=0, start="", out="model", seed=0, checks=2, wait=0, benchmark=0,
)  # fmt: skip
SHARES = {NAME: 0.04, LATIN: 0.27, OTHER: 0.25, TYPO: 0.14, CODE: 0.01, HINTED: 0.05, MESSY: 0.11, LONG: 0.13}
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

    def __init__(self, device=DEVICE):
        self.device = device
        tokens, country, region, population, self.lat, self.lng = table("places", ("country", np.int32), ("region", np.int32), ("population", np.float32), ("lat", np.float32), ("lng", np.float32))
        (regions,) = table("regions")
        g = torch.Generator().manual_seed(0)
        ranked = torch.argsort(population, descending=True, stable=True)
        order = torch.cat([part[torch.randperm(len(part), generator=g)] for part in (ranked[: self.HEAD], ranked[self.HEAD :])])
        self.seat, self.order = torch.argsort(order), order
        tokens, country, region, population, self.lat, self.lng = (x[order] for x in (tokens[:, : M.NAME_MAX].long(), country, region, population, self.lat, self.lng))
        self.count, self.countries, self.population = len(tokens), int(country.max()) + 1, population
        ids, self.spelled = spell(torch.cat([tokens, regions[:, : M.NAME_MAX].long()]))
        self.trigram, self.edge = ids[: self.count].to(device), edges(tokens).to(device)
        self.region_trigram = ids[self.count :].to(device)
        self.spelled = self.spelled.to(device)
        self.country, self.region, self.bucket = country.long().to(device), region.long().to(device), buckets(population).to(device)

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


def encode(net, world, i, trigrams, regions):
    return net.places(trigrams, regions, world.trigram[i], world.edge[i], world.country[i], world.region[i], world.bucket[i])


@torch.no_grad()
def encode_places(net, world):
    t = net.places.trigrams(world.spelled)
    regions = net.places.regions(t, world.region_trigram)
    parts = [encode(net, world, i, t, regions) for i in torch.arange(world.count, device=world.device).split(32768)]
    return torch.cat([v for v, _ in parts]), torch.cat([p for _, p in parts]), t, regions


def read_names(net, world, trigrams, regions, h, tokens, candidates, scores):
    spelled = world.trigram[candidates][:, :, : M.READ_MAX]
    return net.reader(h, tokens, trigrams, world.spelled, regions, spelled, world.country[candidates], world.region[candidates], world.bucket[candidates], scores - net.places.scale.exp().detach())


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
            if k in (MESSY, LONG):  # already drawn by population
                weight[rows] = share / rows.sum()
                continue
            # The benchmark draws 500 from about 5% of the aliases, or from one typo of each place.
            pools = rows.sum() / (180_000 if k in (NAME, TYPO, HINTED) else 18_000)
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
        return self.tokens[torch.cat([i, j]), : 8 * (s + 1)].int(), self.place[i]


class Validation:
    ROWS = 3000

    def __init__(self, world):
        tokens, place, kind = table("validation", ("place", np.int32), ("kind", np.int32))
        old_tokens, old_place, old_kind = table("train", ("place", np.int32), ("kind", np.int32))
        g = torch.Generator().manual_seed(1)
        self.tokens, self.place, self.kinds, at = [], [], {}, 0
        for name, k in (("latin", LATIN), ("other", OTHER), ("typo", TYPO), ("known latin", LATIN), ("known other", OTHER), ("hinted", HINTED), ("messy", MESSY), ("long", LONG), ("fake", FAKE)):
            t, p, kinds = (old_tokens, old_place, old_kind) if name.startswith("known") else (tokens, place, kind)
            rows = (kinds == k).nonzero().squeeze(1)
            weight = even = torch.ones(len(rows))
            if k in (LATIN, OTHER, TYPO, HINTED):  # draw half by population, half evenly, and reweight
                weight = inclusion(world.population[world.seat[p[rows].long()]], 500 * max(1, len(rows) / 180_000))
                share = 0.5 * weight / weight.sum() + 0.5 / len(rows)
                pick = torch.multinomial(share, min(self.ROWS, len(rows)), generator=g)
                rows, weight, even = rows[pick], (weight / share)[pick], (even / share)[pick]
            else:
                rows, weight, even = rows[: self.ROWS], weight[: self.ROWS], even[: self.ROWS]
            self.tokens.append(t[rows]), self.place.append(torch.where(p[rows] < 0, -1, world.seat[p[rows].long()]))
            self.kinds[name] = slice(at, at + len(rows)), weight, even
            at += len(rows)
        self.tokens, self.place = torch.cat(self.tokens), torch.cat(self.place)
        self.fake = self.kinds.pop("fake")[0]

    @torch.no_grad()
    def run(self, net, world, k=32, read=True):
        net.eval()
        bank, prior, trigrams, regions = encode_places(net, world)
        scale = net.places.scale.exp()

        def search(rows):
            out = []
            for r in torch.arange(rows.start, rows.stop).split(250):
                tokens = trim(self.tokens[r]).int().to(world.device)
                e, h, none = net.query(tokens)
                score, top = (e @ bank.T * scale + prior).topk(k)
                logits = read_names(net, world, trigrams, regions, h, tokens, top, score) if read else score
                best = logits.argmax(1, keepdim=True)
                out.append((top.cpu(), top.gather(1, best).cpu(), (logits.gather(1, best).squeeze(1) - none * read).cpu()))
            return (torch.cat(x) for x in zip(*out))

        _, _, sure = search(self.fake)
        cutoff = sure.sort(descending=True).values[int(len(sure) * 0.05)]
        line, headline = [], []
        for name, (rows, weight, even) in self.kinds.items():
            top, best, sure = search(rows)
            ok, first = world.near(self.place[rows], top), world.near(self.place[rows], best)[:, 0]
            mean = lambda hit, w=weight: 100 * float((hit * w).sum() / w.sum())
            kept = mean(first & (sure > cutoff)), mean(first & (sure > cutoff), even)
            headline += kept
            line.append(f"{name:12} dual@1 {mean(ok[:, 0]):5.1f} @{k} {mean(ok.any(1)):5.1f} read {mean(first):5.1f} kept {kept[0]:5.1f}   evenly: @{k} {mean(ok.any(1), even):5.1f} read {mean(first, even):5.1f} kept {kept[1]:5.1f}")
        net.train()
        return "\n    ".join([f"mean {sum(headline) / len(headline):.2f}", *line])


def main():
    c = config(sys.argv[1:])
    torch.manual_seed(c.seed)
    world = World()
    net = M.Matcher(c, world.countries).to(DEVICE)
    if c.start:
        net.load_state_dict(torch.load(WORK / f"{c.start}.pt", map_location=DEVICE)["net"])
    size = lambda m: sum(p.numel() for p in m.parameters())
    print(vars(c), f"\nparameters: letters {size(net.letters)}, query {size(net.query) - size(net.letters)}, places {size(net.places) - size(net.letters)}, reader {size(net.reader)}, trigrams {len(world.spelled)}", flush=True)

    sampler = Sampler(world, c, ["train", "validation"] if c.final else ["train"])
    validation = Validation(world)
    print("loaded", flush=True)
    tables = {net.letters.weight, net.places.country.weight, net.reader.country.weight, net.reader.population, net.reader.position, net.query.position}
    matrices = [p for n, p in net.named_parameters() if p.dim() == 2 and min(p.shape) > 8 and p not in tables]
    large = [p for p in tables]
    small = [p for p in net.parameters() if not any(p is q for q in matrices + large + [net.places.scale])]
    # The softmax scale has to grow a hundredfold, which one step size for everything would hold up.
    adam = torch.optim.AdamW([{"params": large, "weight_decay": c.decay}, {"params": small, "weight_decay": 0}, {"params": [net.places.scale], "weight_decay": 0, "rate": 3}], lr=c.lr, betas=(0.9, 0.98))
    muon = Muon(matrices, lr=c.muon, weight_decay=c.decay)

    groups, head = 512, world.HEAD
    tail = world.count - head
    onehot = F.one_hot(world.bucket, M.POPULATIONS).half()
    where = torch.full((world.count,), -1, device=DEVICE)
    began, progress, checked = time.time(), 0.0, 0
    step = 0
    while progress < 1:
        progress = max(step / c.steps, (time.time() - began) / 60 / c.minutes)
        pace = min(1, (step + 1) / 300) * (0.01 + 0.99 * 0.5 * (1 + math.cos(math.pi * min(progress, 1))))
        for optimiser, base in ((adam, c.lr), (muon, c.muon)):
            for group in optimiser.param_groups:
                group["lr"] = base * pace * group.get("rate", 1)
        M.Base.coarse = c.coarse if progress >= c.coarse_from else 0.0
        reranking = progress >= c.rerank_from
        if step % 200 == 0:
            bank, prior, _, _ = encode_places(net, world)
            bank = bank.half()
        tokens, truth = (x.to(DEVICE) for x in sampler.batch(c.batch, c.fakes if reranking else 0))
        real = c.batch
        with torch.autocast(DEVICE, dtype=torch.float16):
            vectors, h, none = net.query(tokens)
        e, scale = vectors[:real], net.places.scale.exp()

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
            live = torch.cat([truth, shortlist[:real, :4].flatten()])
            seat = torch.arange(len(live), device=DEVICE)
            where[live] = seat
            keep = where[live] == seat
            scores = scores[:real].masked_fill(view(where) >= 0, -1e4)
            rest = scores.logsumexp(1).float()
            share = scores.softmax(1)
            pull, pull_prior = (share @ seen).float(), (share @ view(onehot)).float()

        # Places outside `live` act on the query only, through the gradient of their log-sum.
        table_ = net.places.trigrams(world.spelled)
        regions = net.places.regions(table_, world.region_trigram)
        live_vectors, live_prior = encode(net, world, live, table_, regions)
        near = (e @ live_vectors.T * scale + live_prior).masked_fill(~keep, -1e4)
        slope = (e * pull).sum(1) * scale + pull_prior @ net.places.prior
        logits = torch.cat([near, (rest + slope - slope.detach())[:, None]], 1)
        loss = dual = F.cross_entropy(logits, where[truth])
        with torch.no_grad():
            bank[live], prior[live] = live_vectors.detach().half(), live_prior.detach()
            where[live] = -1

        if reranking:
            # Long queries cost more to read, so fewer of them are.
            pairs = c.pairs if tokens.shape[1] <= 32 else c.pairs // 2
            pick = torch.cat([torch.arange(pairs, device=DEVICE), torch.arange(real, len(tokens), device=DEVICE)])
            candidates, gold = shortlist[pick], truth[:pairs]
            found = candidates[:pairs] == gold[:, None]
            missing = ~found.any(1)
            candidates[:pairs, -1] = torch.where(missing, gold, candidates[:pairs, -1])
            seat = torch.where(missing, c.shortlist - 1, found.int().argmax(1))
            marks = ((vectors[pick].detach()[:, None] * bank[candidates]).sum(-1) * scale + prior[candidates]).detach()
            with torch.autocast(DEVICE, dtype=torch.float16):
                logits = read_names(net, world, table_, regions, h[pick], tokens[pick], candidates, marks)
            logits = torch.cat([none[pick][:, None].float(), logits], 1)
            target = torch.cat([seat + 1, torch.zeros(c.fakes, dtype=torch.long, device=DEVICE)])
            reading = F.cross_entropy(logits, target)
            loss = loss + reading

        for optimiser in (adam, muon):
            optimiser.zero_grad()
        loss.backward()
        nn.utils.clip_grad_norm_(net.parameters(), 1.0)
        for optimiser in (adam, muon):
            optimiser.step()
        step += 1
        if step % (50 if c.benchmark else 250) == 0:
            print(step, f"dual {dual.item():.3f}", f"read {reading.item():.3f}" if reranking else "", f"scale {scale.item():.0f} progress {progress:.2f} {time.time() - began:.0f}s", flush=True)
        if progress >= (checked + 1) / c.checks or progress >= 1:
            checked += 1
            torch.save({"net": net.state_dict(), "config": vars(c)}, WORK / f"{c.out}.pt")
            print("   ", validation.run(net, world, read=reranking), flush=True)


if __name__ == "__main__":
    main()
