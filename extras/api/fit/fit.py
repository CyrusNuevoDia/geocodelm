"""python extras/api/fit/fit.py <facts.json> <weights.ts>

Learns when an area should replace the town, and prints what that does to every kind of tuning search. Every search is judged by weights that
never saw it, nor any other search about the same place.
"""
import hashlib, json, sys
from collections import defaultdict
import numpy as np, torch

torch.set_default_dtype(torch.float64)
rows = json.load(open(sys.argv[1]))
FOLDS, PENALTY = 5, 3e-5
# How many times likelier than the town the area has to be. Lower finds more areas and takes more searches from towns: see the table this prints.
TIMES = 10
fold = np.array([hashlib.sha256(r["group"].encode()).digest()[0] % FOLDS for r in rows])
packages = sorted({r["package"] for r in rows})
kinds = [f"{r['set']}: {r['kind']}" for r in rows]
# Every kind of search counts the same, however many rows it has, and so do all kinds with areas and all with towns. Text that names
# nothing counts as a third side.
size = defaultdict(int)
for k in kinds: size[k] += 1
sides = ["nothing" if r["nothing"] else "area" if r["set"] == "areas" and not r["kind"].startswith(("town", "postcodes")) else "town" for r in rows]
of_side = defaultdict(set)
for k, s in zip(kinds, sides): of_side[s].add(k)

# 0: the area is right. 1: the town is, and where both are, the town stays, as before. 2: neither.
some = np.array([i for i, r in enumerate(rows) if r["x"]])
X = np.array([rows[i]["x"] for i in some])
y = np.array([1 if rows[i]["townRight"] else 0 if rows[i]["areaRight"] else 2 for i in some])
no_town = np.array([not rows[i]["hasTown"] for i in some])
base = np.array([1 / size[kinds[i]] / len(of_side[sides[i]]) for i in some])

def learn(X, y, w):
    X, y, w = torch.tensor(X), torch.tensor(y), torch.tensor(w / w.sum())
    W = torch.zeros(2, X.shape[1], requires_grad=True)
    step = torch.optim.LBFGS([W], max_iter=400, history_size=20, line_search_fn="strong_wolfe")
    def loss():
        step.zero_grad()
        scores = torch.cat([W @ X.T, torch.zeros(1, len(X))]).T
        value = (w * torch.nn.functional.cross_entropy(scores, y, reduction="none")).sum() + PENALTY * (W[:, 1:] ** 2).sum()
        value.backward()
        return value
    step.step(loss)
    return W.detach().numpy()

def out_of_fold(weight):
    scores = np.zeros((len(some), 2))
    for f in range(FOLDS):
        seen = fold[some] != f
        scores[~seen] = X[~seen] @ learn(X[seen], y[seen], weight[seen]).T
    return scores

def outcomes(scores=None, times=1):
    """For every search: right or wrong, how sure, whether there's an answer. Without scores, the town alone."""
    result = [(r["townRight"], r["sure"], r["hasTown"]) for r in rows]
    if scores is None: return result
    for i, r in enumerate(rows):
        if r["code"]: result[i] = r["codeRight"], 1, True
    e = np.exp(np.clip(scores, -30, 30))
    for i, a, t, bare in zip(some, e[:, 0], e[:, 1], no_town):
        if bare or a > times * t: result[i] = rows[i]["areaRight"], a / (1 + a + t), True
    return result

def cut_off(result, package):
    fakes = sorted((-result[i][1] for i, r in enumerate(rows) if r["set"] == "fakes" and r["package"] == package))
    return -fakes[int(len(fakes) * 0.05)]

def judged(result):
    """Right and above the cut-off that lets 5% of invented names through, or rightly quiet, by package and kind."""
    cuts = {p: cut_off(result, p) for p in packages}
    good = defaultdict(list)
    for r, kind, (right, sure, there) in zip(rows, kinds, result):
        answered = there and sure > cuts[r["package"]]
        good[r["package"], kind].append(not answered if r["nothing"] else right and answered)
    return good, cuts

GROUPS = {"areas": lambda k: k.startswith("areas") and "numbers" not in k and "postcodes" not in k, "benchmark towns": lambda k: k.startswith("dev"), "real searches": lambda k: k.startswith("outside"), "places like words": lambda k: k == "blanks: real place", "not a place": lambda k: k == "blanks: not a place", "shared names": lambda k: k.startswith("shared")}
def summary(good):
    return [100 * np.mean([np.mean(v) for (_, k), v in good.items() if test(k)]) for test in GROUPS.values()]

print("Out of fold, all packages, mean over kinds, right and above the cut-off for 5% of invented names")
print(f"{'times likelier':>15}{'mean':>7}", *(f"{g:>18}" for g in GROUPS))
before = summary(judged(outcomes())[0])
print(f"{'town alone':>15}{np.mean(before):7.2f}", *(f"{v:18.1f}" for v in before))
scores = out_of_fold(base)
for times in [1, 2, 3, 5, 8, TIMES, 12, 20, 50]:
    values = summary(judged(outcomes(scores, times))[0])
    print(f"{times:15}{np.mean(values):7.2f}", *(f"{v:18.1f}" for v in values))

old, new = outcomes(), outcomes(scores, TIMES)
(was, cuts_before), (now, cuts_after) = judged(old), judged(new)
for package in packages:
    print(f"\n{package}: cut-off {cuts_before[package]:.3f} for the town alone, {cuts_after[package]:.3f} joined")
    for kind in dict.fromkeys(kinds):
        a, b = np.array(was[package, kind]), np.array(now[package, kind])
        print(f"  {kind[:46]:48}{len(a):6} rows  {100 * a.mean():5.1f} -> {100 * b.mean():5.1f}   won {(b & ~a).sum()}, lost {(a & ~b).sum()}")

W = learn(X, y, base)
short = lambda ws: "[" + ", ".join(f"{w:.3g}" for w in ws) + "]"
open(sys.argv[2], "w").write(f"""// Written by fit/fit.py. Don't edit.
export const AREA: {{ area: readonly number[]; town: readonly number[] }} = {{
  area: {short(W[0])},
  town: {short(W[1])},
}}
/** How many times likelier than the town the area has to be. */
export const MARGIN = {TIMES}
""")
