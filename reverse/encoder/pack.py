"""python pack.py <1mb|2mb|5mb|10mb> <weights.npy> [to=folder] [key=value ...]: encodes the world into <size>/dist and prints where the bytes go."""
import json, shutil, subprocess, sys, time

from codec import *


def quantised(flat):
    scales = np.abs(flat).max(1).astype(float) / 32767
    whole = np.round(flat / scales[:, None]).astype(np.int16)
    return whole, scales, [np.ascontiguousarray(w.astype(float) * s, np.float32) for w, s in zip(whole, scales)]


def load_nets(nets):
    for i, weights in enumerate(nets):
        LIB.net_load(i, pointer(weights))


def recent(size):
    items = list(range(size))
    def place(value):
        at = items.index(int(value))
        items.insert(0, items.pop(at))
        return at
    return place


def numbers(values):
    values = np.ascontiguousarray(values, np.uint32)
    room = len(values) * 6 + 64
    out = ctypes.create_string_buffer(room)
    LIB.numbers_write.restype = ctypes.c_int64
    size = LIB.numbers_write(pointer(values), ctypes.c_int64(len(values)), out, ctypes.c_int64(room))
    return out.raw[:size]


def readable(names):
    latin = [n for n in names if all(ord(c) < 0x250 for c in n)]
    return (latin or names)[0]


def spelling(atlas, mixed=True):
    """Region names, then town names, as one compressed stream, with what the reader needs to open it."""
    rows, grounds = atlas.truth.towns, atlas.regions + atlas.countries
    iso = lambda r: r["accepted"][0] if "accepted" in r else r["country"]
    backgrounds = [(readable(grounds[i]["names"]) if i < len(atlas.regions) else "", iso(grounds[i])) for i in atlas.background_rows]
    countries = list(dict.fromkeys(country for _, country in backgrounds))
    names = [name for name, _ in backgrounds] + [rows[i]["place_name"] for i in atlas.home]
    owner = [countries.index(country) & 255 for _, country in backgrounds]
    owner += [owner[g] for g in atlas.ground]
    text = "".join(name.replace("\n", " ") + "\n" for name in names).encode()
    about = {"letters": len(text), "countries": " ".join(countries), "regions": [sum(country == c for _, country in backgrounds) for c in countries], "mixed": mixed}
    if not mixed:
        return text, about
    out = ctypes.create_string_buffer(len(text) + 64)
    size = LIB.names_write(text, bytes(owner), len(names), out, len(text) + 64)
    return out.raw[:size], about


def town_columns(atlas):
    spots = atlas.morton(atlas.fx, atlas.fy) >> 2 * atlas.blur
    same = np.append(False, atlas.tile[1:] == atlas.tile[:-1])
    region = recent(atlas.sea - atlas.n)
    return {
        "cols": COLS, "counts": np.bincount(atlas.tile, minlength=ROW_START[-1]), "spots": np.where(same, spots - np.append(0, spots[:-1]), spots),
        "people": atlas.shipped_pop() / atlas.pop_step, "depths": atlas.depth, "regions": [region(g) for g in atlas.ground],
    }


def pack(atlas, folder, weights, sets, mixed):
    dist = HERE / folder / "dist"
    shutil.rmtree(dist, ignore_errors=True)
    dist.mkdir(parents=True)
    whole, scales, nets = quantised(np.load(weights))
    load_nets(nets)
    shutil.copy(HERE / "work/codec.wasm", dist / "codec.wasm")
    ids, ks = tiles(atlas, grid(atlas))
    jobs, streams, answers, _ = work(ids, ks, 0, tuple(np.concatenate([s[i] for s in sets.values()]) for i in range(3)))
    assert not any(j.mismatch for j in jobs), "a tile does not decode to what was encoded"
    n, sea, at = atlas.n, atlas.sea, 0
    for name, (lat, lng, label) in sets.items():
        mine, at = answers[at : at + len(lat)], at + len(lat)
        print(f"  {name:14} {100 * (mine == label).mean():.2f}% right natively, towns {100 * (mine == label)[label != label & (LEFT_OUT - 1) | (label < n)].mean():.2f}%")
        np.concatenate([lat, lng, np.where(mine < 0, sea, mine)]).astype(float).tofile(HERE / "work" / f"check-{name.replace(' ', '-')}.f64")
    extra = recent(sea - n + 1)
    columns = town_columns(atlas) | {
        "tiles": np.diff(ids, prepend=0), "fineness": [j.k for j in jobs], "sizes": [j.bytes for j in jobs], "extra_counts": [j.extras for j in jobs],
        "extras": [sea - n + 1 + g if g < n else extra(g - n) for j in jobs for g in j.extra[: j.extras]],
    }
    packed = {k: numbers(v) for k, v in columns.items()}
    spelled, about = spelling(atlas, mixed)
    head = {"towns": n, "sea": sea, "ruralDepth": atlas.world.rural_depth, "coast": ctypes.c_int.in_dll(LIB, "COAST").value, "always": ctypes.c_int.in_dll(LIB, "ALWAYS").value, "blur": atlas.blur, "popStep": atlas.pop_step} | about
    head |= {"scales": scales.tolist(), "columns": [[k, len(columns[k]), len(packed[k])] for k in columns]}
    files = {"head.json": json.dumps(head, separators=(",", ":")).encode(), "weights.bin": whole.tobytes(), "numbers.bin": b"".join(packed.values()), "names.bin": spelled, "borders.bin": b"".join(streams)}
    for name, data in files.items():
        (dist / name).write_bytes(data)
    subprocess.run(["bun", "build", str(HERE / "src/index.ts"), "--target=browser", "--minify", f"--outfile={dist / 'index.js'}"], check=True, capture_output=True)
    print("columns, bytes:", {k: len(v) for k, v in packed.items()})
    return jobs


if __name__ == "__main__":
    from config import options, shape
    from judge import points

    size, weights = sys.argv[1:3]
    folder = next((a[3:] for a in sys.argv[3:] if a.startswith("to=")), size)
    atlas = Atlas()
    sets = points(atlas)
    chosen = options(size, [a for a in sys.argv[3:] if not a.startswith("to=")])
    shape(atlas, **chosen)
    sets = {name: (lat, lng, atlas.label(lat, lng)) for name, (lat, lng, _) in sets.items()}
    began = time.time()
    jobs = pack(atlas, folder, weights, sets, chosen["mixed"])
    print(f"{atlas.n} towns, {len(jobs)} tiles, borders {sum(j.bytes for j in jobs) / 1000:.0f} KB, largest tile {max(j.bytes for j in jobs)} bytes, {time.time() - began:.0f} s")
    size = "const b=require('fs').readFileSync(process.argv[1]);console.log(Math.min(b.length,require('zlib').brotliCompressSync(b).length))"
    for path in sorted((HERE / folder / "dist").iterdir()):
        print(f"  {path.name:14} {int(subprocess.run(['node', '-e', size, str(path)], capture_output=True, text=True).stdout) / 1000:8.1f} KB")
