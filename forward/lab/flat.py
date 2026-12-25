"""All weights in one float32 tensor. On this machine the CPU time to issue a GPU call costs more than most calls, and one
tensor turns the per-weight work (rounding, casts to float16, clipping, both optimisers) from thousands of calls into tens."""
import math

import torch

import model as M


class Rounded(torch.autograd.Function):
    """Rounds each weight to a multiple of its own step, where it has one. The gradient passes straight through."""

    @staticmethod
    def forward(ctx, w, step):
        return torch.where(step > 0, (w / step).round() * step, w)

    @staticmethod
    def backward(ctx, g):
        return g, None


class Flat:
    """Takes the weights away from `net`. `lend` hands it this step's copies, and their gradients come back as one tensor.

    kind(name, weight) names the optimiser region a weight belongs to. Each region is one run of the tensor, and in it matrices
    of one shape, or its transpose, sit side by side."""

    def __init__(self, net, kind):
        keys = {k: id(p) for k, p in net.state_dict(keep_vars=True).items()}
        found = [(module, name, p) for module in net.modules() for name, p in module._parameters.items() if p is not None]
        names = {id(p): name for name, p in net.named_parameters()}
        found = list({id(p): (kind(names[id(p)], p), sorted(p.shape, reverse=True), p.dim() == 2 and p.shape[0] < p.shape[1], module, name, p) for module, name, p in found}.values())
        found.sort(key=lambda x: x[:3])
        self.net, self.owners, self.regions, self.matrices, at, places = net, [], {}, [], 0, {}
        for region, _, _, module, name, p in found:
            end = at + p.numel()
            self.owners.append((module, name, p.shape))
            self.regions[region] = slice(self.regions.get(region, slice(at, 0)).start, end)
            places[id(p)] = slice(at, end), p.shape
            if name == "weight" and isinstance(module, (M.Linear, M.Table)):
                self.matrices.append(slice(at, end))
            del module._parameters[name]
            at = end
        self.whole = torch.cat([p.detach().flatten() for *_, p in found]).requires_grad_()
        self.keys = {k: places[i] for k, i in keys.items()}
        self.sizes = [math.prod(shape) for *_, shape in self.owners]
        # The two vectors a search compares, and the softmax scale, need more digits than 16 bits hold: the scale is about 1,600.
        precise = {*net.places.modules(), net.query.letters, net.query.up, net.query.norm, net.query.focus, net.query.out, net.query.none}
        self.precise = [module in precise or name == "position" and module is net.query for module, name, _ in self.owners]
        self.step, self.age = None, 0

    def lend(self, coarse=0.0, dtype=torch.float32, weights=None):
        """`weights` stands in for the trained ones, to score an average of them."""
        w = self.whole if weights is None else weights
        if coarse:
            if self.age % 16 == 0 or weights is not None:  # weights change little in 16 steps, so neither do the rounding steps
                self.step = torch.zeros_like(w)
                for s in self.matrices:
                    self.step[s] = w.detach()[s].square().mean().sqrt() * coarse
            self.age += 1
            w = Rounded.apply(w, self.step)
        for (module, name, shape), exact, x, short in zip(self.owners, self.precise, w.split(self.sizes), w.to(dtype).split(self.sizes)):
            module.__dict__[name] = (x if exact else short).view(shape)

    def clip(self, longest):
        g = self.whole.grad
        g.mul_((longest / (g.norm() + 1e-6)).clamp(max=1))

    def parameter(self, region):
        """A region as a parameter of its own, for an optimiser."""
        return torch.nn.Parameter(self.whole.detach()[self.regions[region]])

    def state(self, weights=None):
        return {k: (self.whole if weights is None else weights).detach()[s].view(shape).clone() for k, (s, shape) in self.keys.items()}

    def kilobytes(self, coarse):
        """What an ideal coder needs for the rounded matrices, plus a byte for every other weight."""
        w, bits, rounded = self.whole.detach().cpu(), 0.0, 0
        for s in self.matrices:
            x = (w[s] / (w[s].square().mean().sqrt() * coarse)).round().long()
            n = torch.bincount(x - x.min()).double()
            n = n[n > 0]
            bits -= float((n * (n / n.sum()).log2()).sum())
            rounded += len(x)
        return (bits / 8 + len(w) - rounded) / 1000


def orthogonalise(x, steps=5):
    """x: a stack of tall matrices. Each step is x ← x(3.4445 − 4.7750y + 2.0315y²) with y = xᵀx, so only two products are as tall as x."""
    x = x / (x.norm(dim=(-2, -1), keepdim=True) + 1e-7)
    for _ in range(steps):
        y = x.mT @ x
        x = torch.baddbmm(x, x, torch.baddbmm(y, y, y, beta=-4.7750, alpha=2.0315), beta=3.4445)
    return x


class Muon:
    """Momentum whose update has every singular value pushed towards 1, for the matrices of one region of a Flat."""

    def __init__(self, flat, region, momentum=0.95, decay=0.0):
        self.w, self.region, self.momentum, self.decay, self.flat = flat.whole.detach()[flat.regions[region]], flat.regions[region], momentum, decay, flat
        self.m, self.stacks = torch.zeros_like(self.w), {}
        at = 0
        for size, (module, name, shape) in zip(flat.sizes, flat.owners):
            if self.region.start <= at < self.region.stop:
                tall, wide = max(shape), min(shape)
                upright, flipped = self.stacks.setdefault((tall, wide), ([], []))
                (upright if shape[0] >= shape[1] else flipped).append(at - self.region.start)
            at += size

    @torch.no_grad()
    def step(self, lr):
        g = self.flat.whole.grad[self.region]
        self.m.mul_(self.momentum).add_(g)
        u = g.add_(self.m, alpha=self.momentum)
        self.w.mul_(1 - lr * self.decay)
        for (tall, wide), sides in self.stacks.items():
            # Each side is a run of equal matrices.
            runs = [(slice(at[0], at[0] + len(at) * tall * wide), (len(at), *shape)) for at, shape in zip(sides, ((tall, wide), (wide, tall))) if at]
            views = [x[s].view(shape) for x in (u, self.w) for s, shape in runs]
            grads, weights = views[: len(runs)], views[len(runs) :]
            stack = torch.cat([x if x.shape[1] == tall else x.mT for x in grads]) if tall != wide else grads[0]
            for x, w in zip(orthogonalise(stack).split([len(x) for x in grads]), weights):
                upright = w.shape[1] == tall
                w.sub_(x if upright else x.mT, alpha=lr * (tall / wide) ** 0.5 if upright else lr)
