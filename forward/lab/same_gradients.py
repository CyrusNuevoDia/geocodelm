"""python same_gradients.py [key=value...]   One real training step from work/a2.pt, before and now: do the losses and gradients agree?

The yardstick is the old code in float32. The old code in float16 shows how much rounding alone moves the gradients.
"""
import sys

import torch

from data import WORK

HERE = WORK.parent
RUNS = {"before, float32": ("before", "enabled=False", ""), "before": ("before", "dtype=torch.float16", ""), "now": ("", "dtype=torch.float16", "")}


def step(folder, precision, extra):
    for name in ("data", "model", "muon", "flat"):
        sys.modules.pop(name, None)
    sys.path[0] = str(HERE / folder)
    source = (HERE / folder / "train.py").read_text().replace("validation = Validation(world)", "").replace("dtype=torch.float16", precision)
    stop = "        nn.utils.clip_grad_norm_" if folder else "        flat.clip("
    grads = "{k: p.grad for k, p in net.named_parameters() if p.grad is not None}" if folder else "{k: flat.whole.grad[s] for k, (s, _) in flat.keys.items()}"
    assert source.count(stop) == 1
    source = source.replace(stop, "        return out.update(grads=GRADS, dual=dual.item(), read=reading.item())\n".replace("GRADS", grads) + stop)
    out = {}
    sys.argv = [a for a in ("train.py", "start=a2", "rerank_from=0", "pairs=256", "fakes=128", "drop=0", *sys.argv[1:], extra) if a]
    arguments, printed = sys.argv, print
    exec(compile(source, "train.py", "exec"), {"__name__": "__main__", "out": out, "print": lambda *a, **k: None})
    sys.argv = arguments[: len(arguments) - bool(extra)]
    return out["dual"], out["read"], out["grads"]


if __name__ == "__main__":
    truth = base = None
    for name, run in RUNS.items():
        keep = list(sys.argv)
        dual, read, grads = step(*run)
        sys.argv = keep
        truth = truth or grads
        parts = {part: torch.cat([grads[k].float().flatten() for k in truth if k.startswith(part)]) for part in ("letters", "query", "places", "reader")}
        base = base or parts
        print(f"{name:16} dual {dual:.5f} read {read:.5f}   cosine to float32: " + "  ".join(f"{k} {torch.cosine_similarity(base[k], g, 0).item():.6f}" for k, g in parts.items()), flush=True)
