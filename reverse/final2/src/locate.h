// Which label is at a point: the borders crossed on the way there from the corner of its cell, whose label is known.
#pragma once
#include "codec.h"

const int CELL = 400, ACROSS = WIDE / CELL, UP = TALL / CELL;

// The cosine of a latitude in units, without a maths library.
static inline double cosine(double y) {
  double turn = (y / 2000 - 90) * 0.017453292519943295, t = turn * turn;
  return 1 - t / 2 + t * t / 24 - t * t * t / 720 + t * t * t * t / 40320;
}

struct Map {
  const uint16_t *xs, *ys;
  const Chain *chains;  // one extra at the end, holding the point count
  u32 chain_count;
  u32 *starts, *corners, *tangles, *tangled, *runs;  // a run is up to 256 segments one after another: the first one, and in the low byte how many follow

  // Points keep 16 bits. A segment is never far from the cell that lists it, so the rest follows from the cell.
  static int near(uint16_t low, int about) { return about + int16_t(low - uint16_t(about)); }

  // Calls use(cell, first, count) for the stretches of each chain that touch a cell, in order.
  template <class F> void visit(F use) const {
    for (u32 c = 0; c < chain_count; c++) trace(c, use);
  }
  template <class F> __attribute__((noinline)) void trace(u32 c, F use) const {
    u32 last = chains[c + 1].first - 1, from = chains[c].first;
    int x0 = chains[c].from.x, y0 = chains[c].from.y, cx = x0 / CELL, cy = y0 / CELL;
    auto flush = [&](u32 to) {
      if (cx >= ACROSS || cy >= UP) return;
      for (; from < to; from += 256) use(cy * ACROSS + cx, from, least(256, to - from));
    };
    for (u32 i = from; i < last; i++) {
      int x1 = near(xs[i + 1], x0), y1 = near(ys[i + 1], y0);
      if (u32(x1 - cx * CELL) >= CELL || u32(y1 - cy * CELL) >= CELL) {
        flush(i + 1);
        int here = cy * ACROSS + cx, nx = x1 / CELL, ny = y1 / CELL, there = ny * ACROSS + nx;
        int low = least(cy, ny), high = least(UP - 1, most(cy, ny)), left = least(cx, nx), right = least(ACROSS - 1, most(cx, nx));
        for (int y = low; y <= high; y++) {
          int cl = left, cr = right;
          if (left != right && low != high) {
            // The stretch of the segment inside this row of cells, widened by a unit against rounding.
            i64 dy = y1 - y0, a = i64(y) * CELL - 1 - y0, b = i64(y + 1) * CELL + 1 - y0;
            i64 xa = x0 + a * (x1 - x0) / dy, xb = x0 + b * (x1 - x0) / dy;
            i64 from = xa < xb ? xa : xb, to = xa < xb ? xb : xa;
            cl = most(left, int((from < 0 ? 0 : from - 1) / CELL)), cr = least(right, int((to < 0 ? 0 : to + 1) / CELL));
          }
          for (int x = cl; x <= cr; x++) if (int cell = y * ACROSS + x; cell != here && cell != there) use(cell, i, 1);
        }
        cx = nx, cy = ny, from = i;
      }
      x0 = x1, y0 = y1;
    }
    flush(last);
  }

  u32 owner(u32 segment) const {
    u32 low = 0, high = chain_count;
    while (high - low > 1) {
      u32 middle = (low + high) / 2;
      if (chains[middle].first <= segment) low = middle;
      else high = middle;
    }
    return low;
  }

  // How many times a path went into each label, less the times it came out. Simplified borders can cross each other, and
  // then the last one met needn't be the innermost. Counted this way the answer depends on the point and not on the path.
  struct Count {
    static const int MOST = 32;
    struct { u32 label; int times; } in[MOST];
    int used = 0;
    void add(u32 label, int times) {
      int i = 0;
      while (i < used && in[i].label != label) i++;
      if (i == used) { if (used == MOST) return; in[used++] = {label, 0}; }
      if (!(in[i].times += times)) in[i] = in[--used];
    }
    u32 label() const {
      int best = 0;
      for (int i = 1; i < used; i++)
        if (in[i].times > in[best].times || (in[i].times == in[best].times && in[i].label < in[best].label)) best = i;
      return used ? in[best].label : 0;
    }
  };

  // Paths run east along a line half a unit below each row of cells, where no point of a border can be, and then north.
  static double line(int row) { return row * CELL - 0.5; }

  // Adds the borders between the south-west corner of a cell and a point in it.
  __attribute__((noinline)) void cross(int cell, double px, double py, Count &count) const {
    const int bx = cell % ACROSS * CELL, by = cell / ACROSS * CELL;
    const double floor_y = line(cell / ACROSS);
    for (u32 k = starts[cell]; k < starts[cell + 1]; k++) {
      const Chain *c = nullptr;
      u32 i = runs[k] >> 8;
      const u32 last = i + (runs[k] & 255);
      int x0 = near(xs[i], bx), y0 = near(ys[i], by);
      for (; i <= last; i++) {
        const int x1 = near(xs[i + 1], x0), y1 = near(ys[i + 1], y0);
        const bool up = (x0 <= px) != (x1 <= px), over = (y0 <= floor_y) != (y1 <= floor_y);
        if (up || over) {
          const double dx = x1 - x0, dy = y1 - y0;
          // Both halves of the path ask on which side of the line its bend is, and must get the same answer.
          const bool below = dx * (floor_y - y0) <= dy * (px - x0);
          const bool north = up && (dx > 0) == below && (dx > 0) == (dy * (px - x0) <= dx * (py - y0));
          const bool east = over && (dy > 0) == below && x0 + (floor_y - y0) * dx / dy >= bx;
          if (north != east) {  // crossed twice is not crossed
            if (!c) c = chains + owner(i);
            if (north) count.add(dx > 0 ? c->left : c->right, 1), count.add(dx > 0 ? c->right : c->left, -1);
            if (east) count.add(dy > 0 ? c->right : c->left, 1), count.add(dy > 0 ? c->left : c->right, -1);
          }
        }
        x0 = x1, y0 = y1;
      }
    }
  }

