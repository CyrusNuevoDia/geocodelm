"""python variants.py   ->   work/variants.*.bin   Invented spellings: real aliases and names, changed the way two known Latin
aliases of one place differ ("j" for "y", "kh" for "h", a dropped "h"). Reads the prepared training rows only.

A spelling is left out if any place owns it already, or if validation keeps it aside, so "unseen" still means unseen."""
import hashlib
import json
import random
import re
import unicodedata
from collections import Counter, defaultdict
from difflib import SequenceMatcher
from multiprocessing import Pool

import numpy as np

from data import LATIN, MAX, NAME, OTHER, VARIANT, VOCABULARY, WORK

LONGEST = 3  # letters a change may replace, or put in their place
COPIES = 3


def fold(s):
    s = "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.category(c).startswith("M"))
    return re.sub(r"[\W_]+", " ", s.lower()).strip()


def held_out(folded):
    return hashlib.sha256(f"validation:{folded}".encode()).digest()[0] < 13


def spots(s):
    """Every stretch a change could replace, with the letter on each side."""
    t = f"^{s}$"
    for i in range(1, len(t)):
        for n in range(min(LONGEST, len(t) - 1 - i) + 1):
            yield i - 1, n, (t[i - 1], t[i : i + n], t[i + n])


def learn(groups):
    changes, chances = Counter(), Counter()
    for spelled in groups:
        for a in spelled:
            for b in spelled:
                if a == b:
                    continue
                matcher = SequenceMatcher(None, a, b, autojunk=False)
                if matcher.real_quick_ratio() < 0.6 or matcher.ratio() < 0.6:
                    continue
                chances.update(key for *_, key in spots(a))
                t = f"^{a}$"
                for op, i, j, k, l in matcher.get_opcodes():
                    if op != "equal" and j - i <= LONGEST and l - k <= LONGEST:
                        changes[(t[i], a[i:j], t[j + 1]), b[k:l]] += 1
    return changes, chances


def start(rules_):
    global rules
    rules = rules_


def invent(job):
    seed, sources = job
    r, out = random.Random(seed), []
    for text, place in sources:
        options = [(at, n, new, rate) for at, n, key in spots(text) for new, rate in rules.get(key, ())]
        if not options:
            continue
        for _ in range(COPIES):
            edits = r.choices((1, 2, 3), (0.5, 0.35, 0.15))[0]
            s, last = text, len(text) + 1
            for at, n, new, _ in sorted(r.choices(options, [o[3] for o in options], k=edits), reverse=True):
                if at + n < last:
                    s, last = s[:at] + new + s[at + n :], at
            out.append((re.sub(" +", " ", s).strip(), place))
    return out


def main():
    kinds, owners = (np.fromfile(WORK / f"train.{c}.bin", np.int32) for c in ("kind", "place"))
    texts = (WORK / "train.txt").read_text().split("\n")
    names = (WORK / "places.txt").read_text().split("\n")
    known = {fold(n) for n in names} | {fold(texts[i]) for i in np.flatnonzero((kinds == LATIN) | (kinds == OTHER) | (kinds == NAME))}
    plain = re.compile("[a-z0-9 ]+")
    spelled = defaultdict(list)
    for i in np.flatnonzero((kinds == LATIN) | (kinds == NAME)):
        if plain.fullmatch(texts[i]) and texts[i] not in spelled[owners[i]]:
            spelled[owners[i]].append(texts[i])
    for p, n in enumerate(names):
        if p in spelled and plain.fullmatch(n) and n not in spelled[p]:
            spelled[p].append(n)
    random.seed(0)
    groups = [random.sample(g, min(len(g), 12)) for g in spelled.values() if len(g) > 1]
    print(len(spelled), "places,", len(groups), "with several Latin spellings", flush=True)
    changes, chances = Counter(), Counter()
    sources = [(t, p) for p, g in spelled.items() for t in g if len(t) >= 4]
    with Pool() as pool:
        for c, n in pool.imap_unordered(learn, [groups[i::200] for i in range(200)]):
            changes.update(c), chances.update(n)
    rules = defaultdict(list)
    for (key, new), n in changes.items():
        if n >= 5:
            rules[key].append((new, n / (chances[key] + 20)))
    print(len(rules), "contexts,", sum(map(len, rules.values())), "changes; commonest:", [(*k, n) for k, n in changes.most_common(40)], flush=True)
    made = {}
    population = np.fromfile(WORK / "places.population.bin", np.float32)
    dropped = Counter()
    with Pool(initializer=start, initargs=(rules,)) as pool:
        for part in pool.imap(invent, [(i, sources[i::200]) for i in range(200)]):
            for text, place in part:
                folded = fold(text)
                reason = "short" if len(folded) < 3 else "known" if folded in known else "held" if held_out(folded) else ""
                if reason:
                    dropped[reason] += 1
                elif text not in made or population[place] > population[made[text]]:
                    made[text] = place
    token = {c: i + 2 for i, c in enumerate(VOCABULARY)}
    tokens = np.zeros((len(made), MAX), np.uint16)
    for r, text in enumerate(made):
        ids = [token.get(c, 1) for c in text[:MAX]]
        tokens[r, : len(ids)] = ids
    tokens.tofile(WORK / "variants.tokens.bin")
    np.fromiter(made.values(), np.int32).tofile(WORK / "variants.place.bin")
    np.full(len(made), VARIANT, np.int32).tofile(WORK / "variants.kind.bin")
    print(len(made), "rows, dropped", dict(dropped))
    for text in random.sample(list(made), 60):
        print(text, "|", names[made[text]])


if __name__ == "__main__":
    main()
