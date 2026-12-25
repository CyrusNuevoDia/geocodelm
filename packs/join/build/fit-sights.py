# python3 packs/join/build/fit-sights.py [units=16] ["heavy=no place:4,dev:2"]   Fits packs/join/sight-weights.ts on what ask-sights.ts collected: whether a search means a sight or the town found for it.
#
# A list for each search: the town, whose score is 0, and its sights. A second output says how likely the first sight is right.
# The table is from five folds by search, so nothing in it was seen in training.
import glob, hashlib, json, math, sys, torch
torch.manual_seed(1); torch.set_num_threads(16)
UNITS = next((int(a[6:]) for a in sys.argv if a.startswith("units=")), 16)
# Answering what is no place is worse than missing a sight, and only the lookups are drawn by what people look for.
HEAVY, STEPS = {"blanks": 6, "lookups": 3, "no place": 4, "dev": 3, "regions": 2}, 2500
HEAVY |= {k: float(v) for a in sys.argv if a.startswith("heavy=") for k, v in (p.split(":") for p in a[6:].split(","))}
items = [json.loads(l) for f in sorted(glob.glob("data/packs/join-packs/sights/*.jsonl")) for l in open(f) if l.strip()]
most, size = max(len(i["x"]) for i in items), len(items[0]["x"][0])
sets = [i["set"] for i in items]; count = {s: sets.count(s) for s in set(sets)}
x, is_there, good = torch.zeros(len(items), most, size), torch.zeros(len(items), most, dtype=torch.bool), torch.zeros(len(items), most + 1)
for n, i in enumerate(items):
    k = len(i["x"]); x[n, :k] = torch.tensor(i["x"]); is_there[n, :k] = True; good[n, 0] = float(i["rival"]); good[n, 1:k + 1] = torch.tensor([float(r) for r in i["right"]])
# No set decides alone because it's large.
weight = torch.tensor([i["wins"] * 30 * HEAVY.get(i["set"], 1) / math.sqrt(count[i["set"]]) for i in items])
fold = torch.tensor([hashlib.sha256(f"sights:{i['query'].lower()}".encode()).digest()[0] % 5 for i in items])

def outputs(net, n):
    out = net(x[n]); return torch.cat([torch.zeros(len(n), 1), out[..., 0].masked_fill(~is_there[n], -1e9)], 1), out[..., 1]
def train(rows):
    net = torch.nn.Sequential(torch.nn.Linear(size, UNITS), torch.nn.SiLU(), torch.nn.Linear(UNITS, 2))
    best = torch.optim.AdamW(net.parameters(), lr=0.01, weight_decay=0.02); plan = torch.optim.lr_scheduler.CosineAnnealingLR(best, STEPS)
    for _ in range(STEPS):
        n = rows[torch.randint(len(rows), (4096,))]
        score, sure = outputs(net, n)
        some = good[n].sum(1) > 0
        rank = -(weight[n] * torch.logsumexp(torch.log_softmax(score, 1).masked_fill(good[n] == 0, -1e9), 1))[some].sum() / weight[n][some].sum()
        first = score[:, 1:].argmax(1, keepdim=True)
        right = torch.nn.functional.binary_cross_entropy_with_logits(sure.gather(1, first)[:, 0], good[n][:, 1:].gather(1, first)[:, 0], weight=weight[n], reduction="sum") / weight[n].sum()
        best.zero_grad(); (rank + right).backward(); best.step(); plan.step()
    return net

shown, scores = torch.zeros(len(items), dtype=torch.long), torch.zeros(len(items))
for f in range(5):
    net = train((fold != f).nonzero()[:, 0]); test = (fold == f).nonzero()[:, 0]
    with torch.no_grad(): shown[test] = outputs(net, test)[0].argmax(1)
right = good.gather(1, shown[:, None])[:, 0]
lost = next((a[5:].split(",") for a in sys.argv if a.startswith("lost=")), [])
for n, i in enumerate(items):
    if i["set"] in lost and i["rival"] and not right[n]:
        print(f"LOST {i['set']}: {i['query'][:60]} -> {i['names'][shown[n] - 1]}")
print("searches where a sight fits: only the towns right, with sights, at best | broken, gained")
for s in sorted(count, key=lambda s: -count[s]):
    n = torch.tensor([k for k, z in enumerate(sets) if z == s]); town, now = good[n, 0], right[n]
    print(f"{s:26} {len(n):6}  {100 * town.mean():.1f} -> {100 * now.mean():.1f} of {100 * good[n].amax(1).mean():.1f} | {int((town > now).sum())}, {int((now > town).sum())}")
net = train(torch.arange(len(items))); first, last = net[0], net[2]
write = lambda t: "[" + ", ".join(f"{v:.3f}".rstrip("0").rstrip(".") if abs(v) >= 0.0005 else "0" for v in t.flatten().tolist()) + "]"
open("data/packs/join-packs/sight-weights.ts", "w").write(f"""/** The network of sights.ts, fitted by build/fit-sights.py: {size} signals in the order of its NAMES, {UNITS} units, and two outputs. */
export const NET = {{
  first: {write(first.weight)},
  bias: {write(first.bias)},
  score: {write(last.weight[0])},
  sure: {write(last.weight[1])},
  last: {write(last.bias)},
}}
""")
