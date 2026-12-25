"""Token arrays written by prep.ts, plus the benchmark's sampling weights."""
import json
from pathlib import Path

import numpy as np
import torch

WORK = Path(__file__).resolve().parent / "work"
MAX = 64
NAME, LATIN, OTHER, TYPO, FAKE, FAKE_OTHER, CODE, HINTED, MESSY, LONG, ROMAN, VARIANT, MADE = range(13)
VOCABULARY = json.loads((WORK / "vocabulary.json").read_text())
VOCAB = len(VOCABULARY) + 2


def read(name, dtype):
    return np.fromfile(WORK / f"{name}.bin", dtype=dtype)


def table(split, *columns):
    tokens = torch.from_numpy(read(f"{split}.tokens", np.uint16).reshape(-1, MAX).astype(np.int16))
    return tokens, *(torch.from_numpy(read(f"{split}.{c}", t)) for c, t in columns)


def inclusion(population, drawn=500):
    """Chance that each item lands in a population-weighted draw of `drawn` without replacement."""
    w = population.double() + 1
    low, high = 0.0, 1.0
    while (1 - torch.exp(-w * high)).sum() < drawn:
        high *= 2
    for _ in range(80):
        mid = (low + high) / 2
        low, high = (mid, high) if (1 - torch.exp(-w * mid)).sum() < drawn else (low, mid)
    return (1 - torch.exp(-w * high)).float()


def distance_km(lat1, lng1, lat2, lng2):
    lat1, lng1, lat2, lng2 = (torch.deg2rad(x.double()) for x in (lat1, lng1, lat2, lng2))
    a = torch.sin((lat2 - lat1) / 2) ** 2 + torch.cos(lat1) * torch.cos(lat2) * torch.sin((lng2 - lng1) / 2) ** 2
    return 12742 * torch.asin(torch.sqrt(a.clamp(0, 1)))
