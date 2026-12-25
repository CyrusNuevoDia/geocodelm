"""python collect.py <size> <one in n decisions> [key=value ...]: writes training examples for that size to work/records-<size>.npy."""
import sys

from config import *

if __name__ == "__main__":
    size, rate = sys.argv[1], int(sys.argv[2])
    atlas = Atlas()
    rng = np.random.default_rng(77)
    parts = [atlas.people(rng, 900_000), atlas.land(rng, 500_000), atlas.border(rng, 700_000), atlas.border(rng, 200_000, 5.0, 1)]
    shape(atlas, **options(size, sys.argv[3:]))
    points = tuple(np.concatenate([p[i] for p in parts]) for i in range(2))
    points += (atlas.label(*points),)
    ids, ks = tiles(atlas, grid(atlas))
    jobs, _, _, records = work(ids, ks, 1, points, rate, True)
    records = np.concatenate(records)
    np.save(f"work/records-{size}.npy", records)
    print("records by scorer", np.bincount(records["which"]), "extras", sum(j.extras for j in jobs))
