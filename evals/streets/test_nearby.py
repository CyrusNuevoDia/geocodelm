"""Exercise the directory writer and reader together, with no planet data."""

import subprocess
import unittest
from pathlib import Path

import orjson
from nearby import encode


def row(key, lat, lon, cc="GB", radius=5000):
    return {
        "id": str(key),
        "lat": str(lat),
        "lon": str(lon),
        "cc": cc,
        "metres": str(radius),
        "bytes": "32000" if radius else "0",
        "inside": "1" if radius else "0",
        "file": f"{cc}/{key}.gca" if radius else "",
    }


def select(data, points):
    code = """
      import { readFileSync } from "node:fs"
      import { openDirectory } from "./nearby.mjs"
      const route = openDirectory(readFileSync(0))
      console.log(JSON.stringify(JSON.parse(process.argv[1]).map(args => route(...args)?.file ?? null)))
    """
    n, k, buf = encode(data)
    assert n == len(data)
    assert k == sum(bool(r["file"]) for r in data)
    out = subprocess.check_output(
        ["node", "--input-type=module", "-e", code, orjson.dumps(points).decode()],
        cwd=Path(__file__).parent,
        input=buf,
    )
    return orjson.loads(out)


class Routing(unittest.TestCase):
    def test_closest_covering_center_and_border(self):
        centers = [
            row(90, 0, -0.03),
            row(1, 0, 0.01, radius=100),
            row(2, 0, 0.01, "FR"),
            row(3, 0, 0, radius=0),
        ]
        self.assertEqual(
            select(
                centers,
                [
                    [0, 0],
                    [0, 0, "GB"],
                    [0.01, 0],
                    [0.01, 0, "FR"],
                    [0, 0, "US"],
                    [-1, 0],
                ],
            ),
            ["FR/2.gca", "GB/90.gca", "GB/1.gca", "FR/2.gca", None, None],
        )

    def test_wrap_latitude_band_and_duplicate_ids(self):
        data = [row(77, -43.1, -179.99999, "NZ"), row(42, 75, 0, "NO")]
        self.assertEqual(
            select(
                data, [[179.99999, -43.1], [0, 75.0449], [0, 75.0450], [0, 74.9551]]
            ),
            ["NZ/77.gca", "NO/42.gca", None, "NO/42.gca"],
        )
        with self.assertRaises(AssertionError):
            encode([*data, data[1]])
