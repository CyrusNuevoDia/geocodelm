"""../../contenders/neural/.venv/bin/python size.py [checkpoint] [coarse...]

What the query encoder costs to ship: one byte per weight, in steps of `coarse` times each tensor's RMS, squeezed by brotli as
bench/score.ts counts it. Without a checkpoint it measures pretrained Ettin on the cut vocabulary.
"""
import subprocess
import sys

import numpy as np
import torch

import net as N
from net import HERE, WORK

BROTLI = 'const z=require("node:zlib"),b=require("node:fs").readFileSync(0);process.stdout.write(String(z.brotliCompressSync(b).length))'


def brotli(raw):
    return int(subprocess.run(["node", "-e", BROTLI], input=raw, capture_output=True, check=True).stdout)


def bytes_of(tensor, coarse):
    t = tensor.float()
    step = float(t.pow(2).mean().sqrt()) * coarse if t.dim() > 1 else float(t.abs().max()) / 127
    step = max(step, float(t.abs().max()) / 127, 1e-9)
    return (t.T if t.dim() > 1 else t).contiguous().flatten().div(step).round().numpy().astype(np.int8).tobytes()


def entropy(raw):
    p = np.bincount(np.frombuffer(raw, np.uint8)) / len(raw)
    p = p[p > 0]
    return -(p * np.log2(p)).sum()


def vocabulary_bytes():
    """Piece i is the pair (a, b), in merge order. Low and high bytes apart squeeze best."""
    pairs = np.array(N.vocabulary()["merges"], np.uint16)
    return b"".join(x.astype(np.uint8).tobytes() for x in (pairs[:, 0] & 255, pairs[:, 0] >> 8, pairs[:, 1] & 255, pairs[:, 1] >> 8))


def main():
    names = [a for a in sys.argv[1:] if not a.replace(".", "").isdigit()]
    coarses = [float(a) for a in sys.argv[1:] if a.replace(".", "").isdigit()] or [0.3]
    if names:
        state = torch.load(WORK / f"{names[0]}.pt", map_location="cpu", weights_only=True)["net"]
    else:
        cut = N.vocabulary()
        body = N.Ettin(len(cut["pieces"]) + N.FIRST)
        body.load_pretrained(cut["old"])
        state = {f"query.body.{k}": v for k, v in body.state_dict().items()}
    groups = {"pieces": [], "network": [], "query": [], "letters": [], "places": []}
    for k, v in state.items():
        if k.endswith(".letters.weight"):
            continue  # the same table as letters.weight
        groups["pieces" if "pieces" in k else "network" if "query.body" in k else k.split(".")[0]].append(v)
    print(f"merges {brotli(vocabulary_bytes()) / 1000:.1f} KB")
    for coarse in coarses:
        total = 0
        for name, tensors in groups.items():
            if not tensors:
                continue
            raw = b"".join(bytes_of(t, coarse) for t in tensors)
            size = brotli(raw)
            total += size
            print(f"coarse {coarse} {name:8} {len(raw):8} weights {size / 1000:7.1f} KB  {8 * size / len(raw):.2f} bits each, entropy {entropy(raw):.2f}")
        print(f"coarse {coarse} total {total / 1000:.1f} KB")


if __name__ == "__main__":
    main()
