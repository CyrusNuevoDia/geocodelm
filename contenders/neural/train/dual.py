"""Exploration: dual encoder. python train/dual.py key=value..."""
import sys, time, math
import torch, torch.nn as nn, torch.nn.functional as F
from data import *

cfg = dict(d=128, layers='caca', ff=256, heads=4, D=128, char=24, doc="tri", steps=6000, batch=1024, lr=2e-3, out="dual", tri=64, wd=0.05, drop=0.1, unif=0.3, head=40000, rest=40000)
for a in sys.argv[1:]:
    k, v = a.split("="); cfg[k] = type(cfg[k])(v)
C = type("C", (), cfg)
torch.manual_seed(0)
dev = "mps"

ptok, country, pop, lat, lng = table("places", ("country", np.int32), ("population", np.float32), ("lat", np.float32), ("lng", np.float32))
N = len(ptok); K = int(country.max()) + 1
popb = (torch.log2(pop + 1)).round().long().clamp(0, 25)

class Attn(nn.Module):
    def __init__(s, d, h, ff):
        super().__init__(); s.h = h; s.n1 = nn.LayerNorm(d); s.n2 = nn.LayerNorm(d); s.qkv = nn.Linear(d, 3 * d); s.o = nn.Linear(d, d); s.f = nn.Linear(d, ff); s.g = nn.Linear(ff, d)
    def forward(s, x, pad):
        B, T, d = x.shape; q, k, v = s.qkv(s.n1(x)).view(B, T, 3, s.h, d // s.h).permute(2, 0, 3, 1, 4)
        a = (q @ k.transpose(-1, -2)) * (d // s.h) ** -.5; a = a.masked_fill(pad[:, None, None], -1e4).softmax(-1)
        x = x + F.dropout(s.o((a @ v).transpose(1, 2).reshape(B, T, d)), C.drop, s.training); return x + F.dropout(s.g(F.gelu(s.f(s.n2(x)))), C.drop, s.training)
class Conv(nn.Module):
    def __init__(s, d, k, ff):
        super().__init__(); s.k = k; s.dw = nn.Parameter(torch.randn(k, d) * .2); s.n = nn.LayerNorm(d); s.f = nn.Linear(d, ff); s.g = nn.Linear(ff, d)
    def forward(s, x, pad):
        p = s.k // 2; x = x.masked_fill(pad[..., None], 0); y = F.pad(x, (0, 0, p, p)); T = x.shape[1]
        y = sum(y[:, i:i + T] * s.dw[i] for i in range(s.k))
        return x + F.dropout(s.g(F.gelu(s.f(s.n(y)))), C.drop, s.training)
class Query(nn.Module):
    def __init__(s):
        super().__init__()
        s.emb = nn.Embedding(VOCAB, C.char, padding_idx=0); s.up = nn.Linear(C.char, C.d); s.pos = nn.Parameter(torch.randn(MAX, C.d) * 0.02)
        s.blocks = nn.ModuleList(Conv(C.d, 5, C.ff) if c == "c" else Attn(C.d, C.heads, C.ff) for c in C.layers); s.norm = nn.LayerNorm(C.d); s.att = nn.Linear(C.d, 1); s.out = nn.Linear(C.d, C.D)
    def forward(s, x):
        pad = x == 0
        h = s.up(s.emb(x)) + s.pos[: x.shape[1]]
        for b in s.blocks: h = b(h, pad)
        h = s.norm(h); w = s.att(h).squeeze(-1).masked_fill(pad, -1e4).softmax(-1)
        return s.out((h * w.unsqueeze(-1)).sum(1)), h

# distinct trigrams
def trigrams(tok):
    pre = F.pad(tok, (1, 1)); n = (tok > 0).sum(1, keepdim=True)
    # boundary: pad acts as edge marker
    a, b, c = pre[:, :-2].long(), pre[:, 1:-1].long(), pre[:, 2:].long()
    code = a * VOCAB * VOCAB + b * VOCAB + c
    code[tok == 0] = 0
    return code
code = trigrams(ptok)
uniq, inv = torch.unique(code, return_inverse=True)
print("distinct trigrams", len(uniq))
U = torch.stack([uniq // VOCAB // VOCAB, uniq // VOCAB % VOCAB, uniq % VOCAB], 1)
lens = (ptok > 0).sum(1)
posi = torch.arange(MAX)[None].expand(N, MAX)
fromend = (lens[:, None] - 1 - posi).clamp(0, 7)
place_bucket = posi.clamp(0, 7) * 8 + fromend

class Doc(nn.Module):
    def __init__(s):
        super().__init__()
        s.emb = nn.Embedding(VOCAB, C.char)
        s.mlp = nn.Sequential(nn.Linear(3 * C.char, C.tri * 2), nn.GELU(), nn.Linear(C.tri * 2, C.D))
        s.gate = nn.Embedding(64, 1); nn.init.ones_(s.gate.weight)
        s.country = nn.Embedding(K, C.D); nn.init.normal_(s.country.weight, std=0.1)
        s.prior = nn.Embedding(26, 1); nn.init.zeros_(s.prior.weight)
        s.scale = nn.Parameter(torch.tensor(math.log(14.0)))
        if C.doc == "conv": s.dw = nn.Parameter(torch.tensor([0.0, 1.0, 0.0])[:, None].repeat(1, C.D) + torch.randn(3, C.D) * 0.1); s.b = nn.Parameter(torch.zeros(C.D))
    def forward(s, idx, t):  # t = trigram table output
        x = F.embedding(inv_d[idx], t); m = (ptok_d[idx] > 0).unsqueeze(-1)
        x = x * m
        if C.doc == "conv":
            y = F.pad(x, (0, 0, 1, 1)); x = (F.gelu(y[:, :-2] * s.dw[0] + y[:, 1:-1] * s.dw[1] + y[:, 2:] * s.dw[2] + s.b)) * m
        x = (x * s.gate(bucket_d[idx])).sum(1)
        return F.normalize(x + s.country(country_d[idx]), dim=-1), s.prior(popb_d[idx]).squeeze(-1)
    def tri(s): return s.mlp(s.emb(U_d).flatten(1))

L = int(lens.max()); print("longest", L)
ptok_d, inv_d, bucket_d, country_d, popb_d, U_d = ptok[:, :32].to(dev), inv[:, :32].to(dev), place_bucket[:, :32].to(dev), country.to(dev), popb.to(dev), U.to(dev)
q, doc = Query().to(dev), Doc().to(dev)
nq = sum(p.numel() for p in q.parameters()); nd = sum(p.numel() for p in doc.parameters()); print("params query", nq, "of which emb", q.emb.weight.numel(), "doc", nd)

ttok, tplace, tkind = table("train", ("place", np.int32), ("kind", np.int32))
vtok, vplace, vkind = table("validation", ("place", np.int32), ("kind", np.int32))
w = torch.zeros(len(tkind))
for kind, share, drawn_pool in [(NAME, .04, 1), (LATIN, .36, 1), (OTHER, .36, 1), (TYPO, .24, 1)]:
    r = tkind == kind; p = pop[tplace[r].long()]
    # a benchmark pool holds ~5% of aliases, or one typo per place
    n = {NAME: 500, LATIN: 500 * 370 / 19.7, OTHER: 500 * 271 / 14.6, TYPO: 500 * 6}[kind]
    inc = inclusion(p, n); w[r] = share * ((1 - C.unif) * inc / inc.sum() + C.unif / r.sum())
cum = torch.cumsum(w.double(), 0); cum /= cum[-1].clone()
opt = torch.optim.AdamW([*q.parameters(), *doc.parameters()], lr=C.lr, weight_decay=C.wd, betas=(0.9, 0.98))
sched = torch.optim.lr_scheduler.LambdaLR(opt, lambda i: min(1, (i + 1) / 300) * (0.5 * (1 + math.cos(math.pi * i / C.steps)) * 0.98 + 0.02))

@torch.no_grad()
def bank():
    doc.eval(); t = doc.tri(); out = [doc(torch.arange(i, min(N, i + 32768), device=dev), t) for i in range(0, N, 32768)]; doc.train()
    return torch.cat([a for a, _ in out]), torch.cat([b for _, b in out])

val = {}
for kind, name in [(LATIN, "latin"), (OTHER, "other"), (TYPO, "typo")]:
    r = (vkind == kind).nonzero().squeeze(1); inc = inclusion(pop[vplace[r].long()])
    if kind == TYPO:
        g = torch.Generator().manual_seed(1); a = torch.multinomial(inc, 3000, generator=g); b = torch.randperm(len(r), generator=g)[:3000]
        val[name] = (r[a], torch.ones(3000), r[b])
    else: val[name] = (r, inc, r)

@torch.no_grad()
def evaluate():
    B, pr = bank(); q.eval(); out = []
    for name, (r, inc, ru) in val.items():
        def ranks(r):
            hits = []
            for i in range(0, len(r), 1024):
                j = r[i:i + 1024]; e, _ = q(vtok[j].to(dev)); e = F.normalize(e, dim=-1)
                top = (e @ B.T * doc.scale.exp() + pr).topk(64).indices.cpu(); t = vplace[j].long()
                ok = distance_km(lat[t][:, None], lng[t][:, None], lat[top], lng[top]) <= 25
                hits.append(ok)
            ok = torch.cat(hits); return torch.stack([ok[:, :k].any(1).float() for k in (1, 8, 32, 64)], 1)
        a = ranks(r); b = a if ru is r else ranks(ru)
        ww = (a * inc[:, None]).sum(0) / inc.sum(); out.append(f"{name} w@1/8/32/64 " + "/".join(f"{100*x:.1f}" for x in ww) + " u " + "/".join(f"{100*x:.1f}" for x in b.mean(0)))
    q.train(); return "\n   ".join(out)

order = torch.argsort(pop, descending=True); head, tail = order[:C.head].to(dev), order[C.head:].to(dev); where = torch.full((N,), -1, device=dev)
t0 = time.time(); B, pr = bank(); run = 0.0
for step in range(C.steps):
    idx = torch.searchsorted(cum, torch.rand(C.batch, dtype=torch.double)).clamp(max=len(w) - 1)
    x = ttok[idx]; x = x[:, : int((x > 0).sum(1).max())].to(dev); y = tplace[idx].long().to(dev)
    with torch.autocast('mps', dtype=torch.float16): e, _ = q(x)
    e = F.normalize(e.float(), dim=-1)
    if step % 100 == 0: B, pr = bank()
    rest = tail[torch.randint(0, len(tail), (C.rest,), device=dev)]
    sub = torch.cat([head, rest]); off = torch.cat([torch.zeros(len(head), device=dev), torch.full((C.rest,), math.log(len(tail) / C.rest), device=dev)])
    with torch.no_grad():
        S = (e.half() @ B[sub].half().T) * doc.scale.exp().half() + (pr[sub] + off).half()
        G = 8; m = len(sub) // G * G
        hard = sub[(S[:, :m].view(len(x), G, -1).argmax(-1) + torch.arange(G, device=dev) * (m // G)).flatten()]
        live = torch.unique(torch.cat([y, hard]))
    t = doc.tri(); dl, pl = doc(live, t)
    where[live] = torch.arange(len(live), device=dev)
    # live places are scored with gradient; the sampled table stands in for everything else
    bank_logits = (e @ B[sub].T) * doc.scale.exp() + pr[sub] + off
    bank_logits = bank_logits.masked_fill(where[sub][None] >= 0, -1e4)
    logits = torch.cat([(e @ dl.T) * doc.scale.exp() + pl, bank_logits], 1)
    loss = F.cross_entropy(logits.float(), where[y]); where[live] = -1
    opt.zero_grad(); loss.backward(); nn.utils.clip_grad_norm_([*q.parameters(), *doc.parameters()], 1.0); opt.step(); sched.step()
    B[live] = dl.detach(); pr[live] = pl.detach()
    if step % 100 == 99: run = loss.item(); print(step + 1, f"loss {run:.3f} scale {doc.scale.exp().item():.1f} {time.time()-t0:.0f}s", flush=True) if step % 500 == 499 else None
    if step % 2000 == 1999: print("  ", evaluate(), flush=True)
torch.save(dict(q=q.state_dict(), doc=doc.state_dict(), cfg=cfg), WORK / f"{C.out}.pt")
