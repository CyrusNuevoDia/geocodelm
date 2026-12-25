"""python train/plan.py <name> [key=value...]   ->   work/<name>.pt

An untrained model of the shape train.py would make, to check its size and speed in a package before spending GPU time.
"""
import sys

import numpy as np
import torch

import model as M
from data import WORK, table
from train import config

c = config(sys.argv[2:])
_, country = table("places", ("country", np.int32))
net = M.Matcher(c, int(country.max()) + 1)
torch.save({"net": net.state_dict(), "config": vars(c)}, WORK / f"{sys.argv[1]}.pt")
print(sum(p.numel() for p in net.parameters()), "weights")
