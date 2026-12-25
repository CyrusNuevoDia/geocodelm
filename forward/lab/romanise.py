"""python romanise.py   ->   work/romanised.tsv: for every training alias in another script, its row and one or two Latin spellings

Most Latin aliases in GeoNames are machine romanisations of the aliases in other scripts, so the same rules turn the
training aliases we have into the kind of spelling we lack. ICU does them all (macOS ships it, behind CFStringTransform),
and Cyrillic also gets GeoNames' own table, found by comparing schemes on training aliases: it reproduces an alias of the
same place 75% of the time, against 55% for ICU. Reads the prepared training rows only."""
import ctypes
import ctypes.util
import re

import numpy as np

from data import OTHER, WORK

SOURCE = WORK.parents[1] / "encoder/work"
CYRILLIC = str.maketrans(dict(zip("абвгдеёжзийклмнопрстуфхцчшщъыьэюяіїєґўјљњћђџ", "a b v g d e e zh z i j k l m n o p r s t u f kh ts ch sh shh _ y _ eh ju ja i i ie g u j lj nj c d dz".replace("_", "").split(" "))))

core = ctypes.CDLL(ctypes.util.find_library("CoreFoundation"))


class Range(ctypes.Structure):
    _fields_ = [("start", ctypes.c_long), ("length", ctypes.c_long)]


for name, result, *arguments in (
    ("CFStringCreateMutable", ctypes.c_void_p, ctypes.c_void_p, ctypes.c_long),
    ("CFStringCreateWithCString", ctypes.c_void_p, ctypes.c_void_p, ctypes.c_char_p, ctypes.c_uint32),
    ("CFStringAppendCharacters", None, ctypes.c_void_p, ctypes.c_char_p, ctypes.c_long),
    ("CFStringGetLength", ctypes.c_long, ctypes.c_void_p),
    ("CFStringGetCharacters", None, ctypes.c_void_p, Range, ctypes.c_char_p),
    ("CFStringTransform", ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_bool),
    ("CFRelease", None, ctypes.c_void_p),
):
    getattr(core, name).restype, getattr(core, name).argtypes = result, arguments
UTF8 = 0x08000100
LATIN = core.CFStringCreateWithCString(None, b"Any-Latin; Latin-ASCII", UTF8)


def icu(text):
    s, raw = core.CFStringCreateMutable(None, 0), text.encode("utf-16-le")
    core.CFStringAppendCharacters(s, raw, len(raw) // 2)
    assert core.CFStringTransform(s, None, LATIN, False)
    n = core.CFStringGetLength(s)
    out = ctypes.create_string_buffer(2 * n)
    core.CFStringGetCharacters(s, Range(0, n), out)
    core.CFRelease(s)
    return out.raw.decode("utf-16-le")


def main():
    kinds = np.fromfile(SOURCE / "train.kind.bin", np.int32)
    texts = (SOURCE / "train.txt").read_text().split("\n")
    with open(WORK / "romanised.tsv", "w") as f:
        for i in np.flatnonzero(kinds == OTHER):
            spellings = {re.sub(r"['ʼ`~]", "", icu(texts[i]))}
            if re.search("[а-яіїєў]", texts[i]):
                spellings.add(icu(texts[i].translate(CYRILLIC)))
            print(i, *sorted(re.sub(r"\s+", " ", s) for s in spellings), sep="\t", file=f)


if __name__ == "__main__":
    main()
