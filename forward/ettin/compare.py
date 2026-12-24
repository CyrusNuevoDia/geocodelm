"""../../contenders/neural/.venv/bin/python compare.py [device=cpu] <checkpoint>...

Where each encoder wins: unseen names by script, and by how many pieces Ettin's vocabulary breaks them into. Every row counts once.
"""
import sys
import unicodedata

import numpy as np
import torch

import fit
from fit import base

ROWS = 6000


def script(text):
    first = next((c for c in text if c.isalpha()), "a")
    return unicodedata.name(first, "OTHER").split()[0].split("-")[0]


@torch.no_grad()
def hits(name, world, rows):
    net, c = fit.load(name, world)
    net.eval()
    bank, prior, *_ = base.encode_places(net, world)
    split = fit.Rows("validation", c, world)
    top = torch.cat([(net.query(split.read(r, world.device))[0] @ bank.T * net.places.scale.exp() + prior).topk(32).indices.cpu() for r in rows.split(256)])
    near = world.near(split.place[rows], top)
    return torch.stack([near[:, 0], near.any(1)], 1).numpy()


def main():
    device = next((a.split("=")[1] for a in sys.argv[1:] if "=" in a), "cpu")
    names = [a for a in sys.argv[1:] if "=" not in a]
    base.DEVICE = device
    world = base.World(device)
    kind = torch.from_numpy(fit.data.read("validation.kind", np.int32))
    texts = (fit.data.WORK / "validation.txt").read_text(encoding="utf8").split("\n")
    pieces = (np.fromfile(fit.WORK / "validation.pieces.bin", np.int16).reshape(len(texts), -1) > 0).sum(1) - 2
    g = torch.Generator().manual_seed(3)
    pick = lambda k: (lambda i: i[torch.randperm(len(i), generator=g)[:ROWS]])((kind == k).nonzero().squeeze(1))
    rows = torch.cat([pick(k) for k in (fit.data.LATIN, fit.data.OTHER, fit.data.TYPO)])
    found = {n: hits(n, world, rows) for n in names}
    label = np.array([script(texts[i]) if kind[i] == fit.data.OTHER else "latin" if kind[i] == fit.data.LATIN else "typo" for i in rows])
    size = pieces[rows.numpy()]
    groups = {f"{l} {a}-{b} pieces": (label == l) & (size >= a) & (size <= b) for l in ("latin", "typo") for a, b in ((1, 2), (3, 4), (5, 6), (7, 99))}
    scripts, counts = np.unique(label, return_counts=True)
    groups |= {s: label == s for s in scripts[np.argsort(-counts)] if (label == s).sum() >= 100 and s not in ("latin", "typo")}
    print(f"{'@1 / @32':22} rows  " + "  ".join(f"{n:>13}" for n in names) + ("   either@1" if len(names) > 1 else ""))
    for g_, mask in groups.items():
        cells = "  ".join(f"{100 * found[n][mask, 0].mean():5.1f} / {100 * found[n][mask, 1].mean():5.1f}" for n in names)
        either = f"   {100 * np.max([found[n][mask, 0] for n in names], 0).mean():5.1f}" if len(names) > 1 else ""
        print(f"{g_:22} {mask.sum():5} {cells}{either}")


if __name__ == "__main__":
    main()
