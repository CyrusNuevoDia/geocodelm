// Which label is at a point: the side of the last border met on the way there from a cell corner of known label.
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
  u32 *starts, *corners, *runs;  // a run is up to 256 segments one after another: the first one, and in the low byte how many follow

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

  // The label above the closest line below a point in this cell, or else right of the closest line to its west along the
  // cell's floor. False if there is neither, and then the point has the label of the cell's corner.
  __attribute__((noinline)) bool find(int cell, double px, double py, u32 &label) const {
    int bx = cell % ACROSS * CELL, by = cell / ACROSS * CELL;
    double floor_y = by, best = -1, side_best = -1;
    u32 hit = NONE, side = NONE;
    bool rising = false, east = false;
    for (u32 k = starts[cell]; k < starts[cell + 1]; k++) for (u32 i = runs[k] >> 8, last = i + (runs[k] & 255); i <= last; i++) {
      int x0 = near(xs[i], bx), x1 = near(xs[i + 1], x0), y0 = near(ys[i], by), y1 = near(ys[i + 1], y0);
      if ((x0 <= px) != (x1 <= px)) {
        double y = y0 + (px - x0) * (y1 - y0) / (x1 - x0);
        if (y <= py && y >= floor_y && y > best) best = y, hit = i, rising = x1 > x0;
      }
      if (hit == NONE && (y0 <= floor_y) != (y1 <= floor_y)) {
        double x = x0 + (floor_y - y0) * (x1 - x0) / (y1 - y0);
        if (x <= px && x >= bx && x > side_best) side_best = x, side = i, east = y1 > y0;
      }
    }
    if (hit != NONE) { const Chain &c = chains[owner(hit)]; label = rising ? c.left : c.right; return true; }
    if (side != NONE) { const Chain &c = chains[owner(side)]; label = east ? c.right : c.left; return true; }
    return false;
  }

  // Labels carry over from cell to cell along each row, and everything west of the map is sea. Each corner is looked up
  // when it's first needed, which keeps a tenth of the work out of opening, and is then kept as the label plus one.
  __attribute__((noinline)) u32 corner(int cell) const {
    if (corners[cell]) return corners[cell] - 1;
    int row = cell / ACROSS, first = row * ACROSS, x = cell - 1;
    u32 label = 0;
    for (; x >= first; x--) {
      if (starts[x] != starts[x + 1] && find(x, (x - first + 1) * CELL, row * CELL, label)) break;
      if (corners[x]) { label = corners[x] - 1; break; }
    }
    for (int k = x + 1; k <= cell; k++) corners[k] = label + 1;
    return label;
  }

  void build() {
    const int cells = ACROSS * UP;
    starts = (u32 *)grab((cells + 2) * 4), corners = (u32 *)grab(cells * 4);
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
    u32 label;
    if (!find(cell, x, y, label)) label = corner(cell);
    return label || reach <= 0 ? label : shore(x, y, reach);
  }
};
