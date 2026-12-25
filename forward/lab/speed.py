"""python speed.py   ->   milliseconds and dollars per 10,000 steps of several settings on this machine's GPU"""
import functools
import sys
import time

import torch

import train as T

RATE = {"A10": 0.99, "L40S": 1.99, "A100": 2.19, "H100": 4.29, "B200": 7.49}
REST = 4 * 0.0473 + 24 * 0.008
T.World, T.table = functools.cache(T.World), functools.cache(T.table)
gpu = torch.cuda.get_device_name()
rate = next(v for k, v in RATE.items() if k in gpu) + REST
BASE = ["benchmark=1", "rerank_from=0", "coarse=0.35", "coarse_from=0", "minutes=2.5"]
for line in sys.argv[1:]:
    marks = []
    real_print = print
    T.print = lambda *a, **k: marks.append(time.time()) if a and isinstance(a[0], int) else None
    steps = 400 if "compile=1" in line else 250
    torch.cuda.reset_peak_memory_stats()
    try:
        T.main([*BASE, f"steps={steps}", *line.split()])
    except Exception as error:
        real_print("SPEED", gpu, line, "failed:", str(error)[:300].replace("\n", " "), flush=True)
        torch.cuda.empty_cache()
        continue
    if len(marks) < 3:
        real_print("SPEED", gpu, line, "too few marks", len(marks), flush=True)
        continue
    ms = (marks[-1] - marks[-4 if len(marks) > 4 else 1]) / (50 * (3 if len(marks) > 4 else len(marks) - 2)) * 1000
    real_print("SPEED", gpu, "|", line, "|", f"{ms:.1f} ms/step ${rate * ms * 10000 / 3.6e6:.3f} per 10k steps, {torch.cuda.max_memory_allocated() / 1e9:.1f} GB, first 50 steps {marks[0]:.0f}", flush=True)
