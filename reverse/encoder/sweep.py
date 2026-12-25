"""python sweep.py <weights> <every nth tile> size[,key=value...] ..."""
import sys

from judge import *
from config import *
from pack import spelling, town_columns, numbers

atlas = Atlas()
load_nets(quantised(np.load(sys.argv[1]))[2])
drawn, last = points(atlas), None
for spec in sys.argv[3:]:
    size, *changes = spec.split(",")
    chosen = options(size, changes)
    shape(atlas, **chosen)
    if atlas.wanted is not last:
        last = atlas.wanted
        sets = {name: (lat, lng, atlas.label(lat, lng)) for name, (lat, lng, _) in drawn.items()}
        seen, names = grid(atlas), len(spelling(atlas)[0]) / 1000  # mixed, so 75 KB low for the sizes that ship plain names
    columns = sum(len(numbers(v)) for v in town_columns(atlas).values()) / 1000
    result, _ = judge(atlas, seen, sets, int(sys.argv[2]))
    print(spec, "total", round(result["KB"] + names + columns + 66), "names", round(names), "columns", round(columns), result, flush=True)
