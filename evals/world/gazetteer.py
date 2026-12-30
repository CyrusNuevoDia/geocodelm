"""GeoNames' settlements, for saying which right answers can't be trusted. No geocoder of ours is asked."""
import collections, re, unicodedata


def fold(s):
    s = "".join(c for c in unicodedata.normalize("NFKD", s.lower().replace("ı", "i").replace("ł", "l").replace("đ", "d").replace("ø", "o").replace("ß", "ss")) if not unicodedata.combining(c))
    return " ".join(re.sub(r"[^\w]+", " ", s).split())


STATE_WORDS = re.compile(r"\b(state|province|region|governorate|district|department|prefecture|sheng|oblast|county|estado|provincia|de|of|the)\b")
state = lambda s: " ".join(STATE_WORDS.sub(" ", fold(s)).split())


class Gazetteer:
    def __init__(self):
        self.at, self.named = {}, collections.defaultdict(list)
        self.states = collections.defaultdict(dict)
        for l in open("datasets/geonames/admin1CodesASCII.txt"):
            code, name, ascii_, _ = l.rstrip("\n").split("\t")
            country, admin = code.split(".", 1)
            for n in (name, ascii_):
                self.states[country][state(n)] = admin
        for l in open("datasets/geonames-all/populated.tsv"):
            f = l.split("\t")
            if f[7] in ("PPLH", "PPLQ", "PPLW"):
                continue
            place = (float(f[4]), float(f[5]), f[10], int(f[14] or 0), f[7] == "PPLX")
            self.at[f[8], round(place[0], 5), round(place[1], 5)] = place
            for n in {fold(n) for n in (f[1], f[2], *f[3].split(","))}:
                if n:
                    self.named[f[8], n].append(place)

    def doubt(self, country, lat, lng, city, region):
        """Why a registry's point may be the wrong place of that name, or None."""
        place = self.at.get((country, round(lat, 5), round(lng, 5)))
        if not place:
            return None
        states = self.states[country]
        for text, why in ((region, "outside the typed state"), (city, "a village named like the state")):
            admin = states.get(state(text)) if text else None
            if admin and admin != place[2]:
                return why
        if any(p[3] >= 10 * max(place[3], 1000) and (abs(p[0] - lat) > 0.25 or abs(p[1] - lng) > 0.25) for p in self.named[country, fold(city)]):
            return "a far larger town has that name"
        return None

    def also(self, country, lat, lng, text):
        """Whether an address also names a sizeable place in the same area, so that the answer could rightly be that one. "Bodrum, Muğla" does."""
        words = fold(text).split()
        names = {" ".join(words[i : i + n]) for n in (1, 2, 3) for i in range(len(words) - n + 1)}
        for run in re.findall(r"[\u4e00-\u9fff]+", text):
            names |= {run[i : i + n] for n in (2, 3, 4) for i in range(len(run) - n + 1)}
        for name in names:
            if len(name) > 3 or re.search(r"[\u4e00-\u9fff]", name):
                for p in self.named.get((country, name), ()):
                    if p[3] >= 15000 and 0.25 < max(abs(p[0] - lat), abs(p[1] - lng)) < 2:
                        return "it also names a smaller place"
        return None

    def only(self, country, city):
        """Where a town is, if the country has one of that name or one that is ten times larger than the rest. Otherwise says why not."""
        found = self.named[country, fold(city)]
        if not found:
            return "not in GeoNames"
        top = max(found, key=lambda p: p[3])
        others = [p for p in found if abs(p[0] - top[0]) > 0.25 or abs(p[1] - top[1]) > 0.25]
        if others and top[3] < 10 * max(1000, max(p[3] for p in others)):
            return "several of that name"
        return top[:2]
