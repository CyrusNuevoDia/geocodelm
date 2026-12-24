"""../../contenders/neural/.venv/bin/python parity.py [checkpoint]   ->   work/parity/ for parity.ts, which checks the browser code against PyTorch."""
import json
import sys

import numpy as np
import torch

import net as N
from net import HERE, WORK

folder = WORK / "parity"
folder.mkdir(exist_ok=True)
cut = N.vocabulary()
body = N.Ettin(len(cut["pieces"]) + N.FIRST).eval()
if len(sys.argv) > 1:
    state = torch.load(WORK / f"{sys.argv[1]}.pt", map_location="cpu", weights_only=True)["net"]
    body.load_state_dict({k.removeprefix("query.body."): v for k, v in state.items() if k.startswith("query.body.")})
else:
    body.load_pretrained(cut["old"])
np.array(cut["merges"], np.uint16).tofile(folder / "merges.bin")
body.pieces.weight.detach().numpy().tofile(folder / "pieces.bin")
order = [body.norm.weight]
for i, layer in enumerate(body.layers):
    order += ([layer.attn_norm.weight] if i else []) + [layer.qkv.weight.T, layer.out.weight.T, layer.mlp_norm.weight, layer.up.weight.T, layer.down.weight.T]
np.concatenate([t.detach().contiguous().numpy().ravel() for t in (*order, body.final.weight)]).tofile(folder / "network.bin")

tokens = np.fromfile(WORK / "validation.pieces.bin", np.int16).reshape(-1, 40)
rows = np.linspace(0, len(tokens) - 1, 200).astype(int)
with torch.no_grad():
    h = body(torch.from_numpy(tokens[rows].astype(np.int64)))
h.numpy().tofile(folder / "hidden.bin")
(folder / "rows.json").write_text(json.dumps(rows.tolist()))
