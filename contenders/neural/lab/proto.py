"""How much do stored alias rows help unseen aliases, on top of names only?"""
import sys, re
sys.path.insert(0, "train"); sys.argv = ["dual.py", *sys.argv[2:]] if len(sys.argv) > 2 else ["dual.py"]
src = open("train/dual.py").read()
src = src[: src.index("t0 = time.time(); B, pr")]
name = "d1"
cfg_ = __import__("torch").load("work/d1.pt", map_location="cpu")
exec(src.replace("C = type", "cfg.update(cfg_['cfg']); C = type"))
q.load_state_dict(cfg_["q"]); doc.load_state_dict(cfg_["doc"]); q.eval(); doc.eval()
with torch.no_grad():
    B, pr = bank()
    # alias rows: embed with the *query* tower's text through the doc tower's trigram MLP
    amask = ((tkind == LATIN) | (tkind == OTHER)).nonzero().squeeze(1)
    apop = pop[tplace[amask].long()]
    def rows(sel):
        tk = ttok[sel][:, :32]; p = tplace[sel].long()
        c = trigrams(tk); u, iv = torch.unique(c, return_inverse=True); Ux = torch.stack([u // VOCAB // VOCAB, u // VOCAB % VOCAB, u % VOCAB], 1).to(dev)
        t = doc.mlp(doc.emb(Ux).flatten(1)); ln = (tk > 0).sum(1)
        ps = torch.arange(32)[None].expand(len(tk), 32); bk = ps.clamp(0, 7) * 8 + (ln[:, None] - 1 - ps).clamp(0, 7)
        out = []
        for i in range(0, len(tk), 32768):
            s = slice(i, i + 32768); x = F.embedding(iv[s].to(dev), t) * (tk[s] > 0).unsqueeze(-1).to(dev)
            x = (x * doc.gate(bk[s].to(dev))).sum(1); out.append(F.normalize(x + doc.country(country[p[s]].to(dev)), dim=-1))
        return torch.cat(out), doc.prior(popb[p].to(dev)).squeeze(-1), p
    # and as query-tower vectors, the bound for stored learned vectors
    def qrows(sel):
        out = [F.normalize(q(ttok[sel[i:i+2048]].to(dev))[0], dim=-1) for i in range(0, len(sel), 2048)]
        p = tplace[sel].long(); return torch.cat(out), doc.prior(popb[p].to(dev)).squeeze(-1), p
    def score(extra, label):
        BB, PR, own = B, pr, torch.arange(N)
        if extra: e, b, p = extra; BB, PR, own = torch.cat([B, e]), torch.cat([pr, b]), torch.cat([own, p])
        for nm in ("latin", "other", "typo"):
            r, inc, _ = val[nm]; oks = []
            for i in range(0, len(r), 1024):
                j = r[i:i+1024]; e = F.normalize(q(vtok[j].to(dev))[0], dim=-1)
                top = own[(e @ BB.T * doc.scale.exp() + PR).topk(64).indices.cpu()]; t = vplace[j].long()
                oks.append(distance_km(lat[t][:, None], lng[t][:, None], lat[top], lng[top]) <= 25)
            ok = torch.cat(oks); print(label, nm, "w@1/8/32/64", [round(100 * float((ok[:, :k].any(1) * inc).sum() / inc.sum()), 1) for k in (1, 8, 32, 64)], "u@1", round(100 * float(ok[:, 0].float().mean()), 1), flush=True)
    score(None, "names")
    order = torch.argsort(apop, descending=True)
    for n in (20000, 100000, 400000):
        sel = amask[order[:n]]; score(rows(sel), f"+{n} alias text rows"); score(qrows(sel), f"+{n} alias query vectors")
