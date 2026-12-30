"""Case folding for names. A letter that starts a word is a capital unless marked, any other only when marked."""
import re

STARTS = " -'’‘ʻ(/."


def fold(name):
    out = []
    for i, c in enumerate(name):
        first = i == 0 or name[i - 1] in STARTS
        low = c.lower()
        if len(low) == 1 and low.upper() != low and len(low.upper()) == 1 and low.upper().lower() == low and c in (low, low.upper()):
            expected = low.upper() if first else low
            out.append(("" if c == expected else "\x01") + low)
        else:
            out.append(c)
    return "".join(out)


def unfold(text):
    def fix(m):
        before, mark, letter = m.groups()
        return before + (letter if (before == "" and m.start() > 0) != bool(mark) or (before != "" or m.start() == 0) == bool(mark) else letter.upper())

    out, i = [], 0
    while i < len(text):
        mark = text[i] == "\x01"
        i += mark
        c = text[i]
        first = not out or out[-1] in STARTS
        out.append(c.upper() if first != mark and len(c.upper()) == 1 else c)
        i += 1
    return "".join(out)
