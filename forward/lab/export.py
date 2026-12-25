"""python train/export.py <name> [out.bin]   ->   weights as the runtime reads them

One JSON line (config, vocabulary, and the length and step of every tensor), then one signed byte per weight.
Brotli squeezes the bytes to within a few percent of their entropy. The order is the one engine.c takes them in.
"""
import json
import sys

import numpy as np
import torch

from data import VOCABULARY, WORK

name = sys.argv[1]
saved = torch.load(WORK / f"{name}.pt", map_location="cpu")
net, c = saved["net"], saved["config"]
out = sys.argv[2] if len(sys.argv) > 2 else WORK / f"{name}.weights"
coarse = c["coarse"] or 0.1
sections, body = [], []


def put(tensor, step, *shape):
    """The engine keeps a tensor given with its shape as whole numbers, and turns the others into floats."""
    q = (tensor.flatten() / step).round().numpy()
    assert np.abs(q).max() <= 127, "a weight is too large for one byte"
    sections[-1][1].append([len(q), float(step), *shape])
    body.append(q.astype(np.int8).tobytes())


def fine(key):
    t = net[key].float()
    put(t, max(float(t.abs().max()), 1e-6) / 127)


def matrix(key, sideways=True, whole=False):
    """`sideways` stores input×output, which is how the engine multiplies."""
    t = net[f"{key}.weight"].float()
    step = max(float(t.pow(2).mean().sqrt()) * coarse, float(t.abs().max()) / 127)
    put(t.T.contiguous() if sideways else t, step, *(t.T.shape if whole else ()))


def linear(key, whole=True):
    matrix(key, whole=whole)
    fine(f"{key}.bias")


def norm(key):
    fine(f"{key}.weight"), fine(f"{key}.bias")


def feed(key):
    norm(f"{key}.norm"), linear(f"{key}.up"), linear(f"{key}.down")


def section(title):
    sections.append([title, []])


section("letters")
matrix("letters", sideways=False)
section("query")
linear("query.up"), fine("query.position")
for i, kind in enumerate(c["blocks"]):
    b = f"query.blocks.{i}"
    if kind == "c":
        fine(f"{b}.depth")
    else:
        norm(f"{b}.norm"), linear(f"{b}.qkv"), linear(f"{b}.out")
    feed(f"{b}.feed")
norm("query.norm"), linear("query.focus", False), linear("query.out"), linear("query.none", False)
section("trigrams")
linear("places.up", False), linear("places.down", False)
section("regions")
linear("places.region", False)
section("countries")
matrix("places.country", sideways=False)
section("gate")
fine("places.gate")
section("prior")
fine("places.prior")
section("lift")
fine("reader.lift")
section("reader")
linear("reader.name"), linear("reader.region"), matrix("reader.country", sideways=False), fine("reader.population"), fine("reader.position"), fine("reader.trust")
for i in range(c["pair_blocks"]):
    b = f"reader.blocks.{i}"
    linear(f"{b}.memory"), norm(f"{b}.norm"), linear(f"{b}.qkv"), linear(f"{b}.out"), fine(f"{b}.match"), feed(f"{b}.feed")
norm("reader.norm"), linear("reader.out", False)

keep = ("d", "wide", "heads", "blocks", "char", "trigram", "D", "pair", "pair_wide", "pair_heads", "pair_blocks")
header = {**{k: c[k] for k in keep}, "scale": float(net["places.scale"].exp()), "vocabulary": "".join(VOCABULARY), "sections": sections}
with open(out, "wb") as f:
    f.write(json.dumps(header, ensure_ascii=False, separators=(",", ":")).encode() + b"\n" + b"".join(body))
print(out, sum(len(b) for b in body), "weights")
