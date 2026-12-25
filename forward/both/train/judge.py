"""python train/judge.py <judge set,...> <out.json> [dev=<set>] [real=<set>] [blanks=<set>] [more=<set>] [hidden=32] [steps=9000]

Fits the small network that picks among the candidates of both parts, on what collect.ts recorded. A tenth of the searches are
kept out of the fit. "dev" is scored as bench/score.ts does it, with a cut-off that 5% of the invented names pass.
"""
import json
import sys
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F

args = [a for a in sys.argv[1:] if "=" not in a]
options = dict(a.split("=", 1) for a in sys.argv[1:] if "=" in a)
HIDDEN, STEPS, MOST = int(options.get("hidden", 32)), int(options.get("steps", 9000)), 64
SOURCES = {1: "table", 2: "encoder", 4: "memory"}
torch.set_num_threads(16)


def load(prefix):
    meta = json.loads(Path(f"{prefix}.json").read_text())
    parts = lambda name, dtype: [np.fromfile(f"{prefix}.{i}.{name}", dtype) for i in range(meta["shards"])]
    counts = np.concatenate(parts("counts", np.uint8)).astype(int)
    where = np.arange(MOST)[None] < counts[:, None]
    out = {"groups": meta["groups"], "group": torch.from_numpy(np.concatenate(parts("group", np.uint8)).astype(np.int64)), "weight": torch.from_numpy(np.concatenate(parts("weight", np.float32))), "there": torch.from_numpy(where)}
    for name, dtype, width in [("rows", np.float32, meta["width"]), ("near", np.uint8, 0), ("from", np.uint8, 0), ("at", np.float32, 2)]:
        flat = np.concatenate(parts(name, dtype))
        full = np.zeros((len(counts), MOST) + ((width,) if width else ()), dtype)
        full[where] = flat.reshape(-1, width) if width else flat
        out[name] = torch.from_numpy(full)
    out["text"] = [line for i in range(meta["shards"]) for line in Path(f"{prefix}.{i}.text").read_text().split("\n")]
    return out


def join(sets):
    """Several sets as one, with their groups matched by name."""
    names = list(dict.fromkeys(name for d in sets for name in d["groups"]))
    for d in sets:
        d["group"] = torch.tensor([names.index(name) for name in d["groups"]])[d["group"]]
    return {"groups": names, "text": sum((d["text"] for d in sets), [])} | {k: torch.cat([d[k] for d in sets]) for k in ("group", "weight", "there", "rows", "near", "from", "at")}


def scores(p, d):
    x = d["rows"]
    s = x @ p["skip"] + F.relu(x @ p["up"].T + p["bias"]) @ p["down"]
    return s.masked_fill(~d["there"], -1e9)


def together(d):
    """Which candidates are within 25 km of each other: about the distance at which an answer still counts as right."""
    if "together" not in d:
        lat, lng = torch.deg2rad(d["at"]).unbind(2)
        a, b = lat[:, :, None], lat[:, None]
        near = torch.sin((a - b) / 2) ** 2 + torch.cos(a) * torch.cos(b) * torch.sin((lng[:, :, None] - lng[:, None]) / 2) ** 2
        d["together"] = (12742 * torch.asin(near.clamp(0, 1).sqrt()) <= 25) & d["there"][:, None]
    return d["together"]


def choose(p, d, how="group"):
    """For each search: how far the best candidate beats "none", whether it's right, and which one it is."""
    s = scores(p, d)
    if how == "alone":
        best, at = s.max(1)
    else:
        # Candidates near each other share what they have. The best of the best group is the answer.
        mass = s[:, None].masked_fill(~together(d), -1e9).logsumexp(2)
        best, at = (mass + 1e-3 * s).masked_fill(~d["there"], -1e9).max(1)
        if how == "share":
            every = torch.cat([p["none"].expand(len(s), 1), s], 1).logsumexp(1)
            best = best - every + p["none"]
    return best - p["none"], d["near"].gather(1, at[:, None])[:, 0] == 1, at


UNREAL = ("fake", "nonsense")


