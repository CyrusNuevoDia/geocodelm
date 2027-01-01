import gzip
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from prospective import extract


class HourlyCohort(unittest.TestCase):
    def test_birth_and_cutoff(self):
        tags = '<tag k="addr:housenumber" v="3"/><tag k="addr:street" v="Square"/><tag k="addr:city" v="Port"/>'

        def node(key, version, at, body=tags):
            return f'<node id="{key}" version="{version}" lat="50" lon="-1" timestamp="{at}">{body}</node>'

        before = "2026-12-31T22:59:59Z"
        start = "2026-12-31T23:00:00Z"
        later = "2027-01-01T00:00:00Z"
        end = "2027-01-01T03:00:00Z"
        xml = "".join(
            [
                '<osmChange version="0.6"><create>',
                node(1, 1, before),
                node(2, 1, start),
                node(3, 1, start, ""),
                node(4, 1, start),
                node(5, 1, start),
                node(6, 1, later, '<tag k="addr:housename" v="Museum"/>'),
                node(7, 1, end),
                "</create><modify>",
                node(1, 2, later),
                node(2, 2, end, ""),
                node(3, 2, later),
                node(4, 3, later, ""),
                node(4, 2, later),
                "</modify><delete>",
                node(5, 2, later, ""),
                "</delete></osmChange>",
            ]
        )
        with TemporaryDirectory() as d:
            path = Path(d) / "changes.osc.gz"
            path.write_bytes(gzip.compress(xml.encode()))
            rows, info = extract([path])
        self.assertEqual([r["index"] for r in rows], [2, 3])
        self.assertEqual(info["addressed"], 5)
        self.assertEqual(
            [info[k] for k in ("deleted", "removed", "incomplete")], [1, 1, 1]
        )
        self.assertEqual(info["largestLocality"], 2)
        self.assertEqual(rows[0]["q"], "Square 3, Port")
