"""python finish.py <run> <final name>   ->   data/weights/<final name>.pt, .weights and .json

Takes the last weights or their average, whichever reads better on half A, then scores that one on half B, codes it as
the package does, and puts the files in place under their final names only when they're complete."""
import json
import os
import subprocess
import sys
from types import SimpleNamespace

import brotli
import torch

import model as M
import train as T
from data import WORK
from flat import Flat

run, final = sys.argv[1:3]
out = WORK.parents[2] / "data/weights"
out.mkdir(parents=True, exist_ok=True)
world = T.World()
halves = {h: T.Validation(world, h) for h in "ab"}


def score(name, half):
    saved = torch.load(WORK / f"{name}.pt", map_location=T.DEVICE)
    c = SimpleNamespace(**{**T.CONFIG, **saved["config"]})
    net = M.Matcher(c, world.countries).to(T.DEVICE)
    net.load_state_dict(saved["net"])
    Flat(net, T.kind).lend(c.coarse, torch.float32)
    return halves[half].run(net, world)


on_a = {name: score(name, "a") for name in (run, f"{run}.average")}
best = max(on_a, key=lambda name: on_a[name]["mean"]["read"])
print("chosen:", best, "and on half B:", flush=True)
on_b = score(best, "b")
subprocess.run([sys.executable, "export.py", best, str(WORK / f"{final}.weights")], check=True)
coded = (WORK / f"{final}.weights").read_bytes()
saved = torch.load(WORK / f"{best}.pt", map_location="cpu")
about = {"run": best, "steps": saved["step"], "KB after brotli": round(len(brotli.compress(coded, quality=11, lgwin=24)) / 1000), "half A": on_a[best], "half B": on_b, "config": saved["config"]}
(out / f"{final}.json").write_text(json.dumps(about, indent=1))
for suffix, write in ((".weights", lambda p: p.write_bytes(coded)), (".pt", lambda p: torch.save(saved, p))):
    part = out / f".{final}{suffix}.part"
    write(part)
    os.replace(part, out / f"{final}{suffix}")
pair = lambda s, k, c: "/".join(f"{x:.1f}" for x in s[k][c])
for half, s in (("A", on_a[best]), ("B", on_b)):
    print("FINAL", final, about["KB after brotli"], "KB", f"half {half} read {s['mean']['read']:.2f} kept {s['mean']['kept']:.2f} found {s['mean']['found']:.2f}", *(f"{k} {pair(s, k, 'read')} found {pair(s, k, 'found')};" for k in ("latin", "other", "typo", "known latin", "known other", "hinted", "messy", "long")), "without a guess:", *(f"{k} {pair(s, k, 'unguessed')}" for k in ("latin", "other")), flush=True)
