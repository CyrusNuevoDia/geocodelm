"""python profile_step.py [before|now] [key=value...]   Milliseconds in each part of a training step, starting from work/a2.pt.

The training loop runs as written, with a clock read at the anchors below. Each part ends by waiting for the GPU, so the
parts add up to more than a real step, where the CPU runs ahead (`race.py` times real steps). `host` is CPU time before
the wait. Batches differ in query length, so the numbers are medians per length, without each length's first step.
"""
import sys
import time
from collections import defaultdict
from pathlib import Path
from statistics import mean, median

HERE = Path(__file__).resolve().parent
which, *rest = sys.argv[1:] or ["now"]
sys.path.insert(0, str(HERE / "before" if which == "before" else HERE))
import torch  # noqa: E402


class Clock:
    def __init__(self):
        self.rows, self.now, self.steps, self.last = defaultdict(list), {}, 0, time.perf_counter()

    def __call__(self, name):
        a = time.perf_counter()
        torch.mps.synchronize()
        b = time.perf_counter()
        self.now[name] = 1000 * (b - self.last), 1000 * (a - self.last)
        self.last = time.perf_counter()

    def step(self, letters):
        self.rows[letters].append(self.now)
        self.now, self.steps = {}, self.steps + 1
        self.last = time.perf_counter()

    def report(self):
        lengths = sorted(self.rows)
        warm = {t: self.rows[t][1:] or self.rows[t] for t in lengths}
        share = [len(self.rows[t]) / self.steps for t in lengths]
        names = list(warm[lengths[0]][0])
        middle = lambda t, part: median(part(row) for row in warm[t])
        line = lambda name, of: print(f"{name:26}" + "".join(f"{middle(t, of):8.1f}" for t in lengths) + f"{sum(s * middle(t, of) for s, t in zip(share, lengths)):9.1f}", end="")
        print(f"{'letters in the query':26}" + "".join(f"{t:8}" for t in lengths) + "     mean     host")
        print(f"{'steps timed':26}" + "".join(f"{len(warm[t]):8}" for t in lengths))
        for name in names:
            line(name, lambda row: row[name][0])
            print(f"{sum(s * middle(t, lambda row: row[name][1]) for s, t in zip(share, lengths)):9.1f}")
        line("all", lambda row: sum(x for x, _ in row.values()))
        print(f"{sum(s * middle(t, lambda row: sum(x for _, x in row.values())) for s, t in zip(share, lengths)):9.1f}")
        print(f"{'first step at this length':26}" + "".join(f"{sum(x for x, _ in self.rows[t][0].values()):8.0f}" for t in lengths), flush=True)


# Anchor: the start of a line of the loop. The clock is read before it.
ANCHORS = {
    "tokens, truth = (x": "place bank",
    "real = c.batch": "sample and copy",
    "e, scale = vectors[:real]": "query encoder",
    "# Places outside `live`": "score all places",
    "near = (e @": "place encoder",
    "if reranking:\n            # Long": "dual loss",
    "for optimiser in (adam, muon):\n            optimiser.zero_grad": "reader",
    "nn.utils.clip_grad": "backward: query encoder",
    "for optimiser in (adam, muon):\n            optimiser.step()": "clip",
    "step += 1": "optimisers",
}
NOW = {"reader": "flat.whole.grad = None", "backward: query encoder": "flat.clip(1.0)", "clip": "for region, p in others.items():"}
HOOKS = """near.register_hook(lambda g: clock("backward: reader") if reranking else None)
        table_.register_hook(lambda g: clock("backward: scores, places"))
        vectors.register_hook(lambda g: clock("backward: trigrams"))
        """

if __name__ == "__main__":
    source = Path(sys.path[0], "train.py").read_text()
    for anchor, name in ANCHORS.items():
        anchor = NOW.get(name, anchor) if which != "before" else anchor
        assert source.count("        " + anchor) == 1, anchor
        source = source.replace("        " + anchor, f'        {HOOKS if name == "reader" else ""}clock("{name}")\n        {anchor}')
    source = source.replace("step += 1", "clock.step(tokens.shape[1])\n        if clock.steps == c.steps: return clock.report()\n        step += 1")
    source = source.replace("validation = Validation(world)", """for _ in range(3):
        torch.mps.synchronize(); at = time.perf_counter(); encode_places(net, world); torch.mps.synchronize()
        print(f"encoding every place: {1000 * (time.perf_counter() - at):.0f} ms, every 200 steps")
    clock.last = time.perf_counter()""")
    clock = Clock()
    sys.argv = ["train.py", "start=a2", "minutes=600", "checks=1", "out=profile", *rest]
    exec(compile(source, "train.py", "exec"), {"__name__": "__main__", "clock": clock})
