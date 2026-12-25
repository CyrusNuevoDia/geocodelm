"""Dump a trained model as float32 plus a JSON description, for the build to quantise.  python export.py MODEL.pt OUT_PREFIX"""
import json, sys, numpy as np, torch
m = torch.load(sys.argv[1], map_location="cpu", weights_only=False)
order = [k for k in m["state"]]
flat = np.concatenate([m["state"][k].float().numpy().ravel() for k in order])
flat.astype("<f4").tofile(sys.argv[2] + ".f32")
json.dump({"tensors": [[k, list(m["state"][k].shape)] for k in order], **{k: m[k] for k in ("vocab", "readings", "hidden", "embed", "frames")}}, open(sys.argv[2] + ".json", "w"), ensure_ascii=False)
