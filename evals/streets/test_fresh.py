"""Synthetic cases only. Run with datasets/streets/.venv/bin/python -B evals/streets/test_fresh.py."""

import unittest
from io import BytesIO

import orjson
from fresh import requests, score, score_row


def fixture(index=1):
    return {
        "index": index,
        "number": "4B",
        "street": "Test",
        "x": 0,
        "y": 1,
        "q": "Test 4B, Example",
    }


class FutureReplay(unittest.TestCase):
    def test_separate_endpoints(self):
        rows = [fixture(), fixture(2)]
        forward = list(map(orjson.loads, requests(rows, "forward")))
        reverse = list(map(orjson.loads, requests(rows, "reverse")))
        self.assertEqual(len({r["id"] for r in forward + reverse}), 4)
        self.assertEqual(set(forward[0]), {"id", "q"})
        self.assertEqual(set(reverse[0]), {"id", "lon", "lat"})
        self.assertEqual(list(map(orjson.loads, requests(rows, "forward"))), forward)

    def test_exact_labels_require_one_candidate_in_range(self):
        row = fixture()
        request = orjson.loads(next(requests([row], "forward")))
        hit = {"lon": 0, "lat": 1, "street": "Test", "number": "4B"}

        def result(*hits):
            return score_row(row, orjson.dumps({"id": request["id"], "hits": hits}))

        first = result(
            dict(hit, number=" 4b "), dict(hit, street="Other"), dict(hit, lat=2)
        )
        self.assertEqual(
            (first["house1"], first["house1_literal"], first["house5_literal"]),
            (1, 0, 1),
        )
        self.assertEqual(first["strict5"], 0)
        normalized = result(dict(hit, number="4B号"), hit)
        self.assertEqual((normalized["house1_norm"], normalized["house1"]), (1, 0))
        self.assertEqual((normalized["strict1"], normalized["strict5"]), (0, 1))
        self.assertEqual(result(hit)["strict1"], 1)

    def test_reject_wrong_id_and_missing_or_extra_rows(self):
        rows = [fixture()]
        request = orjson.loads(next(requests(rows, "reverse")))
        line = orjson.dumps({"id": request["id"], "hits": []}) + b"\n"
        for invalid in (b"", line * 2, b'{"id":"other","hits":[]}'):
            with self.assertRaises(ValueError):
                score(rows, BytesIO(invalid))


if __name__ == "__main__":
    unittest.main()