  // Finds what every corner along a row of cells starts from. Everything west of the map is sea. A row is done when it's
  // first needed. A corner where borders are tangled keeps its whole count in `tangles`.
  __attribute__((noinline)) void walk(int row) const {
    Count count;
    count.add(0, 1);
    const double floor_y = line(row);
    for (int cell = row * ACROSS, bx = 0; bx < WIDE; cell++, bx += CELL) {
      if (count.used == 1) corners[cell] = count.in[0].label + 1;
      else if (*tangled + 1 + 2 * count.used > TANGLES) corners[cell] = count.label() + 1;
      else {
        corners[cell] = TANGLED | *tangled;
        tangles[(*tangled)++] = count.used;
        for (int i = 0; i < count.used; i++) tangles[(*tangled)++] = count.in[i].label, tangles[(*tangled)++] = count.in[i].times;
      }
      for (u32 k = starts[cell]; k < starts[cell + 1]; k++) {
        u32 i = runs[k] >> 8;
        const u32 last = i + (runs[k] & 255);
        int x0 = near(xs[i], bx), y0 = near(ys[i], row * CELL);
        for (; i <= last; i++) {
          const int x1 = near(xs[i + 1], x0), y1 = near(ys[i + 1], y0);
          if ((y0 <= floor_y) != (y1 <= floor_y)) {
            const double dx = x1 - x0, dy = y1 - y0, x = x0 + (floor_y - y0) * dx / dy;
            if (x >= bx && x < bx + CELL) {
              const Chain &c = chains[owner(i)];
              count.add(dy > 0 ? c.right : c.left, 1), count.add(dy > 0 ? c.left : c.right, -1);
            }
          }
          x0 = x1, y0 = y1;
        }
      }
    }
  }

  static const u32 TANGLED = 1u << 31, TANGLES = 1 << 16;

  void build() {
    const int cells = ACROSS * UP;
    starts = (u32 *)grab((cells + 2) * 4), corners = (u32 *)grab(cells * 4);
    tangles = (u32 *)grab(TANGLES * 4), tangled = (u32 *)grab(4);
    visit([&](int cell, u32, u32) { starts[cell + 2]++; });
    for (int i = 2; i <= cells + 1; i++) starts[i] += starts[i - 1];
    runs = (u32 *)grab(starts[cells + 1] * 4 + 4);
    visit([&](int cell, u32 first, u32 count) { runs[starts[cell + 1]++] = first << 8 | (count - 1); });
  }

  // The land nearest to a point at sea, up to `reach` units of latitude away. Coasts are drawn roughly, so a point
  // just off one is usually on it.
  u32 shore(double x, double y, double reach) const {
    double shrink = cosine(y);
    double wide = reach / (shrink < 0.05 ? 0.05 : shrink), best = reach * reach;
    u32 label = 0;
    for (int cy = most(0, int(y - reach) / CELL); cy <= least(UP - 1, int(y + reach) / CELL); cy++)
      for (int cx = most(0, int(x - wide) / CELL); cx <= least(ACROSS - 1, int(x + wide) / CELL); cx++)
        for (u32 k = starts[cy * ACROSS + cx]; k < starts[cy * ACROSS + cx + 1]; k++) for (u32 i = runs[k] >> 8, last = i + (runs[k] & 255); i <= last; i++) {
          int x0 = near(xs[i], cx * CELL), x1 = near(xs[i + 1], x0), y0 = near(ys[i], cy * CELL), y1 = near(ys[i + 1], y0);
          double dx = (x1 - x0) * shrink, dy = y1 - y0, px = (x - x0) * shrink, py = y - y0, length2 = dx * dx + dy * dy;
          double along = length2 > 0 ? (px * dx + py * dy) / length2 : 0;
          along = along < 0 ? 0 : along > 1 ? 1 : along;
          double ex = px - along * dx, ey = py - along * dy, far = ex * ex + ey * ey;
          if (far >= best) continue;
          const Chain &c = chains[owner(i)];
          if (c.left && c.right) continue;
          best = far, label = c.left | c.right;
        }
    return label;
  }

  u32 at(double lat, double lng, double reach) const { return beside((lng + 180) * 2000, (lat + 90) * 2000, reach); }
  u32 beside(double x, double y, double reach = 36) const {
    if (!(x >= 0 && x <= WIDE && y >= 0 && y <= TALL)) return 0;
    int cell = least(UP - 1, int(y / CELL)) * ACROSS + least(ACROSS - 1, int(x / CELL));
    if (!corners[cell]) walk(cell / ACROSS);
    const u32 known = corners[cell];
    u32 label = known - 1;
    if (known & TANGLED || starts[cell] != starts[cell + 1]) {
      Count count;
      if (known & TANGLED) {
        const u32 *in = tangles + (known & ~TANGLED);
        for (u32 i = 0; i < in[0]; i++) count.add(in[1 + 2 * i], in[2 + 2 * i]);
      } else count.add(label, 1);
      cross(cell, x + 0.00097, y, count);  // off the whole units, where the ends of segments are
      label = count.label();
    }
    return label || reach <= 0 ? label : shore(x, y, reach);
  }
};
