"""python train.py <size> <minutes> <out.npy> <cpu|mps> [start.npy]: learns the five scorers from work/records-<size>.npy. The loss is bits per decision, so it is file size."""
import os, sys, time
import numpy as np, torch
from codec import RECORD

H1, H2 = int(os.environ.get("H1", 32)), int(os.environ.get("H2", 16))
DENSE, SPOTS, NETS = 12, 32, 5
minutes, out, device = float(sys.argv[2]), sys.argv[3], sys.argv[4]
torch.set_num_threads(4)
torch.manual_seed(1)
records = np.load(f"work/records-{sys.argv[1]}.npy", mmap_mode="r")


class Scorers(torch.nn.Module):
    def __init__(self):
        super().__init__()
        p = lambda *shape, gain=1.0: torch.nn.Parameter(torch.randn(NETS, *shape) * gain)
        self.b1, self.v, self.near = p(1, H1, gain=0.3), p(DENSE, H1, gain=0.3), p(SPOTS, H1, gain=0.3)
        self.u, self.b2, self.o, self.b = p(H1, H2, gain=0.25), p(1, H2, gain=0.1), p(H2, 1, gain=0.25), p(1, 1, gain=0)

    def forward(self, which, bits, dense):
        n = bits.shape[0]
        bits, dense = bits.reshape(n, -1, SPOTS), dense.reshape(n, -1, DENSE)
        h = torch.relu(self.b1[which] + bits @ self.near[which] + dense @ self.v[which])
        return (torch.relu(self.b2[which] + h @ self.u[which]) @ self.o[which] + self.b[which])[..., 0]

    def flat(self):
        return np.stack([np.concatenate([getattr(self, k)[w].detach().cpu().numpy().ravel() for k in ["b1", "v", "near", "u", "b2", "o", "b"]]) for w in range(NETS)]).astype(np.float32)

    def load(self, flat):
        for w in range(NETS):
            at = 0
            for k in ["b1", "v", "near", "u", "b2", "o", "b"]:
                x = getattr(self, k)
                x.data[w] = torch.tensor(flat[w, at : at + x[w].numel()]).reshape(x[w].shape)
                at += x[w].numel()


if __name__ == "__main__":
    model = Scorers()
    if len(sys.argv) > 5:
        model.load(np.load(sys.argv[5]))
    model.to(device)
    groups = []
    rng = np.random.default_rng(0)
    for which in range(NETS):
        rows = np.array(records[records["which"] == which])
        rows = rows[rng.permutation(len(rows))]
        unused = np.arange(8)[None] >= rows["n"][:, None]  # the collector leaves these unset
        rows["dense"][unused], rows["mask"][unused] = 0, 0
        mask = torch.tensor(rows["mask"].astype(np.int32))
        groups.append((mask.to(device), torch.tensor(rows["dense"]).to(device), torch.tensor(rows["n"].astype(np.int64)).to(device), torch.tensor(rows["target"].astype(np.int64)).to(device), len(rows)))
    optimiser = torch.optim.Adam(model.parameters(), 3e-3, betas=(0.9, 0.99))
    shifts = torch.arange(SPOTS, dtype=torch.int32, device=device)

    def batch(which, index):
        mask, dense, n, target, _ = groups[which]
        n = n[index]
        bits = (mask[index][:, :, None] >> shifts & 1).float()
        return bits, dense[index], n, target[index]

    def loss_of(which, index):
        bits, dense, n, target = batch(which, index)
        s = model(which, bits, dense)
        s = s.masked_fill(torch.arange(s.shape[1], device=device)[None] >= n[:, None], -1e9)
        keep = target < n
        return torch.nn.functional.cross_entropy(s[keep], target[keep]) / np.log(2), (s.argmax(1) == target).float().mean()

    began, step, size = time.time(), 0, 8192 if device == "cpu" else 32768
    held = [g[4] // 20 for g in groups]
    while True:
        used = (time.time() - began) / 60 / minutes
        if used >= 1: break
        for group in optimiser.param_groups:
            group["lr"] = (4e-3 if len(sys.argv) < 6 else 2e-3) * min(1, (step + 1) / 100) * (0.5 * (1 + np.cos(np.pi * used)) + 0.005)
        total = 0
        for which in range(NETS):
            loss, _ = loss_of(which, torch.randint(held[which], groups[which][4], (size,), device=device))
            total = total + loss
        optimiser.zero_grad()
        total.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        optimiser.step()
        step += 1
        if step % 250 == 0:
            with torch.no_grad():
                print(step, f"{used:.2f}", *(f"{a:.4f} bits {100 * b:.2f}%" for a, b in (loss_of(w, torch.arange(min(held[w], 60000), device=device)) for w in range(NETS))), flush=True)
            np.save(out, model.flat())
    np.save(out, model.flat())
