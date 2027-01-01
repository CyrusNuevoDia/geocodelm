"""Decode the little-endian WKB points shared by Layercake and Overture."""

import numpy as np
import pyarrow.compute as pc


def microdegrees(geometry):
    if (
        geometry.null_count
        or pc.any(pc.not_equal(pc.binary_length(geometry), 21)).as_py()
    ):
        raise ValueError("Expected non-null, 21-byte WKB points")
    dtype = np.dtype([("prefix", "S5"), ("xy", "<f8", (2,))])
    raw = np.frombuffer(
        geometry.buffers()[2], dtype, count=len(geometry), offset=geometry.offset * 21
    )
    if not np.all(raw["prefix"] == b"\x01\x01"):
        raise ValueError("Expected little-endian, two-dimensional WKB points")
    return np.round(raw["xy"] * 1e6).astype("int32")