def report(p, d, title, details=True, how="group", cutoff=None):
    with torch.no_grad():
        sure, right, at = choose(p, d, how)
    g, names = d["group"], d["groups"]
    if "fake" in names:
        fakes = sure[g == names.index("fake")].sort(descending=True).values
        cutoff = fakes[int(len(fakes) * 0.05)]
    elif cutoff is None:
        cutoff = -1e9
    lines, mean = [], []
    for i, name in enumerate(names):
        of = g == i
        if name in UNREAL or name.startswith("no: "):
            lines.append(f"{name:28} answered {(sure > cutoff)[of].float().mean() * 100:5.1f}")
            continue
        found, first, kept = (((t[of].float() * d["weight"][of]).sum() / d["weight"][of].sum() * 100).item() for t in ((d["near"] == 1).any(1), right, right & (sure > cutoff)))
        if name not in ("messy", "long", "area", "odd name", "word", "noisy"):
            mean.append(kept)
        lines.append(f"{name:28} found {found:5.1f} first {first:5.1f} kept {kept:5.1f}")
    real = torch.tensor([not name.startswith("no: ") for name in names])[g]
    if not real.all():
        lines.append(f"{'all non-places':28} answered {(sure > cutoff)[~real].float().mean() * 100:5.1f}")
        lines.append(f"{'all real places':28} found {(right & (sure > cutoff))[real].float().mean() * 100:5.1f}")
    if ("blanks" in title or "more" in title) and details:  # the tuning halves, which may be listed
        lines += [f"  {'answered' if not real[i] else 'missed  '} {name}: {d['text'][i]!r} by {sure[i] - cutoff:.1f}" for i in range(len(g)) if (sure[i] > cutoff) != (real[i] and right[i]) for name in [names[g[i]]]]
    print(f"{title}: mean {sum(mean) / len(mean):.2f}", *(lines if details else []), sep="\n   ")
    # Which part put forward the winning candidate, among right answers.
    won = d["from"].gather(1, at[:, None])[:, 0][right]
    if details:
        print("   won by", ", ".join(f"{'+'.join(SOURCES[b] for b in SOURCES if k & b) or 'spelling'} {(won == k).float().mean() * 100:.1f}%" for k in won.unique().tolist()))
    return sum(mean) / len(mean), cutoff


def fit(d, rows, hidden=HIDDEN, steps=STEPS, seed=0):
    torch.manual_seed(seed)
    n = d["rows"].shape[2]
    spread = d["rows"][d["there"]].std(0).clamp(min=1e-3)
    p = {"skip": torch.zeros(n), "up": torch.randn(hidden, n) / spread * 0.3, "bias": torch.randn(hidden) * 0.3, "down": torch.zeros(hidden), "none": torch.zeros(())}
    p["skip"][0] = 1.0
    for t in p.values():
        t.requires_grad_()
    unreal = torch.isin(d["group"], torch.tensor([d["groups"].index(u) for u in UNREAL if u in d["groups"]]))
    weight = 1 / torch.bincount(d["group"], minlength=len(d["groups"])).float()[d["group"]]
    weight[d["group"] == d["groups"].index("fake")] *= 6  # an answer only counts if it beats all but 5% of the invented names
    weight[d["group"] == d["groups"].index("nonsense")] *= 2
    rows = rows[((d["near"] == 1).any(1) | unreal)[rows]]
    optimiser = torch.optim.AdamW(p.values(), lr=0.01, weight_decay=1e-3)
    schedule = torch.optim.lr_scheduler.CosineAnnealingLR(optimiser, steps)
    for _ in range(steps):
        some = rows[torch.multinomial(weight[rows], 768, replacement=True)]
        batch = {k: d[k][some] for k in ("rows", "there", "near")}
        every = torch.cat([p["none"].expand(len(some), 1), scores(p, batch)], 1)
        wanted = torch.cat([unreal[some][:, None], (batch["near"] == 1) & ~unreal[some][:, None]], 1)
        loss = (every.logsumexp(1) - every.masked_fill(~wanted, -1e9).logsumexp(1)).mean()
        optimiser.zero_grad()
        loss.backward()
        optimiser.step()
        schedule.step()
    return {k: v.detach() for k, v in p.items()}, loss.item()


if __name__ == "__main__":
    d = join([load(prefix) for prefix in args[0].split(",")])
    held = torch.arange(len(d["group"])) % 10 == 9
    others = {k: load(options[k]) for k in ("dev", "real", "blanks", "more") if k in options}
    p, loss = fit(d, (~held).nonzero()[:, 0])
    some = {k: v[held] if torch.is_tensor(v) else v for k, v in d.items()}
    report(p, some, f"unseen tenth, loss {loss:.3f}")
    for how in ("group", "alone", "share"):
        cutoff = None
        for name, o in others.items():
            _, used = report(p, o, f"{name} {how}", how == "group", how, cutoff if name in ("blanks", "more") else None)
            cutoff = used if name == "dev" else cutoff
    tidy = lambda t: json.loads(json.dumps(t.tolist()), parse_float=lambda v: round(float(v), 4))
    Path(args[1]).write_text(json.dumps({k: tidy(v) for k, v in p.items()}, separators=(",", ":")))
