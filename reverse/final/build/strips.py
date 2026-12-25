"""python reverse/final/build/strips.py <package folder>

Runs test/strips.ts and looks at the town strips it calls wrong once more. That test knows only the benchmark's towns, so
a municipality added here (build/areas.py) that is a rectangle, as in Saskatchewan, is a wrong strip to it. A strip counts
as real if Overture's outline of the place named holds most of it. Exits with 1 if any other strip is wrong.
"""
import re, subprocess, sys

import numpy as np

from world import ROOT, World

listing = subprocess.run(["node", "reverse/final/test/strips.ts", sys.argv[1], "--list"], cwd=ROOT, capture_output=True, text=True).stdout
print("\n".join(line for line in listing.splitlines() if not line.startswith("town ")))
number = r"(-?[\d.]+)"
found = re.findall(rf"^town \S+, {number} to {number} north, {number} to {number} east: says (.*), (\w\w), is ", listing, re.M)
world, wrong = World(), 0
for south, north, west, east, name, country in found:
    south, north, west, east = map(float, (south, north, west, east))
    part = np.linspace(0.05, 0.95, 19)
    lat, lng = (np.full(19, (south + north) / 2), west + part * (east - west)) if east - west > north - south else (south + part * (north - south), np.full(19, (west + east) / 2))
    held = np.mean([any(world.gaps[a]["place_name"] == name for a in row if a >= 0) for row in world.gap_layer.containing(lat, lng, 4)])
    if held < 0.6:
        wrong += 1
        print(f"wrong: {name}, {country}, {south} to {north} north, {west} to {east} east: its outline holds {held:.0%}")
print(f"{sys.argv[1]}: of {len(found)} town strips that test/strips.ts calls wrong, {len(found) - wrong} are areas added here and {wrong} are wrong")
sys.exit(wrong > 0 or bool(re.search(r"^(country|region) \S+, ", listing, re.M)))
