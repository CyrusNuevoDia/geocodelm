"""python train.py out=<name> [key=value...]   ->   work/<name>.pt

Queries learn by softmax over every place, then a reader learns to pick from the shortlist or say "none of these".
The schedule follows whichever runs out first, `steps` or `minutes`, so a busy machine still gets a finished model.
"""
import json
import math
import os
import sys
import time
from types import SimpleNamespace

import torch
import torch.nn.functional as F

import model as M
from data import *
from flat import Flat, Muon
from halves import in_half_a

CONFIG = dict(
    d=256, wide=512, heads=4, blocks="cacacaca", char=48, trigram=256, D=192, drop=0.05,
    pair=160, pair_wide=320, pair_heads=4, pair_blocks=3, shortlist=12, match=0.0, alike=0, weigh=1.0,
    steps=20000, minutes=1000.0, batch=1024, pairs=320, fakes=96, window=0, rerank_from=0.25, coarse=0.0, coarse_from=0.65,
    lr=2e-3, muon=0.02, decay=0.02, uniform=0.5, final=0, start="", out="model", seed=0, checks=1, average=0.99, note="", benchmark=0,
    latin=0.27, other=0.25, typo=0.14, roman=0.0, roman_from="roman", variant=0.0, made=0.0, made_from="made", slip=0.0, dtype="bfloat16", compile=0, trace=0, teacher="", soft=0.5,
)  # fmt: skip
SHARES = {NAME: 0.04, CODE: 0.01, HINTED: 0.05, MESSY: 0.11, LONG: 0.13}
DEVICE = os.environ.get("DEVICE", "cuda" if torch.cuda.is_available() else "cpu")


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
        self.index_spelling(tokens)
        self.country, self.region, self.bucket = country.long().to(device), region.long().to(device), buckets(population).to(device)

    def spelling(self, tokens):
        """Each text as a random projection of its letter trigrams, rare ones louder, so a product finds names spelled alike."""
        t = F.pad(torch.where(tokens < M.SPECIAL, 0, tokens).long(), (1, 1))
        code = (t[:, :-2] * VOCAB + t[:, 1:-1]) * VOCAB + t[:, 2:]
        at = torch.searchsorted(self.codes, code).clamp(max=len(self.codes) - 1)
        known = (self.codes[at] == code) & (t[:, 1:-1] > 0)
        return F.normalize((self.projection[at] * known[..., None]).sum(1), dim=-1)

    def index_spelling(self, tokens):
        t = F.pad(torch.where(tokens < M.SPECIAL, 0, tokens).long().to(self.device), (1, 1))
        code = ((t[:, :-2] * VOCAB + t[:, 1:-1]) * VOCAB + t[:, 2:])[t[:, 1:-1] > 0]
        self.codes, count = code.unique(return_counts=True)
        g = torch.Generator(self.device).manual_seed(0)
        self.projection = torch.randn(len(self.codes), 384, generator=g, device=self.device) * torch.log(self.count / count.float())[:, None]
        self.spellings = torch.cat([self.spelling(x.to(self.device)) for x in tokens.split(16384)])

    def alike(self, tokens, k):
        """The k places spelled most like each query, whatever the model thinks of them."""
        return torch.cat([(self.spelling(x) @ self.spellings.T).topk(k).indices for x in tokens.split(512)])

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


def repeated(candidates):
    """Which of a query's candidates came earlier in its list."""
    return (candidates[:, :, None] == candidates[:, None]).tril(-1).any(2)


