"""Run from the checkout root with datasets/streets/.venv/bin/python3 -B evals/streets/test_rivals.py."""

import unittest

import orjson
from rivals import blind, model_outcomes, outcome, rival_outcome, summarize

ADDRESS = {
    "id": "address-9",
    "index": 9,
    "kind": "address",
    "x": 0,
    "y": 0,
    "number": "12B",
    "q": "  Test 12B ",
}
MISS = {"id": "miss-8", "index": 8, "kind": "miss", "q": "nonexistent"}


class RivalScoring(unittest.TestCase):
    def test_runner_inputs(self):
        forward = blind(ADDRESS)
        self.assertEqual(set(forward), {"id", "q"})
        self.assertNotEqual(forward["id"], ADDRESS["id"])
        self.assertEqual(forward["q"], ADDRESS["q"])
        reverse = blind(dict(ADDRESS, kind="reverse", x=0.123456789, y=-0.123456789))
        self.assertEqual(set(reverse), {"id", "lon", "lat"})
        self.assertEqual((reverse["lon"], reverse["lat"]), (0.1234568, -0.1234568))

    def test_same_candidate_and_radius(self):
        wrong = (0, 0, "12")
        far = (0.001, 0, "12B")
        result = outcome(ADDRESS, [wrong, far])
        self.assertEqual(result["top1"], 1)
        self.assertEqual(result["house5_norm"], 0)
        right = (0, 0.00089, " 12b ")
        self.assertEqual(outcome(ADDRESS, [far, right])["house5"], 1)
        self.assertEqual(outcome(ADDRESS, [far] * 5 + [right])["top5"], 0)
        self.assertEqual(outcome({"kind": "typo", "x": 0, "y": 0}, [far])["top1"], 1)

    def test_house_equivalence(self):
        for number in ("3/12b号; 2", "12b番地", "12b, 2", "12B호"):
            result = outcome(ADDRESS, [(0, 0, number)])
            self.assertEqual((result["house1"], result["house1_norm"]), (0, 1))
        self.assertEqual(outcome(ADDRESS, [(0, 0, "１２B")])["house1_norm"], 0)
        self.assertEqual(outcome(ADDRESS, [(0, 0, None)])["house1_norm"], 0)

    def test_miss_and_error_denominators(self):
        queries = [MISS, MISS, ADDRESS, ADDRESS]
        results = [
            outcome(MISS, []),
            outcome(MISS, [(0, 0, "")]),
            rival_outcome(
                ADDRESS,
                {
                    "Hits": None,
                    "Error": "",
                    "Status": 503,
                    "Sent": 0,
                    "Incomplete": False,
                },
            ),
            rival_outcome(
                ADDRESS,
                {
                    "Hits": [[0, "", 0, 0, 0, "12B"]],
                    "Error": "",
                    "Status": 200,
                    "Sent": 1,
                    "Incomplete": True,
                },
            ),
        ]
        scores = summarize(queries, results)
        self.assertEqual(scores["miss"]["false_positives"], 1)
        all_rows = scores["all"]
        self.assertEqual(
            (all_rows["n"], all_rows["top1"], all_rows["house_n"]), (4, 1, 2)
        )
        for key in ("empty", "fail", "drops", "incomplete", "house1_norm"):
            self.assertEqual(all_rows[key], 1)

    def test_validated_model_join(self):
        row = {
            "id": blind(ADDRESS)["id"],
            "hits": [{"lon": 0, "lat": 0, "number": "12B"}],
        }
        error = {"id": blind(MISS)["id"], "hits": [], "error": "timeout"}
        data = orjson.dumps(row) + b"\n" + orjson.dumps(error)
        scores = summarize([ADDRESS, MISS], model_outcomes([ADDRESS, MISS], data))
        self.assertEqual(scores["address"]["house1_norm"], 1)
        self.assertEqual(scores["miss"]["fail"], 1)
        with self.assertRaises(ValueError):
            list(model_outcomes([MISS, ADDRESS], data))
        with self.assertRaises(ValueError):
            list(model_outcomes([ADDRESS], data))
        for invalid in (
            [],
            [dict(row, hits=row["hits"] * 6)],
            [dict(row, hits=[{"lon": 3, "lat": 91}])],
        ):
            with self.assertRaises(ValueError):
                list(model_outcomes([ADDRESS], b"\n".join(map(orjson.dumps, invalid))))


if __name__ == "__main__":
    unittest.main()
