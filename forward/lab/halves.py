"""Which half of the validation rows a search belongs to, by a hash of its letters.

The research loop scores on half A only. Half B is for an independent check, so nothing here reads it."""
import hashlib

import numpy as np
import torch


def in_half_a(tokens):
    """tokens: N×MAX int16, 0 for padding. The hash covers the ids of the search's letters, so one text always lands in one half."""
    rows = tokens.numpy().astype("<i2")
    lengths = (rows != 0).sum(1)
    return torch.tensor([hashlib.sha256(b"half:" + row[:n].tobytes()).digest()[0] < 128 for row, n in zip(rows, lengths)], dtype=torch.bool)