def trim(tokens):
    """Whole multiples of 8, so Metal compiles few shapes."""
    return tokens[:, : min(MAX, -(-int((tokens > 0).sum(1).max()) // 8) * 8)]


class Sampler:
    def __init__(self, world, c, splits):
        shares = {**SHARES, LATIN: c.latin, OTHER: c.other, TYPO: c.typo, ROMAN: c.roman, VARIANT: c.variant, MADE: c.made}
        parts = [table(s, ("place", np.int32), ("kind", np.int32)) for s in splits + [c.roman_from] * (c.roman > 0) + ["variants"] * (c.variant > 0) + [c.made_from] * (c.made > 0)]
        self.tokens, place, kind = (torch.cat(x) for x in zip(*parts))
        self.place = torch.where(place < 0, -1, world.seat[place.long()])
        weight = torch.zeros(len(kind))
        written = torch.from_numpy(read(f"{c.made_from}.times", np.int32)).float() if c.made else None
        for k, share in shares.items():
            rows = kind == k
            if not rows.any():
                continue
            if k in (MESSY, LONG):  # already drawn by population
                weight[rows] = share / rows.sum()
                continue
            # The benchmark draws 500 from about 5% of the aliases, or from one typo of each place.
            pools = min(rows.sum(), 400_000 if k == MADE else len(rows)) / (180_000 if k in (NAME, TYPO, HINTED) else 18_000)
            w = inclusion(world.population[self.place[rows]], 500 * float(pools))
            even = written if k == MADE else torch.ones(len(w))
            w = w * even
            weight[rows] = share * ((1 - c.uniform) * w / w.sum() + c.uniform * even / even.sum())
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
        self.slip, self.slips = c.slip, sum(kind == k for k in (LATIN, OTHER, ROMAN, VARIANT, MADE)).bool()

    def batch(self, real, fakes):
        """Real queries first, then invented ones."""
        s = int(torch.multinomial(self.odds, 1))
        _, rows, cumulative, fake = self.sizes[s]
        i = rows[torch.searchsorted(cumulative, torch.rand(real, dtype=torch.double)).clamp(max=len(rows) - 1)]
        j = fake[torch.randint(len(fake), (fakes,))]
        tokens = self.tokens[torch.cat([i, j]), : 8 * (s + 1)].int()
        if self.slip:
            hit = (self.slips[i] & (torch.rand(real) < self.slip) & ((tokens[:real] > 0).sum(1) >= 5)).nonzero().squeeze(1)
            tokens[hit] = slip(tokens[hit])
        return tokens, self.place[i]


KEYS = ("qwertyuiop", "asdfghjkl", "zxcvbnm")
BESIDE = torch.arange(VOCAB).repeat(2, 1).int()
for row in KEYS:
    ids = [VOCABULARY.index(letter) + 2 for letter in row]
    BESIDE[0, ids], BESIDE[1, ids] = torch.tensor([ids[1], *ids[:-1]]).int(), torch.tensor([*ids[1:], ids[-2]]).int()


def slip(tokens):
    """One slip of the fingers per row, in bench/noise.ts's proportions: a letter dropped, doubled, swapped, or the key beside it."""
    count, width = tokens.shape
    n, r = (tokens > 0).sum(1), torch.rand(count, 1)
    at, column = 1 + (torch.rand(count) * (n - 1)).long()[:, None], torch.arange(width)[None]
    swap = (r >= 0.5) & (r < 0.75) & (at + 1 < n[:, None])
    source = column + ((r < 0.3) & (column >= at)).long() - ((r >= 0.3) & (r < 0.5) & (column > at)).long()
    source = source + (swap & (column == at)).long() - (swap & (column == at + 1)).long()
    out = F.pad(tokens, (0, 1)).gather(1, source.expand(count, width))
    side = BESIDE[(torch.rand(count) < 0.5).long(), out.gather(1, at).squeeze(1).long()][:, None]
    return torch.where((r >= 0.75) & (column == at), side, out)


class Validation:
    """Half A of the searches kept aside (halves.py), and as many searches the model has trained on. Half B is for confirming a choice, once."""

    ROWS = 4000

    def __init__(self, world, half="a"):
        tokens, place, kind = table("validation", ("place", np.int32), ("kind", np.int32))
        old_tokens, old_place, old_kind = table("train", ("place", np.int32), ("kind", np.int32))
        g = torch.Generator().manual_seed(1)
        self.tokens, self.place, self.kinds, at = [], [], {}, 0
        for name, k in (("latin", LATIN), ("other", OTHER), ("typo", TYPO), ("known latin", LATIN), ("known other", OTHER), ("hinted", HINTED), ("messy", MESSY), ("long", LONG), ("fake", FAKE)):
            t, p, kinds = (old_tokens, old_place, old_kind) if name.startswith("known") else (tokens, place, kind)
            rows = (kinds == k).nonzero().squeeze(1)
            rows = rows[torch.randperm(len(rows), generator=g)[: 25 * self.ROWS]]
            rows = rows[in_half_a(t[rows]) == (half == "a")]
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
        self.guessed = self.in_guesses(world)

    def in_guesses(self, world):
        """Which searches a package answers without the model, from the guessed names it stores: written 3 times or more, or romanised."""
        if not (WORK / "made1.times.bin").exists():
            return torch.zeros(len(self.place), dtype=torch.bool)
        guesses = set()
        for name in ("made1", "roman"):
            tokens, place = table(name, ("place", np.int32))
            use = torch.from_numpy(read("made1.times", np.int32)) >= 3 if name == "made1" else torch.ones(len(place), dtype=torch.bool)
            guesses.update(zip(world.seat[place[use].long()].tolist(), (row.tobytes() for row in tokens[use].numpy())))
        return torch.tensor([(p, row.tobytes()) in guesses for p, row in zip(self.place.tolist(), self.tokens.numpy())])

    @torch.no_grad()
    def run(self, net, world, k=32, read=True, alike=0):
        net.eval()
        bank, prior, trigrams, regions = encode_places(net, world)
        scale = net.places.scale.exp()

        def search(rows):
            out = []
            for r in torch.arange(rows.start, rows.stop).split(250):
                tokens = trim(self.tokens[r]).int().to(world.device)
                e, h, none = net.query(tokens)
                score, top = (e @ bank.T * scale + prior).topk(k)
                if alike:
                    top = torch.cat([top, world.alike(tokens, alike)], 1)
                    score = (e[:, None] * bank[top]).sum(-1) * scale + prior[top]
                logits = read_names(net, world, trigrams, regions, h, tokens, top, score) if read else score
                if alike:
                    logits = logits.masked_fill(repeated(top), -1e4)
                best = logits.argmax(1, keepdim=True)
                out.append((top.cpu(), top.gather(1, best).cpu(), (logits.gather(1, best).squeeze(1) - none * read).cpu()))
            return (torch.cat(x) for x in zip(*out))

        _, _, sure = search(self.fake)
        cutoff = sure.sort(descending=True).values[int(len(sure) * 0.05)]
        line, numbers, self.outcome = [], {}, {}
        for name, (rows, weight, even) in self.kinds.items():
            top, best, sure = search(rows)
            ok, first = world.near(self.place[rows], top), world.near(self.place[rows], best)[:, 0]
            self.outcome[name] = dict(found=ok, best=best[:, 0], first=first, kept=first & (sure > cutoff))
            mean = lambda hit, w=weight: 100 * float((hit * w).sum() / w.sum())
            kept = mean(first & (sure > cutoff)), mean(first & (sure > cutoff), even)
            left = ~self.guessed[rows]
            numbers[name] = dict(unguessed=(mean(first & left, weight * left), mean(first & left, even * left)), found=(mean(ok.any(1)), mean(ok.any(1), even)), read=(mean(first), mean(first, even)), kept=kept)
            line.append(f"{name:12} dual@1 {mean(ok[:, 0]):5.1f} @{k} {mean(ok.any(1)):5.1f} read {mean(first):5.1f} kept {kept[0]:5.1f}   evenly: @{k} {mean(ok.any(1), even):5.1f} read {mean(first, even):5.1f} kept {kept[1]:5.1f}")
        line.append("no guess matches, read: " + ", ".join(f"{name} {numbers[name]['unguessed'][0]:.1f}|{numbers[name]['unguessed'][1]:.1f} ({100 * (~self.guessed[self.kinds[name][0]]).float().mean():.0f}% of rows)" for name in ("latin", "other")))
        net.train()
        mean = {column: sum(sum(n[column]) / 2 for n in numbers.values()) / len(numbers) for column in ("kept", "read", "found")}
        print("\n    ".join([f"    mean {mean['kept']:.2f} read {mean['read']:.2f} found {mean['found']:.2f}", *line]), flush=True)
        return {"mean": mean, **numbers}


class Teacher:
    """Finished models whose opinions a smaller one learns from: `teacher=big0,big1`. They see the same queries, without dropout."""

    TOP = 4

    def __init__(self, names, world):
        self.world, self.nets = world, []
        for name in names.split(","):
            saved = torch.load(WORK / f"{name}.pt", map_location=DEVICE)
            c = SimpleNamespace(**{**CONFIG, **saved["config"]})
            net = M.Matcher(c, world.countries).to(DEVICE)
            net.load_state_dict(saved["net"])
            Flat(net, kind).lend(c.coarse, torch.float32)
            net.eval()
            with torch.no_grad():
                self.nets.append((net, *encode_places(net, world)))
        self.autocast = torch.autocast(DEVICE, torch.bfloat16)

    @torch.no_grad()
    def search(self, tokens, real):
        """The places they think of first for each real query, and their shares of the vote."""
        self.tokens, self.seen, total = tokens, [], 0
        for net, bank, prior, *_ in self.nets:
            with self.autocast:
                e, h, none = net.query(tokens)
            e = F.normalize(e.float(), dim=-1)
            self.seen.append((e, h, none.float()))
            total = total + (e[:real] @ bank.T * net.places.scale.exp() + prior).softmax(1)
        share, place = total.topk(self.TOP)
        return place, share / share.sum(1, keepdim=True)

    @torch.no_grad()
    def read(self, pick, candidates, blocked):
        """Their readers' shares for "none of these" and each candidate."""
        total = 0
        for (net, bank, prior, trigrams, regions), (e, h, none) in zip(self.nets, self.seen):
            marks = (e[pick][:, None] * bank[candidates]).sum(-1) * net.places.scale.exp() + prior[candidates]
            with self.autocast:
                logits = read_names(net, self.world, trigrams, regions, h[pick], self.tokens[pick], candidates, marks)
            total = total + torch.cat([none[pick][:, None], logits.float().masked_fill(blocked, -1e4)], 1).softmax(1)
        return total / len(self.nets)


TABLES = {"letters.weight", "query.position", "places.country.weight", "reader.country.weight", "reader.population", "reader.position"}


def kind(name, weight):
    """Which optimiser a weight belongs to. `late` ones learn only once the reader is on."""
    if name == "places.scale":
        return "scale"
    late = "late " if name.startswith(("reader.", "query.none.")) else ""
    return late + ("tables" if name in TABLES else "matrices" if weight.dim() == 2 and min(weight.shape) > 8 else "small")


def main(arguments):
    c = config(arguments)
    torch.manual_seed(c.seed)
    torch.set_float32_matmul_precision("highest" if c.trace else "high")
    world = World()
    net = M.Matcher(c, world.countries).to(DEVICE)
    if c.start:
        net.load_state_dict(torch.load(WORK / f"{c.start}.pt", map_location=DEVICE)["net"])
    size = lambda m: sum(p.numel() for p in m.parameters())
    print(vars(c), f"\nparameters: letters {size(net.letters)}, query {size(net.query) - size(net.letters)}, places {size(net.places) - size(net.letters)}, reader {size(net.reader)}, trigrams {len(world.spelled)}", flush=True)

    sampler = Sampler(world, c, ["train", "validation"] if c.final else ["train"])
    validation = None if c.trace or c.benchmark else Validation(world)
    print("loaded", flush=True)
    flat = Flat(net, kind)
    if c.compile:
        torch._dynamo.config.cache_size_limit = 64  # one version per query length
        net.query.compile(), net.reader.compile()
    others = {r: flat.parameter(r) for r in flat.regions if "matrices" not in r}
    # The softmax scale has to grow a hundredfold, which one step size for everything would hold up.
    adam = torch.optim.AdamW([{"params": [p], "weight_decay": c.decay if "tables" in r else 0, "rate": 3 if r == "scale" else 1} for r, p in others.items()], lr=c.lr, betas=(0.9, 0.98), fused=True)
    muons = {r: Muon(flat, r, decay=c.decay) for r in flat.regions if "matrices" in r}

    average = flat.whole.detach().clone()
    teacher = Teacher(c.teacher, world) if c.teacher else None

    groups, head = 1024, world.HEAD
    tail = world.count - head
    onehot = F.one_hot(world.bucket, M.POPULATIONS).float()
    working, all_places = getattr(torch, c.dtype), not c.window
    where = torch.full((world.count,), -1, device=DEVICE)
    began, progress, checked = time.time(), 0.0, 0
    step = 0
    while progress < 1:
        progress = max(step / c.steps, (time.time() - began) / 60 / c.minutes)
        pace = min(1, (step + 1) / 300) * (0.01 + 0.99 * 0.5 * (1 + math.cos(math.pi * min(progress, 1))))
        for group in adam.param_groups:
            group["lr"] = c.lr * pace * group["rate"]
        coarse = c.coarse if progress >= c.coarse_from else 0.0
        flat.lend(coarse, working)
        reranking = progress >= c.rerank_from
        if step % 200 == 0:
            bank, prior, _, _ = encode_places(net, world)
        tokens, truth = (x.to(DEVICE) for x in sampler.batch(c.batch, c.fakes if reranking else 0))
        real = c.batch
        vectors, h, none = net.query(tokens)
        e, scale = vectors[:real], net.places.scale.exp()

        with torch.no_grad():
            seen, seen_prior = bank, prior
            if not all_places:  # a random run of the tail stands in for all of it
                begin = head + int(torch.randint(tail - c.window + 1, (1,)))
                run = torch.cat([torch.arange(head, device=DEVICE), torch.arange(begin, begin + c.window, device=DEVICE)])
                seen, seen_prior = bank[run], prior[run]
                seen_prior[head:] += math.log(tail / c.window)
            scores = vectors.detach() @ seen.T * scale + seen_prior
            width = scores.shape[1] // groups
            peak, at = scores[:, : groups * width].view(len(tokens), groups, width).max(-1)
            at = at + torch.arange(groups, device=DEVICE) * width
            peak, order = peak.topk(c.shortlist)
            shortlist = at.gather(1, order)
            shortlist = shortlist if all_places else run[shortlist]
            live = torch.cat([truth, shortlist[:real, :4].flatten()])
            if teacher:
                advised, trusted = teacher.search(tokens, real)
                live = torch.cat([live, advised.flatten()])
            seat = torch.arange(len(live), device=DEVICE)
            where[live] = seat
            keep = where[live] == seat
            scores = scores[:real].masked_fill_((where if all_places else where[run]) >= 0, -1e4)
            share = scores.softmax(1)
            # The log-sum, from the largest score and its share.
            rest = scores.amax(1) - share.amax(1).log()
            pull, pull_prior = share @ seen, share @ (onehot if all_places else onehot[run])

        # Places outside `live` act on the query only, through the gradient of their log-sum.
        table_ = net.places.trigrams(world.spelled)
        regions = net.places.regions(table_, world.region_trigram)
        live_vectors, live_prior = encode(net, world, live, table_, regions)
        near = (e @ live_vectors.T * scale + live_prior).masked_fill(~keep, -1e4)
        slope = (e * pull).sum(1) * scale + pull_prior @ net.places.prior.float()
        logits = torch.cat([near, (rest + slope - slope.detach())[:, None]], 1)
        loss = dual = F.cross_entropy(logits, where[truth])
        if teacher:
            loss = (1 - c.soft) * dual - c.soft * (trusted * logits.log_softmax(1).gather(1, where[advised])).sum(1).mean()
        with torch.no_grad():
            bank[live], prior[live] = live_vectors.detach(), live_prior.detach()
            where[live] = -1

        if reranking:
            # Long queries cost more to read, so fewer of them are.
            pairs = c.pairs if tokens.shape[1] <= 32 else c.pairs // 2
            pick = torch.cat([torch.arange(pairs, device=DEVICE), torch.arange(real, len(tokens), device=DEVICE)])
            candidates, gold = shortlist[pick], truth[:pairs]
            if c.alike:
                candidates = torch.cat([candidates, world.alike(tokens[pick], c.alike)], 1)
            found = candidates[:pairs] == gold[:, None]
            missing = ~found.any(1)
            candidates[:pairs, -1] = torch.where(missing, gold, candidates[:pairs, -1])
            seat = torch.where(missing, candidates.shape[1] - 1, found.int().argmax(1))
            marks = ((vectors[pick].detach()[:, None] * bank[candidates]).sum(-1) * scale + prior[candidates]).detach()
            logits = read_names(net, world, table_, regions, h[pick], tokens[pick], candidates, marks)
            blocked = repeated(candidates)
            logits = torch.cat([none[pick][:, None].float(), logits.masked_fill(blocked, -1e4)], 1)
            target = torch.cat([seat + 1, torch.zeros(c.fakes, dtype=torch.long, device=DEVICE)])
            reading = F.cross_entropy(logits, target)
            loss = loss + c.weigh * (reading if not teacher else (1 - c.soft) * reading - c.soft * (teacher.read(pick, candidates, blocked) * logits.log_softmax(1)).sum(1).mean())

        flat.whole.grad = None
        loss.backward()
        flat.clip(1.0)
        for region, p in others.items():
            p.grad = flat.whole.grad[flat.regions[region]] if reranking or not region.startswith("late") else None
        adam.step()
        for region, muon in muons.items():
            if reranking or not region.startswith("late"):
                muon.step(c.muon * pace)
        average.lerp_(flat.whole.detach(), max(1 - c.average, 1 / (step + 1)))
        step += 1
        if c.trace:
            print(step, f"{dual.item():.5f}", f"{reading.item():.5f}" if reranking else "", flush=True)
        if step % (50 if c.benchmark else 250) == 0:
            print(step, f"dual {dual.item():.3f}", f"read {reading.item():.3f}" if reranking else "", f"scale {scale.item():.0f} progress {progress:.2f} {time.time() - began:.0f}s", flush=True)
        if validation and (progress >= (checked + 1) / c.checks or progress >= 1):
            checked += 1
            scored = {}
            for name, weights in (("", flat.whole), (".average", average)):
                torch.save({"net": flat.state(weights), "config": vars(c), "step": step}, WORK / f"{c.out}{name}.pt")
                flat.lend(coarse, torch.float32, weights)
                scored[name or "last"] = validation.run(net, world, read=reranking)
                torch.save(validation.outcome, WORK / f"{c.out}{name}.rows.pt")
                if reranking and not name:
                    print("    and with the 8 places spelled most alike among the candidates:", flush=True)
                    scored["alike"] = validation.run(net, world, alike=8)
            scored |= {"gpu": torch.cuda.get_device_name() if DEVICE == "cuda" else "", "steps": step, "minutes": (time.time() - began) / 60, "kilobytes": flat.kilobytes(c.coarse or 0.1), "config": vars(c)}
            (WORK / f"{c.out}.json").write_text(json.dumps(scored, indent=1))


if __name__ == "__main__":
    main(sys.argv[1:])
