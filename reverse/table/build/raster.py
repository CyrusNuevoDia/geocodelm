"""python build/raster.py <1 or 2>

Labels the world on a raster with cells of 1/2000 or 2/2000 degree, spending points only where an outline passes.

Writes work/raster<cell>/: blocks.npy (touched block numbers), cells.npy (64 labels each), runs.npy + run_labels.npy (uniform
stretches between them), pairs.json (country and region of each pair id). A label is pair << 18 | place + 1, 0 is sea.
"""
import ctypes, json, sys, time
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "labels"))
from labels import Labels, pointer

CELL = int(sys.argv[1])  # raster units per cell
OUT = HERE.parent / f"work/raster{CELL}"
OUT.mkdir(parents=True, exist_ok=True)
UNITS, SIDE = 2000, 8  # units per degree, cells per block side
BLOCK = CELL * SIDE
WIDTH, HEIGHT = 360 * UNITS // BLOCK, 180 * UNITS // BLOCK
CHUNK = 1 << 16

began = time.time()
truth = Labels()
lib = ctypes.CDLL(str(HERE.parent / "work/touch.dylib"))
touched = np.zeros(WIDTH * HEIGHT, np.uint8)
for layer in (truth.town_layer, truth.region_layer, truth.country_layer, truth.unnamed_layer):
    xy, rings, areas = (np.ascontiguousarray(a) for a in layer.keep)
    first, last = areas[0], areas[-1]
    used = np.ascontiguousarray(rings[first : last + 1])
    lib.touch(pointer(xy), pointer(used), ctypes.c_int64(len(used) - 1), BLOCK, WIDTH, HEIGHT, pointer(touched))
blocks = np.flatnonzero(touched)
print("touched blocks", len(blocks), round(time.time() - began), "s", flush=True)

places, place_of = np.unique(truth.place[:-1], return_inverse=True)
place_of = np.append(place_of, -1).astype(np.int64)
pairs = np.full((len(truth.countries) + 1, len(truth.regions) + 1), -1, np.int64)
names = [[-1, -1]]


def label(lat, lng):
    a = truth.label(lat, lng)
    country, region = a["country"], a["region"]
    pair = pairs[country, region]
    if (pair < 0).any():
        for c, r in {(int(c), int(r)) for c, r in zip(country[pair < 0], region[pair < 0])}:
            if c < 0:
                pairs[c, r] = 0
            else:
                pairs[c, r] = len(names)
                names.append([c, r])
        pair = pairs[country, region]
    return np.where(country < 0, 0, pair << 18 | place_of[a["town"]] + 1).astype(np.uint32)


at = (np.arange(SIDE) + 0.5) * CELL / UNITS
cells = np.empty((len(blocks), SIDE * SIDE), np.uint32)
for i in range(0, len(blocks), CHUNK):
    b = blocks[i : i + CHUNK]
    lat = (b // WIDTH * BLOCK / UNITS - 90)[:, None, None] + at[None, :, None]
    lng = (b % WIDTH * BLOCK / UNITS - 180)[:, None, None] + at[None, None, :]
    lat, lng = np.broadcast_arrays(lat, lng)
    cells[i : i + CHUNK] = label(lat.ravel(), lng.ravel()).reshape(len(b), -1)
    if i // CHUNK % 10 == 0:
        print(i, len(blocks), round(time.time() - began), "s", flush=True)

# A run starts after a touched block or at the start of a row, and lasts until the next touched block.
flat = touched.astype(bool)
starts = ~flat
starts[1:] &= flat[:-1]
starts[np.arange(HEIGHT, dtype=np.int64) * WIDTH] |= ~flat[np.arange(HEIGHT, dtype=np.int64) * WIDTH]
runs = np.flatnonzero(starts)
half = BLOCK / 2 / UNITS
run_labels = np.concatenate([label(r // WIDTH * BLOCK / UNITS - 90 + half, r % WIDTH * BLOCK / UNITS - 180 + half) for r in np.array_split(runs, max(1, len(runs) // 2_000_000))])
for name, a in {"blocks": blocks, "cells": cells, "runs": runs, "run_labels": run_labels, "places": places}.items():
    np.save(OUT / f"{name}.npy", a)
(OUT / "pairs.json").write_text(json.dumps(names))
print("runs", len(runs), "pairs", len(names), round(time.time() - began), "s")
