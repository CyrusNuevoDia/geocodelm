"""python train/doubt.py <weights.pt> [<aliases prefix> <out.bin>]...

How sure the encoder is of each alias on its own: by how many nats the right place (or one within 25 km) beats both the best wrong
one and "not a place". Run train/aliases.ts first. build.ts then has the table store the aliases that it isn't sure of.
"""
import sys
import time
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import torch

LAB = Path(__file__).resolve().parent.parent.parent / "lab"
sys.path.insert(0, str(LAB))
import model as M
from train import CONFIG, World, encode_places, read_names

LONGEST, K = 40, 12
torch.set_float32_matmul_precision("high")
DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
saved = torch.load(sys.argv[1], map_location="cpu")
world = World(DEVICE)
net = M.Matcher(SimpleNamespace(**CONFIG | saved["config"]), world.countries).eval()
coarse = saved["config"]["coarse"] or 0.1
for name, w in saved["net"].items():  # rounded as export.py will
    if name.endswith("weight") and w.dim() == 2:
        step = max(float(w.square().mean().sqrt()) * coarse, float(w.abs().max()) / 127)
        saved["net"][name] = (w / step).round() * step
net.load_state_dict(saved["net"])
net.to(DEVICE)
lat, lng = (torch.deg2rad(x.float()).to(DEVICE) for x in (world.lat, world.lng))


@torch.no_grad()
def doubt(aliases, out):
    tokens = torch.from_numpy(np.fromfile(f"{aliases}.tokens.bin", np.uint16).reshape(-1, LONGEST).astype(np.int32))
    truth = world.seat[torch.from_numpy(np.fromfile(f"{aliases}.place.bin", np.int32)).long()]
    length = (tokens > 0).sum(1)
    sure = torch.full((len(tokens),), -99.0)
    began = time.time()
    order = torch.argsort(length)
    for rows in order[length[order] > 0].split(2048):
        some = tokens[rows][:, : -(-int(length[rows].max()) // 8) * 8].to(DEVICE)
        e, h, none = net.query(some)
        score, top = (e @ bank.T * scale + prior).topk(K)
        with torch.autocast(DEVICE, dtype=torch.bfloat16):
            logits = read_names(net, world, trigrams, regions, h, some, top, score).float()
        t = truth[rows].to(DEVICE)[:, None]
        a = torch.sin((lat[top] - lat[t]) / 2) ** 2 + torch.cos(lat[top]) * torch.cos(lat[t]) * torch.sin((lng[top] - lng[t]) / 2) ** 2
        near = 12742 * torch.asin(a.clamp(0, 1).sqrt()) <= 25
        right = logits.masked_fill(~near, -99).max(1).values
        wrong = torch.maximum(logits.masked_fill(near, -99).max(1).values, none.float())
        sure[rows] = (right - wrong).clamp(-99, 99).cpu()
    sure.numpy().astype(np.float32).tofile(out)
    print(f"{aliases}: {len(sure)} aliases in {time.time() - began:.0f} s, sure of {(sure > 0).float().mean() * 100:.1f}%, by 4 nats of {(sure > 4).float().mean() * 100:.1f}%", flush=True)


with torch.no_grad():
    bank, prior, trigrams, regions = encode_places(net, world)
    scale = net.places.scale.exp()
for pair in zip(sys.argv[2::2], sys.argv[3::2]):
    doubt(*pair)
