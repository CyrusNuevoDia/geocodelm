"""python score.py <name>...   ->   the yardstick (half A) for saved weights, rounded as they were trained"""
import json
import sys
from types import SimpleNamespace

import torch

import model as M
import train as T
from data import WORK
from flat import Flat

world = T.World()
validation = T.Validation(world)
for name in sys.argv[1:]:
    saved = torch.load(WORK / f"{name}.pt", map_location=T.DEVICE)
    c = SimpleNamespace(**{**T.CONFIG, **saved["config"]})
    net = M.Matcher(c, world.countries).to(T.DEVICE)
    net.load_state_dict(saved["net"])
    flat = Flat(net, T.kind)
    flat.lend(c.coarse, torch.float32)
    print(name, flush=True)
    scored = {"last": validation.run(net, world), "kilobytes": flat.kilobytes(c.coarse or 0.1), "config": vars(c)}
    torch.save(validation.outcome, WORK / f"{name}.rows.pt")
    print("    kilobytes", round(scored["kilobytes"]), flush=True)
    (WORK / f"{name}.score.json").write_text(json.dumps(scored, indent=1))
