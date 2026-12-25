"""python bench/points.py [check]

Ten times the reverse benchmark's points, by reverse/labels/sample.py's own rules with new seeds:
data/reverse/dev-large.jsonl and data/reverse/held-large.jsonl. With check, draws the two small sets again into a
temporary folder and says whether they still come out the same.
"""
import hashlib, sys, tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "reverse/labels"))
import sample

if sys.argv[1:] == ["check"]:
    kept = sample.DATA
    sample.DATA = Path(tempfile.mkdtemp())
    sample.main()
    for split in sample.SEEDS:
        old, new = (hashlib.sha256((folder / f"{split}.jsonl").read_bytes()).hexdigest() for folder in [kept, sample.DATA])
        print(split, "identical" if old == new else f"DIFFERENT: {old} was {new} now")
else:
    sample.SEEDS = {"dev-large": 20261225, "held-large": 7_301_999}
    sample.SIZES = {kind: 10 * size for kind, size in sample.SIZES.items()}
    sample.main()
