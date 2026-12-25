"""Train the transliterator: a bidirectional GRU that reads a query letter by letter and emits a Latin key (CTC).

python train.py WORK_DIR [hidden] [epochs] [embed]   reads WORK_DIR/pairs.jsonl and rules.json, writes WORK_DIR/model.pt
"""
import collections, json, random, re, sys, time
import numpy as np, torch
from torch import nn

work = sys.argv[1]
hidden = int(sys.argv[2]) if len(sys.argv) > 2 else 128
epochs = int(sys.argv[3]) if len(sys.argv) > 3 else 8
embed = int(sys.argv[4]) if len(sys.argv) > 4 else 48
tag = sys.argv[5] if len(sys.argv) > 5 else "model"
layers = int(sys.argv[6]) if len(sys.argv) > 6 else 1
FRAMES = 3
torch.manual_seed(1); random.seed(1); np.random.seed(1); torch.set_num_threads(2)
OUT = "0123456789abcdefghijklmnopqrstuvwxyz"  # class 0 is the CTC blank
KEYS = dict(zip("qwertyuiopasdfghjklzxcvbnm", "was qeas wrsd etdf ryfg tugh yihj uojk ipkl ol qwsz awedxz serfcx drtgvc ftyhbv gyujnb huikmn jiolm kop asx zsdc xdfv cfgb vghn bhjm njk".split()))
HAN = re.compile("[\u2e80-\u2fdf\u3005\u3400-\u9fff\uf900-\ufaff\U00020000-\U0003ffff]")

readings = {}
best = {}
for r in json.load(open(f"{work}/rules.json")):
    if HAN.match(r["source"]) and len(r["target"]) > 1 or (HAN.match(r["source"]) and r["target"] in "aeo" and r["target"]):
        if r["cost"] < best.get(r["source"], 99):
            best[r["source"]], readings[r["source"]] = r["cost"], r["target"]

def spell(s):
    """Han characters become their usual syllable, so the network only meets alphabets."""
    return " ".join(re.sub(HAN, lambda m: f" {readings.get(m[0], '')} ", s).split())

pairs = [json.loads(l) for l in open(f"{work}/pairs.jsonl")]
places = {}
for l in open(sys.path[0] + "/../../../data/train/places.jsonl"):
    p = json.loads(l); places[p["id"]] = p
rows = []
for id, source, target, score in pairs:
    if score < 1.15 and target:
        rows.append((spell(source), target, places[id]["population"]))
print(len(pairs), "pairs", len(rows), "kept", len(readings), "readings")
names = [json.loads(l) for l in open(f"{work}/names.jsonl")]  # [folded name, key, population]
count = collections.Counter(c for s, _, _ in rows for c in s)
vocab = [" "] + list(OUT) + sorted(c for c, n in count.items() if n >= 4 and c not in OUT and c != " ")
index = {c: i + 1 for i, c in enumerate(vocab)}
print(len(vocab), "input symbols")

def typo(s):
    for _ in range(1 if len(s) < 8 or random.random() < 0.6 else 2):
        i = random.randrange(len(s)); kind = random.random()
        if kind < 0.27: s = s[:i] + s[i + 1:]
        elif kind < 0.52: s = s[:i] + s[i:i + 2][::-1] + s[i + 2:]
        elif kind < 0.72: s = s[:i] + s[i] + s[i:]
        else: s = s[:i] + random.choice(KEYS.get(s[i], OUT[10:])) + s[i + 1:]
    return s

def boost(population):
    return min(4, max(1, 1 + np.log2(max(population, 1) / 20000) / 2))

def epoch_rows():
    out = []
    for s, t, p in rows:
        k = boost(p); n = int(k) + (random.random() < k % 1)
        for _ in range(n): out.append((s, t))
    for s, t, p in names:
        if random.random() < 0.35: out.append((s, t))
        for _ in range(1 + int(boost(p) - 1)):
            if len(s) > 3 and random.random() < 0.8: out.append((typo(s), t))
    return out

class Net(nn.Module):
    def __init__(self):
        super().__init__()
        self.embed = nn.Embedding(len(vocab) + 1, embed, padding_idx=0)
        self.gru = nn.GRU(embed, hidden, layers, dropout=0.1 if layers > 1 else 0, bidirectional=True, batch_first=True)
        self.drop = nn.Dropout(0.1)
        self.out = nn.Linear(2 * hidden, FRAMES * (len(OUT) + 1))
    def forward(self, x):
        h, _ = self.gru(self.embed(x))
        return self.out(self.drop(h)).view(x.shape[0], x.shape[1] * FRAMES, -1)

def batches(data, size):
    data.sort(key=lambda r: len(r[0]) + random.random() * 3)
    groups = [data[i:i + size] for i in range(0, len(data), size)]
    random.shuffle(groups)
    for g in groups:
        lens = [max(1, len(s)) for s, _ in g]
        x = np.zeros((len(g), max(lens)), np.int64)
        for i, (s, _) in enumerate(g):
            for j, c in enumerate(s): x[i, j] = index.get(c, 0)
        t = [[OUT.index(c) + 1 for c in t] for _, t in g]
        yield x, lens, t

if __name__ == "__main__":
    net = Net().to("mps")
    print(sum(p.numel() for p in net.parameters()), "weights", flush=True)
    opt = torch.optim.AdamW(net.parameters(), 3e-3, weight_decay=0.01)
    total = epochs * (len(epoch_rows()) // 1024 + 1)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, 4e-3, total_steps=total + 50, pct_start=0.1)
    for e in range(epochs):
        t0 = time.time(); losses = []
        for x, lens, t in batches(epoch_rows(), 1024):
            logp = net(torch.from_numpy(x).to("mps")).log_softmax(-1).transpose(0, 1)
            flat = torch.tensor([c for r in t for c in r])
            loss = nn.functional.ctc_loss(logp, flat.to("mps"), torch.tensor(lens) * FRAMES, torch.tensor([len(r) for r in t]), zero_infinity=True)
            opt.zero_grad(); loss.backward()
            nn.utils.clip_grad_norm_(net.parameters(), 1.0)
            opt.step()
            if sched.last_epoch < total + 49: sched.step()
            losses.append(loss.detach())
            if len(losses) % 300 == 0: print(len(losses), f"{torch.stack(losses[-300:]).mean().item():.3f} {time.time() - t0:.0f}s", flush=True)
        print(f"epoch {e} loss {torch.stack(losses).mean().item():.4f} {time.time() - t0:.0f}s", flush=True)
        torch.save({"state": net.state_dict(), "vocab": vocab, "readings": readings, "hidden": hidden, "embed": embed, "layers": layers, "frames": FRAMES}, f"{work}/{tag}.pt")
