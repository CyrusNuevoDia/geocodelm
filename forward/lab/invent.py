"""python invent.py fold=0 [steps=4000]   ->   work/made.<fold>.npz: names the places of one fold might also go by

A small language model of names. It reads a place's country, its name and some of its other names, and writes one more.
Each fold of places gets a model trained on the others, so it can't repeat what it has memorised about them. It sees
the training rows only. Searches kept aside (half A) are used to count how many of them it guesses, letter for letter."""
import math
import sys
import time

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

from data import *
from halves import in_half_a

o = dict(fold=0, folds=8, steps=4000, batch=1024, d=384, layers=6, heads=6, lr=1e-3, drop=0.1, base=4, each=5, most=300, heat=1.0, out="made", seed=0)
for a in sys.argv[1:]:
    k, v = a.split("=", 1)
    o[k] = type(o[k])(v)
print(o, flush=True)
WIDE, SLOTS, LONG_MAX = 40, 12, 200
SEP, COUNTRY = VOCAB, VOCAB + 1
G = "cuda"
torch.manual_seed(o["seed"] + 100 * o["fold"])
torch.set_float32_matmul_precision("high")


class Block(nn.Module):
    def __init__(self):
        super().__init__()
        d = o["d"]
        self.a, self.qkv, self.out, self.b, self.up, self.down = nn.LayerNorm(d), nn.Linear(d, 3 * d), nn.Linear(d, d), nn.LayerNorm(d), nn.Linear(d, 4 * d), nn.Linear(4 * d, d)

    def forward(self, x, at, mask=None, kept=None):
        b, t, d = x.shape
        q, k, v = self.qkv(self.a(x)).view(b, t, 3, o["heads"], -1).permute(2, 0, 3, 1, 4)
        q, k = turn(q, at), turn(k, at)
        if kept is not None:
            kept[0][:, :, at], kept[1][:, :, at] = k, v
            k, v = kept[0][:, :, : at[-1] + 1], kept[1][:, :, : at[-1] + 1]
        p = o["drop"] if self.training else 0
        if kept is not None and t == 1:  # written out, because the library's product of many tiny matrices took ten times as long
            share = ((q * k).sum(-1, keepdim=True) * q.shape[-1] ** -0.5).masked_fill(~mask.mT, -1e4).softmax(2)
            y = (share * v).sum(2, keepdim=True)
        else:
            y = F.scaled_dot_product_attention(q, k, v, attn_mask=mask, is_causal=mask is None, dropout_p=p)
        x = x + F.dropout(self.out(y.transpose(1, 2).reshape(b, t, d)), p)
        return x + F.dropout(self.down(F.gelu(self.up(self.b(x)))), p)


def turn(x, at):
    e = x.shape[-1]
    angle = at[:, None].float() / 1000 ** (torch.arange(0, e, 2, device=x.device).float() / e)
    c, s = angle.cos().to(x.dtype), angle.sin().to(x.dtype)
    a, b = x[..., ::2], x[..., 1::2]
    return torch.stack([a * c - b * s, a * s + b * c], -1).flatten(-2)


class Writer(nn.Module):
    def __init__(self, vocabulary):
        super().__init__()
        self.table = nn.Embedding(vocabulary, o["d"])
        nn.init.normal_(self.table.weight, std=0.02)
        self.blocks, self.norm = nn.ModuleList(Block() for _ in range(o["layers"])), nn.LayerNorm(o["d"])

    def forward(self, tokens, at, mask=None, kept=None):
        x = self.table(tokens) * o["d"] ** 0.5
        for i, block in enumerate(self.blocks):
            x = block(x, at, mask, None if kept is None else kept[i])
        return self.norm(x)

    def score(self, x):
        return F.linear(x, self.table.weight)


tokens, place, kind = table("train", ("place", np.int32), ("kind", np.int32))
use = ((kind == LATIN) | (kind == OTHER)) & (tokens[:, WIDE - 1] == 0)
order = place[use].argsort(stable=True)
alias, owner = tokens[use][order][:, :WIDE].to(G).long(), place[use][order].to(G).long()
names, country, population = table("places", ("country", np.int32), ("population", np.float32))
names = names[:, :WIDE].clone()
names[:, -1] = 0
names, country = names.to(G).long(), country.to(G).long()
count = torch.bincount(owner, minlength=len(names))
start = count.cumsum(0) - count
fold = torch.randint(o["folds"], (len(names),), generator=torch.Generator().manual_seed(5)).to(G)
mine = fold == o["fold"]
print(len(alias), "aliases of", int((count > 0).sum()), "places,", int(count[mine].sum()), "of them in this fold", flush=True)


