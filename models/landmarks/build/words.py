"""Learns which words mean the same in names of sights ("museum", "museo", "музей") from Wikidata's own translations: python3 models/landmarks/build/words.py names|learn

names: datasets/sights/names.tsv, every name of the 2.5 million most viewed items (item, language, 1 for another name, name).
learn: datasets/sights/words.json, { word: the English word it stands for }, and { endings } that are written onto the name before them.
"""
import collections, glob, gzip, json, math, os, re, sys, unicodedata
sys.path.insert(0, "evals/world")

D, MOST = "datasets/sights", 2_500_000
LETTERS = str.maketrans({"ß": "ss", "ø": "o", "ł": "l", "đ": "d", "ð": "d", "æ": "ae", "œ": "oe", "ı": "i", "þ": "th", "ə": "a", "ʻ": "", "ʼ": "", "’": "", "'": " ", "ى": "ي", "ی": "ي", "ک": "ك", "ة": "ه"})


def fold(s):
    s = unicodedata.normalize("NFC", "".join(c for c in unicodedata.normalize("NFKD", s.lower()) if not ("\u0300" <= c <= "\u036f" or "\u064b" <= c <= "\u065f" or "\u0591" <= c <= "\u05c7"))).lower().translate(LETTERS)
    # Vowel signs of Indian and South-East Asian scripts are marks, which \w leaves out.
    return " ".join("".join(c if c.isalnum() or unicodedata.category(c)[0] == "M" else " " for c in re.sub(r"\([^)]*\)", " ", s)).split())


RUNS_ON = re.compile(r"[\u0e00-\u0fff\u1000-\u109f\u1780-\u17ff\u3005-\u3007\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]")


def names():
    kept = []
    for l in open(f"{D}/kept.tsv"):
        i, _, _, v, *_ = l.split("\t")
        kept.append((int(v), i))
    kept.sort(reverse=True)
    keep = {i for _, i in kept[:MOST]}
    with open(f"{D}/names.tsv.part", "w") as out:
        n = 0
        for alias, folder in enumerate(("names", "aliases")):
            for path in sorted(glob.glob(f"{D}/{folder}/*.tsv.gz")):
                lang = os.path.basename(path)[:-7]
                for l in gzip.open(path, "rt", encoding="utf8"):
                    i, _, name = l.rstrip("\n").partition("\t")
                    if i in keep:
                        out.write(f"{i}\t{lang}\t{alias}\t{name.rsplit('@', 1)[0].strip(chr(34))}\n")
                        n += 1
    os.replace(f"{D}/names.tsv.part", f"{D}/names.tsv")
    print(n, "names")


def learn():
    towns = {(f := l.split("\t"))[0] for l in open(f"{D}/kept.tsv") if f[5] == "town" or f[5].startswith("area ")}
    english, others = {}, collections.defaultdict(list)
    for l in open(f"{D}/names.tsv"):
        i, lang, alias, name = l.rstrip("\n").split("\t", 3)
        if i in towns:
            continue
        if alias == "0":
            if lang == "en":
                english[i] = fold(name).split()
            elif lang != "mul":
                others[lang].append((i, fold(name)))
        elif lang == "en":
            others["en"].append((i, fold(name)))  # "St", "Centre", "Mt"
    in_english = collections.Counter(w for ws in english.values() for w in set(ws))
    votes = collections.defaultdict(collections.Counter)  # word: { English word: names }
    ends = collections.defaultdict(collections.Counter)
    for lang, rows in others.items():
        word_count, pair, tail, tail_pair = collections.Counter(), collections.defaultdict(collections.Counter), collections.Counter(), collections.defaultdict(collections.Counter)
        for i, name in rows:
            if i not in english:
                continue
            ours, theirs = set(english[i]), set(name.split())
            left = {w for w in ours - theirs if in_english[w] >= 150}
            for w in theirs - ours:
                word_count[w] += 1
                for e in left:
                    pair[w][e] += 1
                # "Nikolaikirche", "清水寺": the kind is the end of the word.
                runs_on = bool(RUNS_ON.search(w))
                for n in range(1 if runs_on else 4, min(len(w) - (1 if runs_on else 3), 13) + 1):
                    tail[w[-n:]] += 1
                    for e in left:
                        tail_pair[w[-n:]][e] += 1
        total = len(rows)
        for count, pairs, into, least in ((word_count, pair, votes, 40), (tail, tail_pair, ends, 60)):
            for w, n in count.items():
                if n < least or w.isdigit():
                    continue
                # How much likelier the English word is beside this one than in any name.
                scored = sorted(((c / n * min(1, c / max(1, in_english[e]) * total / n) ** 0.3, c, e) for e, c in pairs[w].items()), reverse=True)
                if scored and scored[0][1] / n >= 0.35:
                    into[w][scored[0][2]] += scored[0][1]
    words = {}
    for w, c in votes.items():
        (e, n), = c.most_common(1)
        # An English word stands for itself, unless it is rare there.
        if n >= 0.6 * sum(c.values()) and w != e and in_english[w] < 3 * n:
            words[w] = e
    endings = {}
    for w, c in ends.items():
        (e, n), = c.most_common(1)
        if n >= 0.6 * sum(c.values()) and (w in words and words[w] == e or RUNS_ON.search(w) and n >= 150):
            endings[w] = e
    # Follow chains, "museu" to "museo" to "museum".
    for w in words:
        seen = {w}
        while words[w] in words and words[words[w]] not in seen:
            seen.add(words[w])
            words[w] = words[words[w]]
    json.dump({"words": words, "endings": endings}, open(f"{D}/words.json", "w"), ensure_ascii=False, indent=0, sort_keys=True)
    print(len(words), "words,", len(endings), "endings")
    by = collections.defaultdict(list)
    for w, e in words.items():
        by[e].append(w)
    for e, ws in sorted(by.items(), key=lambda x: -in_english[x[0]])[:70]:
        print(e, "<-", " ".join(ws[:22]))
    print("endings", " ".join(f"{w}={e}" for w, e in list(endings.items())[:150]))


if __name__ == "__main__":
    {"names": names, "learn": learn}[sys.argv[1]]()
