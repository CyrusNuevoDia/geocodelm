import unittest

import numpy as np
from check_routes import check_shard
from index_names import ROW, compact, winners


class RouteTests(unittest.TestCase):
    def test_address_conflicts(self):
        data = np.array(
            [
                # A better source outranks support and distance.
                (0, 8192, 2, 1, 3),
                (0, 8192, 2, 1, 3),
                (0, 990, 2, 1, 4),
                # Among equals, take the most supported block with its best rank.
                (0, 0, 2, 2, 3),
                (0, 1, 2, 2, 5),
                (0, 2, 2, 2, 5),
                # Then the nearest town. Resolve the last tie by block.
                (0, 30, 2, 3, 1),
                (0, 20, 2, 3, 2),
                (0, 20, 2, 3, 3),
                # Same tag in different buckets and a nonnumeric house key.
                (1, 0, 2, 1, 0),
                (1, 0, 2, 2**32 - 1, 7),
            ],
            dtype=ROW,
        )
        for order in (data, data[::-1]):
            self.assertEqual(winners(order)["block"].tolist(), [4, 5, 2, 0, 7])
            counts, groups, cuts, n = compact(order, 0)
            self.assertEqual(n, 5)
            self.assertEqual(counts[:2].tolist(), [1, 1])
            self.assertEqual(groups.tolist(), [[2, 0], [2, 3]])
            self.assertEqual(
                cuts.tolist(), [[3, 4], [2, 5], [3, 2], [2, 0], [2**32 - 1, 7]]
            )

    def test_compression_and_exhaustive_audit(self):
        for n in (0, 1, 2, 18, 19, 500):
            rows = np.array(
                [(1, 0, 32, i * 3, i % 4) for i in range(n)]
                + [(1, 3, 32, i * 3 + 1, i % 4) for i in range(n)]
                + [(0, 1, 7, 0, 90)],
                dtype=ROW,
            )
            counts, groups, changes, keys = compact(rows, 0)
            slots = np.cumsum(np.r_[0, counts])
            counts, offset, _ = check_shard(rows, slots, groups, changes, 0)
            self.assertEqual(counts["keys"], 2 * n + 1)
            self.assertEqual(keys, len(rows))
            self.assertEqual(offset, n if n > 1 else 0)
            groups[0, 1] = 0x80000000 | 5
            with self.assertRaises(AssertionError):
                check_shard(rows, slots, groups, changes, 0)
