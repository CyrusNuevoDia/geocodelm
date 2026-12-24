# bash page/reverse.sh <out dir>   The page's reverse package: the 2 MB one with a repaired reader.
#
# It fills a grid by walking along lines and carrying the label on from cell to cell, which went wrong in two ways, each
# spoiling a strip 0.2 degrees thick up to the next border:
#   - A line can pass exactly through a border's corner, and a tie then decides the side. Lines half a unit off can't.
#   - Simplified borders can cross over each other, so the last one met may not be the innermost. Counting every label
#     entered and left gives the same answer in any order.
# The file was written with the old reader, which guessed each town's region while packing, so opening it still needs the
# old way once. A rebuilt package won't.
set -e
out=$1; copy=/tmp/reverse-table; rm -rf $copy; mkdir -p $copy $out; cp -RL reverse/table/src reverse/table/build $copy/; mkdir -p $copy/work
python3 - $copy/src <<'PY'
import sys
COUNTED = """  void recount() {
    off = 0.5;
    struct { u32 label; int times; } in[64];
    for (int y = 0; y < UP; y++) {
      int used = 1;
      double line = y * CELL - off;
      in[0] = {0, 1};
      auto count = [&](u32 label, int by) {
        int i = 0;
        while (i < used && in[i].label != label) i++;
        if (i == used) { if (used == 64) return; in[used++] = {label, 0}; }
        if (!(in[i].times += by)) in[i] = in[--used];
      };
      for (int x = 0; x < ACROSS; x++) {
        int cell = y * ACROSS + x, best = 0;
        for (int i = 1; i < used; i++) if (in[i].times > in[best].times) best = i;
        corner[cell] = used ? in[best].label : 0;
        for (u32 k = starts[cell]; k < starts[cell + 1]; k++) {
          u32 i = segments[k];
          int x0 = near(xs[i], x * CELL), x1 = near(xs[i + 1], x0), y0 = near(ys[i], y * CELL), y1 = near(ys[i + 1], y0);
          if ((y0 <= line) == (y1 <= line)) continue;
          double at = x0 + (line - y0) * (x1 - x0) / (y1 - y0);
          if (at < x * CELL || at >= (x + 1) * CELL) continue;
          const Chain &c = chains[owner(i)];
          count(y1 > y0 ? c.right : c.left, 1), count(y1 > y0 ? c.left : c.right, -1);
        }
      }
    }
  }

"""
def edit(name, pairs):
    p = f"{sys.argv[1]}/{name}"; s = open(p).read()
    for a, b in pairs:
        assert s.count(a) == 1, (name, a, s.count(a)); s = s.replace(a, b)
    open(p, "w").write(s)
edit("locate.h", [
    ("  u32 *starts, *corner, *segments;", "  u32 *starts, *corner, *segments;\n  double off = 0;"),
    ("double floor_y = by, best", "double floor_y = by - off, best"),
    ("  // The land nearest to a point at sea", COUNTED + "  // The land nearest to a point at sea"),
    ("return beside((lng + 180) * 2000, ", "return beside((lng + 180) * 2000 + 1.0 / 1024, "),
])
edit("map.cpp", [("  loose.build(", "  map.recount();\n  loose.build(")])
PY
# In the cloud the linker is wasm-ld rather than the one that comes with Rust.
linker=$(ls /usr/bin/wasm-ld* /usr/lib/llvm*/bin/wasm-ld 2>/dev/null | head -1)
sed -i "s#^.*-flavor wasm #$linker #" $copy/build/wasm.sh
(cd $copy && sh build/wasm.sh)
cp $copy/work/map.wasm $out/map.wasm
cp -L reverse/table/2mb/dist/map.bin reverse/table/2mb/dist/index.js $out/
