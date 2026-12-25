"""Muon: momentum whose update has every singular value pushed towards 1. Matrices of one shape are updated together."""
import torch


def orthogonalise(g, steps=5):
    x = g
    flip = x.shape[-2] < x.shape[-1]
    if flip:
        x = x.mT
    x = x / (x.norm(dim=(-2, -1), keepdim=True) + 1e-7)
    for _ in range(steps):
        y = x.mT @ x
        x = 3.4445 * x - 4.7750 * (x @ y) + 2.0315 * (x @ (y @ y))
    return x.mT if flip else x


class Muon(torch.optim.Optimizer):
    def __init__(self, params, lr=0.02, momentum=0.95, weight_decay=0.0):
        super().__init__(params, dict(lr=lr, momentum=momentum, weight_decay=weight_decay))

    @torch.no_grad()
    def step(self):
        for group in self.param_groups:
            shapes = {}
            for p in group["params"]:
                if p.grad is not None:
                    shapes.setdefault(p.shape, []).append(p)
            for shape, ps in shapes.items():
                buffers = []
                for p in ps:
                    s = self.state[p]
                    if "m" not in s:
                        s["m"] = torch.zeros_like(p)
                    s["m"].mul_(group["momentum"]).add_(p.grad)
                    buffers.append(p.grad + group["momentum"] * s["m"])
                update = orthogonalise(torch.stack(buffers)) * max(1, shape[0] / shape[1]) ** 0.5
                for p, u in zip(ps, update):
                    p.mul_(1 - group["lr"] * group["weight_decay"]).sub_(u, alpha=group["lr"])
