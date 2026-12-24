"""uv run --offline --no-project --python 3.12 --with tokenizers --with numpy python vocabulary.py [pieces]   ->   work/pieces.json, work/{train,validation}.pieces.bin

Cuts Ettin's vocabulary to the pieces our training searches use, and spells every search with what is left.
A cut vocabulary is a smaller BPE: a kept piece keeps its merge, and a removed one falls apart into smaller kept pieces, at worst into bytes.
"""
import json
import sys
from pathlib import Path

import numpy as np
from tokenizers import Tokenizer

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
WORK, TEXT = HERE / "work", HERE / "base/work"
PIECES = 40
PAD, CLS, SEP, FIRST = 0, 1, 2, 3
# How often training draws each kind of row: SHARES in base/train/train.py. Invented names don't choose the vocabulary.
SHARES = {0: 0.04, 1: 0.27, 2: 0.25, 3: 0.14, 6: 0.01, 7: 0.05, 8: 0.11, 9: 0.13}
KINDS = {1: "latin", 2: "other", 3: "typo", 7: "hinted", 8: "messy", 9: "long"}


def shown(text):
    """Ettin read names mostly as " Paris". Only scripts below Armenian get capitals, since Georgian ones are vanishingly rare."""
    return "".join(" " + (w[0].upper() if ord(w[0]) < 0x530 else w[0]) + w[1:] for w in text.replace(",", ", ").split(" ") if w)


def lines(path):
    return [shown(s) for s in path.read_text(encoding="utf8").split("\n")]


def ids(tokenizer, texts):
    for i in range(0, len(texts), 100_000):
        for e in tokenizer.encode_batch_fast(texts[i : i + 100_000], add_special_tokens=False):
            yield e.ids


def byte(letter):
    """The byte a one-letter piece stands for. The tokenizer writes unprintable bytes as the characters from U+0100 on."""
    printable = [*range(33, 127), *range(161, 173), *range(174, 256)]
    return ord(letter) if ord(letter) < 256 else [b for b in range(256) if b not in printable][ord(letter) - 256]


def cut(source, counts, size):
    """The most used pieces, closed under the pairs that build them."""
    model = source["model"]
    old = model["vocab"]
    pairs = [tuple(m.split(" ")) if isinstance(m, str) else tuple(m) for m in model["merges"]]
    parents = {}
    for a, b in pairs:
        parents.setdefault(a + b, (a, b))
    letters = sorted((t for t in old if len(t) == 1), key=byte)  # 243: the other 13 bytes never occur in UTF-8
    kept = set(letters)
    names = {i: t for t, i in old.items()}
    for i in np.argsort(-counts, kind="stable"):
        if counts[i] == 0 or len(kept) >= size:
            break
        waiting = [names[int(i)]]
        while waiting:
            t = waiting.pop()
            if t not in kept:
                kept.add(t)
                waiting.extend(parents[t])
    merges = [(a, b) for a, b in pairs if parents[a + b] == (a, b) and {a, b, a + b} <= kept]
    pieces = letters + [a + b for a, b in merges]
    assert len(pieces) == len(kept)
    return pieces, merges, [old[p] for p in pieces]


def main():
    size = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    source = json.loads((ROOT / "data/ettin-17m/tokenizer.json").read_text())
    whole = Tokenizer.from_str(json.dumps({**source, "added_tokens": [], "post_processor": None}))
    texts = {split: lines(TEXT / f"{split}.txt") for split in ("train", "validation")}
    kinds = {split: np.fromfile(TEXT / f"{split}.kind.bin", np.int32) for split in texts}
    assert all(len(kinds[split]) == len(texts[split]) for split in texts)

    counts = np.zeros(max(source["model"]["vocab"].values()) + 1)
    share = np.array([SHARES.get(k, 0) / max(1, (kinds["train"] == k).sum()) for k in range(10)])
    for w, row in zip(share[kinds["train"]], ids(whole, texts["train"])):
        if w:
            np.add.at(counts, row, w)

    pieces, merges, old = cut(source, counts, size)
    covered = counts[old].sum() / counts.sum()
    vocabulary = {p: i + FIRST for i, p in enumerate(pieces)}
    small = Tokenizer.from_str(json.dumps({**source, "added_tokens": [], "post_processor": None, "model": {**source["model"], "vocab": vocabulary, "merges": [f"{a} {b}" for a, b in merges]}}))
    print(f"{len(pieces)} pieces cover {100 * covered:.2f}% of the pieces used in training")
    (WORK / "pieces.json").write_text(json.dumps({"pieces": pieces, "merges": [[vocabulary[a], vocabulary[b]] for a, b in merges], "old": old}))

    for split, rows in texts.items():
        out = np.zeros((len(rows), PIECES), np.uint16)
        length = np.zeros(len(rows), np.int32)
        for r, row in enumerate(ids(small, rows)):
            length[r] = len(row)
            row = [CLS, *row[: PIECES - 2], SEP]
            out[r, : len(row)] = row
        out.tofile(WORK / f"{split}.pieces.bin")
        for k, name in KINDS.items():
            n = length[kinds[split] == k]
            print(f"{split:10} {name:6} pieces: mean {n.mean():.2f}, p95 {np.percentile(n, 95):.0f}, cut short {100 * (n > PIECES - 2).mean():.2f}%")


if __name__ == "__main__":
    main()