def deal():
    """Every place's aliases in a new order."""
    global dealt
    dealt = (owner.double() + torch.rand(len(owner), device=G, dtype=torch.double) * 0.999).argsort()


def compose(p, left=False, last=None):
    """country, name, SEP, alias, SEP, alias, SEP... padded on the right, or on the `left`. `last` is one more alias for the end."""
    b = len(p)
    n = count[p]
    j = torch.arange(SLOTS, device=G)[None]
    seat = start[p][:, None] + (torch.randint(1 << 30, (b, 1), device=G) + j) % n.clamp(min=1)[:, None]
    there = j < n[:, None]
    chosen = alias[dealt[seat.clamp(max=len(alias) - 1)]] * there[..., None]
    long = (chosen > 0).sum(-1) + 1
    first = (names[p] > 0).sum(1) + 2
    there &= first[:, None] + (long * there).cumsum(1) <= LONG_MAX - (0 if last is None else WIDE)
    sep = torch.full((b, 1), SEP, device=G)
    parts = [COUNTRY + country[p][:, None], names[p], sep, torch.cat([chosen, sep[:, None].expand(b, SLOTS, 1)], 2).mul(there[..., None]).flatten(1)]
    if last is not None:
        parts += [last, sep]
    row = torch.cat(parts, 1)
    blank = row == 0
    row = row.gather(1, (~blank if left else blank).int().argsort(dim=1, stable=True))
    longest = int((~blank).sum(1).max())
    return (row[:, -longest:] if left else row[:, :longest]), first


net = Writer(COUNTRY + int(country.max()) + 1).to(G)
decay = [p for p in net.parameters() if p.dim() > 1]
adam = torch.optim.AdamW([{"params": decay, "weight_decay": 0.1}, {"params": [p for p in net.parameters() if p.dim() == 1], "weight_decay": 0}], lr=o["lr"], betas=(0.9, 0.95), fused=True)
source = (~mine[owner]).nonzero().squeeze(1)  # places by number of aliases, up to SLOTS of them
source = source[torch.rand(len(source), device=G) < SLOTS / count[owner[source]].clamp(min=SLOTS)]

kept_tokens, kept_place, kept_kind = table("validation", ("place", np.int32), ("kind", np.int32))
aside = ((kept_kind == LATIN) | (kept_kind == OTHER)) & (kept_tokens[:, WIDE - 1] == 0)
aside &= mine.cpu()[kept_place.clamp(min=0).long()]
rows = aside.nonzero().squeeze(1)
rows = rows[in_half_a(kept_tokens[rows])]
want, want_place, want_latin = kept_tokens[rows][:, :WIDE].to(G).long(), kept_place[rows].to(G).long(), kept_kind[rows] == LATIN


def loss_of(row, first, alone=False):
    with torch.autocast("cuda", torch.bfloat16):
        x = net(row[:, :-1], torch.arange(row.shape[1] - 1, device=G))
        goal = row[:, 1:]
        at = torch.arange(1, row.shape[1], device=G)[None]
        counted = (goal > 0) & (at >= first[:, None])
        if alone:  # the last alias only
            ends = (goal == SEP) * at
            before = ends.masked_fill(ends == ends.max(1, keepdim=True).values, 0).max(1, keepdim=True).values
            counted &= at > before
        return F.cross_entropy(net.score(x[counted]).float(), goal[counted])


def aside_loss():
    net.eval()
    with torch.no_grad():
        deal()
        out = [loss_of(*compose(want_place[i], last=want[i]), alone=True).item() for i in torch.arange(len(want), device=G).split(1024)]
    net.train()
    return sum(out) / len(out)


began = time.time()
for step in range(o["steps"]):
    pace = min(1, (step + 1) / 200) * (0.02 + 0.98 * 0.5 * (1 + math.cos(math.pi * step / o["steps"])))
    for group in adam.param_groups:
        group["lr"] = o["lr"] * pace
    if step % 8 == 0:  # places of similar length together, so little is padding
        deal()
        p = owner[source[torch.randint(len(source), (8 * o["batch"],), device=G)]]
        rough = (names[p] > 0).sum(1) + 10 * count[p].clamp(max=SLOTS)
        chunks = p[rough.argsort()].split(o["batch"])
        turns = torch.randperm(8).tolist()
    row, first = compose(chunks[turns[step % 8]])
    loss = loss_of(row, first)
    adam.zero_grad()
    loss.backward()
    nn.utils.clip_grad_norm_(net.parameters(), 1.0)
    adam.step()
    if (step + 1) % 500 == 0:
        print(step + 1, f"loss {loss.item():.3f}, kept aside {aside_loss():.3f}, {time.time() - began:.0f}s", flush=True)


