"""Border bytes and accuracy on fresh points, without packaging."""
import pickle, time

from codec import *
from pack import load_nets, quantised


def points(atlas, seed=4242):
    path = HERE / "work/judge.pkl"
    if not path.exists():
        rng = np.random.default_rng(seed)
        path.write_bytes(pickle.dumps({"people": atlas.people(rng, 60000), "land": atlas.land(rng, 60000), "town border": atlas.border(rng, 30000), "region border": atlas.border(rng, 30000, 5.0, 1)}))
    return pickle.loads(path.read_bytes())


def judge(atlas, seen, sets, sample=None):
    """Border KB and the share of labels right per set. sample: only every nth tile, scaled up."""
    ids, ks = tiles(atlas, seen)
    joined = tuple(np.concatenate([s[i] for s in sets.values()]) for i in range(3))
    tile = tile_of(joined[0], joined[1])[0]
    if sample:
        ids, ks = ids[::sample], ks[::sample]
    began = time.time()
    jobs, _, answers, _ = work(ids, ks, 0, joined)
    judged = np.isin(tile, ids)
    size = sum(j.bytes for j in jobs) / 1000 * (sample or 1)
    out, at = {"KB": round(size), "s": round(time.time() - began), "bad": sum(j.mismatch for j in jobs)}, 0
    out["KB by level"] = [round(sum(j.bits[level] for j in jobs) / 8000 * (sample or 1)) for level in range(12)]
    for name, s in sets.items():
        mine = slice(at, at := at + len(s[0]))
        ok = answers[mine] == s[2]
        out[name] = round(100 * float(ok[judged[mine]].mean()), 2)
        town = judged[mine] & (s[2] < atlas.n)
        out[name + " town"] = round(100 * float(ok[town].mean()), 2)
    return out, answers
