"""python race.py [key=value...]   Milliseconds per real training step, before and now, in turns of 16 steps on the same batches, from work/a2.pt.

Taking turns shares out whatever else the machine is doing. Nothing waits for the GPU inside a turn, only at its ends.
"""
import sys
import time

import torch

from data import WORK

HERE, TURN = WORK.parent, 16


def loop(folder, arguments):
    """The training loop of that folder's train.py as a generator that pauses every TURN steps."""
    for name in ("data", "model", "muon", "flat"):
        sys.modules.pop(name, None)
    sys.path[0] = str(HERE / folder)
    source = (HERE / folder / "train.py").read_text()
    for old, new in (("validation = Validation(world)", ""), ("        step += 1\n", f"        step += 1\n        if step % {TURN} == 0:\n            yield tokens.shape\n")):
        assert source.count(old) == 1
        source = source.replace(old, new)
    space = {"__name__": "race"}
    exec(compile(source, "train.py", "exec"), space)
    sys.argv = ["train.py", "start=a2", "steps=100000", "minutes=600", *arguments]
    turns = space["main"]()
    next(turns)  # also loads everything and warms up
    return turns


if __name__ == "__main__":
    arguments = sys.argv[1:]
    for title, extra in (("reader on", "rerank_from=0"), ("reader off", "rerank_from=1")):
        sides = {}
        for name, folder in (("before", "before"), ("now", "")):
            turns = loop(folder, [*arguments, extra])
            sides[name] = [turns, torch.get_rng_state(), torch.mps.get_rng_state(), []]
        for turn in range(5):
            for name, side in sides.items():
                torch.set_rng_state(side[1])
                torch.mps.set_rng_state(side[2])
                torch.mps.synchronize()
                began = time.perf_counter()
                next(side[0])
                torch.mps.synchronize()
                side[3].append(1000 * (time.perf_counter() - began) / TURN)
                side[1:3] = torch.get_rng_state(), torch.mps.get_rng_state()
        for name, (*_, times) in sides.items():
            print(f"{title:10} {name:7} {sum(times) / len(times):6.1f} ms per step   turns: " + " ".join(f"{t:.0f}" for t in times), flush=True)