@torch.no_grad()
def write(p):
    """One new name for each place, and how likely the model thought it."""
    row, _ = compose(p, left=True)
    b, t = row.shape
    total = t + WIDE
    kept = [torch.zeros(2, b, o["heads"], total, o["d"] // o["heads"], device=G, dtype=torch.bfloat16) for _ in net.blocks]
    known = torch.cat([row > 0, torch.ones(b, WIDE, dtype=torch.bool, device=G)], 1)
    at = torch.arange(t, device=G)
    mask = (torch.ones(t, t, dtype=torch.bool, device=G).tril()[None] & known[:, None, :t]) | torch.eye(t, dtype=torch.bool, device=G)[None]
    out, chance, done = torch.zeros(b, WIDE, dtype=torch.long, device=G), torch.zeros(b, device=G), torch.zeros(b, dtype=torch.bool, device=G)
    with torch.autocast("cuda", torch.bfloat16):
        x = net(row, at, mask[:, None], kept)[:, -1]
        for i in range(WIDE):
            logits = net.score(x).float() / o["heat"]
            logits[:, :2], logits[:, COUNTRY:] = -1e9, -1e9
            if i == 0:
                logits[:, SEP] = -1e9
            share = logits.log_softmax(1)
            new = share.exp().multinomial(1)
            chance += share.gather(1, new).squeeze(1) * ~done
            new = new.squeeze(1)
            done |= new == SEP
            out[:, i] = new * ~done
            if i == WIDE - 1 or i % 4 == 3 and done.all():
                break
            x = net(new[:, None], torch.tensor([t + i], device=G), known[:, None, None, : t + i + 1], kept)[:, -1]
    return out.to(torch.int16).cpu(), chance.cpu(), done.cpu()


net.eval()
places = mine.nonzero().squeeze(1)
wanted = (o["base"] + o["each"] * count[places]).clamp(max=o["most"])
jobs = places.repeat_interleave(wanted)
jobs = jobs[((names[jobs] > 0).sum(1) + 10 * count[jobs].clamp(max=SLOTS)).argsort()]
began, made, chances = time.time(), [], []
deal()
for n, p in enumerate(jobs.split(4096)):
    if n % 20 == 0:
        deal()
        print(n * 4096, "of", len(jobs), f"{time.time() - began:.0f}s", flush=True)
    text, chance, done = write(p)
    made.append(torch.cat([torch.from_numpy(p.cpu().int().numpy().view(np.int16).reshape(-1, 2).copy()), text], 1)[done])
    chances.append(chance[done])
made, chances = torch.cat(made).numpy(), torch.cat(chances).numpy()
packed = np.ascontiguousarray(made).view(np.dtype((np.void, made.shape[1] * 2))).ravel()
_, index, back, times = np.unique(packed, return_index=True, return_inverse=True, return_counts=True)
best = np.full(len(index), -1e9, np.float32)
np.maximum.at(best, back.ravel(), chances)
made = made[index]
print(len(packed), "written,", len(made), "different", flush=True)

have = {row.tobytes(): (int(n), float(c)) for row, n, c in zip(made, times, best)}
rows_wanted = np.concatenate([want_place.cpu().int().numpy().view(np.int16).reshape(-1, 2), want.to(torch.int16).cpu().numpy()], 1)
hits = np.array([have.get(row.tobytes(), (0, 0))[0] for row in rows_wanted])
w = inclusion(population[want_place.cpu()], 500 * max(1, len(rows_wanted) / 180_000)).numpy()
for title, part in (("Latin", want_latin.numpy()), ("other", ~want_latin.numpy())):
    print(title, int(part.sum()), "kept aside in half A;", "; ".join(f"written {least}+ times {100 * (hits[part] >= least).mean():.1f}% ({100 * w[part][hits[part] >= least].sum() / w[part].sum():.1f}% by population)" for least in (1, 2, 3, 5, 10)), flush=True)
np.savez(WORK / f"{o['out']}.{o['fold']}.npz", place=made[:, :2].copy().view(np.int32).ravel(), tokens=made[:, 2:], times=times.astype(np.int32), chance=best)
text = lambda t: "".join(VOCABULARY[i - 2] for i in t if i)
for i in np.random.default_rng(0).choice(len(made), 40, replace=False):
    print(times[i], f"{best[i]:.1f}", text(made[i, 2:]), "|", text(names[int(made[i, :2].copy().view(np.int32)[0])].tolist()))
