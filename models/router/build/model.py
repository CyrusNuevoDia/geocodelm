"""python models/router/build/model.py <name> [known] [out] : a trained model and what it knows by heart (known-<names>.bin) as datasets/packs/router/models/<out>.bin.
Without [known] it gets the postcodes and no names, which is right only for a model trained that way."""
import sys
import numpy as np
D = "datasets/packs/router"
name, *given = sys.argv[1:]
out = given[1] if len(given) > 1 else name
if given: known = np.fromfile(f"{D}/{given[0]}.bin", np.uint8)
else:
    postcodes = np.fromfile(f"{D}/codes.bin", np.uint8)
    known = np.concatenate([np.array([len(postcodes)], "<u4").view(np.uint8), postcodes, np.array([1, 0], "<u4").view(np.uint8), np.zeros(2, np.uint8)])
m = np.load(f"{D}/models/{name}.npz")
q, scale, aw, ab, bw, bb, u_ = (m[k] for k in ("q", "scale", "aw", "ab", "bw", "bb", "u"))
aw = aw * scale  # the runtime sums whole numbers
first = np.abs(aw).max(1) / 127
rows, dim = q.shape
hidden, levels = len(ab), int(-q.min())
codes = sorted(l.split("\t")[0] for l in open("datasets/geonames/countryInfo.txt", encoding="utf8") if l[0] != "#" and l.strip())
boxes = {c: [[], []] for c in codes}
for l in open("datasets/geonames/cities500.txt", encoding="utf8"):
    c = l.split("\t")
    if c[8] in boxes: boxes[c[8]][0].append(float(c[4])); boxes[c[8]][1].append(float(c[5]))
def box(c):
    lat, lng = boxes[c]
    if not lat: return [9000, 0, 9000, 0]
    # The date line runs through Fiji, Kiribati, New Zealand, Russia and the United States.
    if max(lng) - min(lng) > 300: lng = [x + 360 if x < (0 if c != "US" else -400) else x for x in lng]
    s, n = np.quantile(lat, [0.005, 0.995]); w, e = np.quantile(lng, [0.005, 0.995])
    return [round(100 * v) for v in (s, w, n, e)]
last = np.abs(bw).max(0) / 127
head = np.array([3, int(np.log2(rows)), dim, hidden, levels, len(codes), 0, 0], np.uint32)
weights = np.array([1, 1, 0.6, 0.4, 0.5, 0.98, 100, 5], np.float32)  # until build/fit.ts sets them
u = (q.astype(np.int16) + levels).astype(np.uint8).reshape(-1)
parts = [head, weights, np.frombuffer("".join(codes).encode(), np.uint8), np.array([box(c) for c in codes], np.int16).reshape(-1), (u_ * scale).astype(np.float32), first.astype(np.float32), last.astype(np.float32),
         ab.astype(np.float32), bb.astype(np.float32), np.round(aw / first[:, None]).astype(np.int8).reshape(-1), np.round(bw / last).astype(np.int8).T.reshape(-1), (u[::2] | u[1::2] << 4),
         known]
raw = b""
for p in parts:
    raw += b"\0" * (-len(raw) % p.dtype.itemsize) + p.tobytes()
open(f"{D}/models/{out}.bin", "wb").write(raw)
print(out, rows, dim, hidden, levels, len(codes), len(raw))
