"""python same_losses.py <before|now> [key=value...]   A few training steps on the CPU in float32, printing every loss.

Run both sides: with drop=0 the same seed must give the same losses. No GPU, two threads.
"""
import sys

import torch

from data import WORK

if __name__ == "__main__":
    side, *arguments = sys.argv[1:]
    folder = WORK.parent / ("before" if side == "before" else "")
    sys.modules.pop("data")
    sys.path[0] = str(folder)
    torch.set_num_threads(2)
    source = (folder / "train.py").read_text()
    for old, new in {
        'DEVICE = "mps"': 'DEVICE = "cpu"',
        ".half()": ".float()",
        "with torch.autocast(DEVICE, dtype=torch.float16):": "if True:",
        "flat.lend(coarse)": "flat.lend(coarse, torch.float32)",
        "validation = Validation(world)": "",
        "        step += 1\n": '        step += 1\n        print(step, f"{dual.item():.5f}", f"{reading.item():.5f}" if reranking else "", flush=True)\n        if step == c.steps:\n            return\n',
    }.items():
        source = source.replace(old, new)
    sys.argv = ["train.py", "batch=96", "pairs=48", "fakes=16", "window=4096", "drop=0", "minutes=600", "checks=1", "steps=24", *arguments]
    exec(compile(source, "train.py", "exec"), {"__name__": "__main__"})
