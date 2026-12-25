"""Runs the C codec over tiles, four at a time: collect training examples, encode, and judge points."""
import ctypes, time
from concurrent.futures import ThreadPoolExecutor

import numpy as np

from atlas import *

RECORD = np.dtype([("n", "u1"), ("target", "u1"), ("which", "u1"), ("level", "u1"), ("mask", "<u4", 8), ("dense", "<f4", (8, 12))])


class Job(ctypes.Structure):
    _fields_ = [(k, ctypes.c_int32) for k in ["id", "k", "extras"]] + [("extra", ctypes.c_int32 * 256)] + [
        (k, ctypes.c_int32) for k in ["bytes", "points", "right", "used", "interp_used", "mismatch"]] + [("bits", ctypes.c_double * 12)]


def depths(atlas, finest, land_share=0.5, low=5, high=11):
    """Finer borders where more people live per km2: spacing goes with 1 / sqrt(density). In half levels."""
    density = atlas.crowd / np.maximum(atlas.km2, 0.5) + land_share / 149e6
    return np.clip(np.round(2 * finest + np.log2(density * 1e6)), 2 * low, 2 * high).astype(np.uint8)


def worthwhile(atlas, most, land_share=0.5):
    """The towns whose people and land are worth the most per byte of name, position and border."""
    km2 = np.maximum(atlas.all["km2"], 0.5)
    worth = atlas.all["crowd"] + land_share * km2 / 149e6
    letters = np.array([len(atlas.truth.towns[i]["place_name"].encode()) for i in atlas.all["home"]])
    density = worth / km2
    border = 0.35 * np.sqrt(km2 * density * 1e6) * 4  # finer spacing where people are dense, so more bits a km
    score = worth / (3 + 0.36 * letters + border)
    return score >= np.sort(score)[-most]


def grid(atlas, side=33):
    rows, cols = np.repeat(np.arange(ROWS), COLS), np.concatenate([np.arange(c) for c in COLS])
    fy, fx = np.meshgrid(*[np.linspace(0, 1, side)] * 2, indexing="ij")
    lat = (-90 + (rows[:, None] + fy.ravel()) * 180 / ROWS).clip(-89.99, 89.99)
    lng = (-180 + (cols[:, None] + fx.ravel()) * 360 / COLS[rows][:, None]).clip(-179.999, 179.999)
    return atlas.label(lat.ravel(), lng.ravel()).reshape(len(rows), -1) & ~LEFT_OUT


def tiles(atlas, seen):
    """Tiles with land north of 60 S, and the finest level each could need. The encoder lowers that where it can."""
    rows = np.repeat(np.arange(ROWS), COLS)
    depth = np.append(atlas.depth, np.full(atlas.sea - atlas.n + 1, atlas.world.rural_depth)).astype(int)
    depth[atlas.sea] = 0
    most = np.maximum(depth[seen].max(1), 8)
    np.maximum.at(most, atlas.tile, atlas.depth)
    keep = (seen != atlas.sea).any(1)
    keep[atlas.tile] = True
    ids = np.flatnonzero(keep & (rows * 180 / ROWS - 90 >= -60.5))
    return ids, np.clip(most[ids] // 2 + 1, ctypes.c_int.in_dll(LIB, "COAST").value, K)


def work(ids, ks, mode, points=None, rate=1, between=False):
    """points: (lat, lng, label). Returns jobs, streams, answers and records."""
    answers, order, starts = None, None, np.zeros(len(ids) + 1, int)
    if points is not None:
        tile, fx, fy = tile_of(points[0], points[1])
        order = np.argsort(tile, kind="stable")
        tile, fx, fy, label = tile[order], np.ascontiguousarray(fx[order]), np.ascontiguousarray(fy[order]), np.ascontiguousarray(points[2][order], np.int32)
        starts = np.searchsorted(tile, ids), np.searchsorted(tile, ids + 1)
        answers = np.full(len(order), -1, np.int32)
    out, records = [None] * len(ids), [None] * len(ids)

    def one(i):
        job = Job(id=int(ids[i]), k=int(ks[i]))
        a, b = (int(starts[0][i]), int(starts[1][i])) if points is not None else (0, 0)
        job.points = b - a
        room = 1 << 21
        buffer = ctypes.create_string_buffer(room) if mode == 0 else None
        most = 60000 if mode else 0
        found = np.empty(most, RECORD) if most else None
        middle = np.empty(b - a, RECORD) if between else None
        at = lambda x: ctypes.c_void_p(x.ctypes.data + a * x.itemsize) if points is not None else None
        LIB.tile_work(ctypes.byref(job), mode, buffer, room, *((at(fx), at(fy), at(label), at(answers)) if points is not None else (None,) * 4),
                      pointer(found) if most else None, most, ctypes.c_uint32(rate), pointer(middle) if between else None)
        out[i] = buffer.raw[: job.bytes] if mode == 0 else b""
        records[i] = np.concatenate([x for x in [found[: job.used] if most else None, middle[: job.interp_used] if between else None] if x is not None]) if (most or between) else None
        return job

    with ThreadPoolExecutor(THREADS) as pool:
        jobs = list(pool.map(one, range(len(ids))))
    if points is not None:
        back = np.empty(len(order), np.int32)
        back[order] = answers
        answers = back
    return jobs, out, answers, records
