// Point-in-area and distance-to-border lookups for labels.py. Built and called through ctypes.
// Coordinates are in 1/2000 degree. Rings are closed (first point repeated) and use the even-odd rule.
#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

enum { WIDTH = 720000, HEIGHT = 360000, BAND = 16, CELL = 250, BORDER_CELL = 100 };
enum { NX = WIDTH / CELL, NY = HEIGHT / CELL, BX = WIDTH / BORDER_CELL, BY = HEIGHT / BORDER_CELL };
static const double KM = 6371.0 * M_PI / 180 / 2000;

typedef struct { int32_t x0, y0, x1, y1; int64_t bands; } Box;
typedef struct {
  const int32_t *xy;
  int32_t areas;
  Box *box;
  int64_t *band_start;
  int32_t *band_edge;
  int64_t *cell_start;
  uint32_t *cell_area; // area * 2, plus 1 when the area covers the whole cell
} Layer;

static inline int clamp(int v, int top) { return v < 0 ? 0 : v > top ? top : v; }
static inline int cell_x(double x) { return clamp((int)floor((x + WIDTH / 2) / CELL), NX - 1); }
static inline int cell_y(double y) { return clamp((int)floor((y + HEIGHT / 2) / CELL), NY - 1); }

static inline int crosses(const int32_t *e, double x, double y) {
  return (e[1] > y) != (e[3] > y) && x < e[0] + (double)(e[2] - e[0]) * (y - e[1]) / (e[3] - e[1]);
}

int inside(const int32_t *xy, const int64_t *rings, int64_t count, double x, double y) {
  int in = 0;
  for (int64_t r = 0; r < count; r++)
    for (int64_t i = rings[r]; i < rings[r + 1] - 1; i++) in ^= crosses(xy + 2 * i, x, y);
  return in;
}

static int contains(const Layer *l, int32_t a, double x, double y) {
  const Box *b = l->box + a;
  if (x < b->x0 || x > b->x1 || y < b->y0 || y > b->y1) return 0;
  int64_t band = b->bands + (int64_t)((y - b->y0) / BAND);
  int in = 0;
  for (int64_t i = l->band_start[band]; i < l->band_start[band + 1]; i++) in ^= crosses(l->xy + 2 * (int64_t)l->band_edge[i], x, y);
  return in;
}

// Areas must come smallest first: every lookup returns them in that order.
Layer *layer_new(const int32_t *xy, const int64_t *rings, const int64_t *area_rings, int32_t areas) {
  Layer *l = calloc(1, sizeof *l);
  l->xy = xy;
  l->areas = areas;
  l->box = malloc(areas * sizeof(Box));
  int64_t bands = 0;
  for (int32_t a = 0; a < areas; a++) {
    Box b = {INT32_MAX, INT32_MAX, INT32_MIN, INT32_MIN, bands};
    for (int64_t i = rings[area_rings[a]]; i < rings[area_rings[a + 1]]; i++) {
      int32_t x = xy[2 * i], y = xy[2 * i + 1];
      if (x < b.x0) b.x0 = x;
      if (x > b.x1) b.x1 = x;
      if (y < b.y0) b.y0 = y;
      if (y > b.y1) b.y1 = y;
    }
    l->box[a] = b;
    bands += (b.y1 - b.y0) / BAND + 1;
  }
  int64_t *start = l->band_start = calloc(bands + 2, sizeof *start);
  for (int pass = 0; pass < 2; pass++) {
    for (int32_t a = 0; a < areas; a++) {
      Box b = l->box[a];
      for (int64_t r = area_rings[a]; r < area_rings[a + 1]; r++)
        for (int64_t i = rings[r]; i < rings[r + 1] - 1; i++) {
          int32_t y0 = xy[2 * i + 1], y1 = xy[2 * i + 3];
          if (y0 == y1) continue;
          int low = ((y0 < y1 ? y0 : y1) - b.y0) / BAND, high = ((y0 < y1 ? y1 : y0) - b.y0) / BAND;
          for (int64_t k = b.bands + low; k <= b.bands + high; k++) {
            if (pass) l->band_edge[start[k + 1]++] = (int32_t)i;
            else start[k + 2]++;
          }
        }
    }
    if (pass) break;
    for (int64_t k = 0; k < bands; k++) start[k + 2] += start[k + 1];
    l->band_edge = malloc((start[bands + 1] + 1) * sizeof(int32_t));
  }

  int64_t used = 0, room = 1 << 20;
  struct { int32_t cell; uint32_t area; } *found = malloc(room * sizeof *found);
  uint8_t *edge_cell = malloc((int64_t)NX * NY);
  for (int32_t a = 0; a < areas; a++) {
    Box b = l->box[a];
    int cx0 = cell_x(b.x0), cx1 = cell_x(b.x1), cy0 = cell_y(b.y0), cy1 = cell_y(b.y1), w = cx1 - cx0 + 1;
    memset(edge_cell, 0, (int64_t)w * (cy1 - cy0 + 1));
    for (int64_t r = area_rings[a]; r < area_rings[a + 1]; r++)
      for (int64_t i = rings[r]; i < rings[r + 1] - 1; i++) {
        const int32_t *e = xy + 2 * i;
        int ex0 = cell_x(e[0]), ex1 = cell_x(e[2]), ey0 = cell_y(e[1]), ey1 = cell_y(e[3]);
        if (ex0 > ex1) { int t = ex0; ex0 = ex1; ex1 = t; }
        if (ey0 > ey1) { int t = ey0; ey0 = ey1; ey1 = t; }
        for (int cy = ey0; cy <= ey1; cy++) memset(edge_cell + (int64_t)(cy - cy0) * w + ex0 - cx0, 1, ex1 - ex0 + 1);
      }
    for (int cy = cy0; cy <= cy1; cy++)
      for (int cx = cx0; cx <= cx1; cx++) {
        int partial = edge_cell[(int64_t)(cy - cy0) * w + cx - cx0];
        if (!partial && !contains(l, a, (cx + 0.5) * CELL - WIDTH / 2, (cy + 0.5) * CELL - HEIGHT / 2)) continue;
        if (used == room) found = realloc(found, (room *= 2) * sizeof *found);
        found[used].cell = cy * NX + cx;
        found[used++].area = (uint32_t)a * 2 + !partial;
      }
  }
  free(edge_cell);
  l->cell_start = calloc((int64_t)NX * NY + 2, sizeof(int64_t));
  l->cell_area = malloc((used + 1) * sizeof(uint32_t));
  for (int64_t i = 0; i < used; i++) l->cell_start[found[i].cell + 2]++;
  for (int64_t c = 0; c < (int64_t)NX * NY; c++) l->cell_start[c + 2] += l->cell_start[c + 1];
  for (int64_t i = 0; i < used; i++) l->cell_area[l->cell_start[found[i].cell + 1]++] = found[i].area;
  free(found);
  return l;
}

// Writes up to `most` areas containing each point, smallest first, padded with -1.
void layer_locate(const Layer *l, const double *lat, const double *lng, int64_t n, int most, int32_t *out) {
  for (int64_t p = 0; p < n; p++) {
    double x = lng[p] * 2000, y = lat[p] * 2000;
    int64_t cell = (int64_t)cell_y(y) * NX + cell_x(x);
    int hits = 0;
    for (int64_t i = l->cell_start[cell]; i < l->cell_start[cell + 1] && hits < most; i++) {
      uint32_t entry = l->cell_area[i];
      if ((entry & 1) || contains(l, entry >> 1, x, y)) out[p * most + hits++] = entry >> 1;
    }
    while (hits < most) out[p * most + hits++] = -1;
  }
}

typedef struct { const int32_t *xy; int64_t *start; int32_t *edge; } Border;

static inline int border_x(double x) { return clamp((int)floor((x + WIDTH / 2) / BORDER_CELL), BX - 1); }
static inline int border_y(double y) { return clamp((int)floor((y + HEIGHT / 2) / BORDER_CELL), BY - 1); }

Border *border_new(const int32_t *xy, const int32_t *edges, int64_t n) {
  Border *b = calloc(1, sizeof *b);
  b->xy = xy;
  int64_t cells = (int64_t)BX * BY, *start = b->start = calloc(cells + 2, sizeof *start);
  for (int pass = 0; pass < 2; pass++) {
    for (int64_t i = 0; i < n; i++) {
      const int32_t *e = xy + 2 * (int64_t)edges[i];
      int x0 = border_x(e[0]), x1 = border_x(e[2]), y0 = border_y(e[1]), y1 = border_y(e[3]);
      if (x0 > x1) { int t = x0; x0 = x1; x1 = t; }
      if (y0 > y1) { int t = y0; y0 = y1; y1 = t; }
      for (int y = y0; y <= y1; y++)
        for (int x = x0; x <= x1; x++) {
          int64_t c = (int64_t)y * BX + x;
          if (pass) b->edge[start[c + 1]++] = edges[i];
          else start[c + 2]++;
        }
    }
    if (pass) break;
    for (int64_t c = 0; c < cells; c++) start[c + 2] += start[c + 1];
    b->edge = malloc((start[cells + 1] + 1) * sizeof(int32_t));
  }
  return b;
}

static double edge_km(const int32_t *e, double x, double y, double shrink) {
  double ax = (e[0] - x) * shrink, ay = e[1] - y, bx = (e[2] - e[0]) * shrink, by = e[3] - e[1];
  double length = bx * bx + by * by, t = length ? -(ax * bx + ay * by) / length : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return hypot(ax + t * bx, ay + t * by) * KM;
}

#define EACH_EDGE(b, x, y, reach, shrink, body)                                                             \
  for (int cy = border_y(y - (reach) / KM), top = border_y(y + (reach) / KM); cy <= top; cy++)              \
    for (int cx = border_x(x - (reach) / KM / shrink), right = border_x(x + (reach) / KM / shrink); cx <= right; cx++) \
      for (int64_t i = b->start[(int64_t)cy * BX + cx]; i < b->start[(int64_t)cy * BX + cx + 1]; i++) body

// Distance to the nearest border in km, or `cap` when none is closer.
void border_km(const Border *b, const double *lat, const double *lng, int64_t n, double cap, float *out) {
  for (int64_t p = 0; p < n; p++) {
    double x = lng[p] * 2000, y = lat[p] * 2000, best = cap, shrink = fmax(cos(lat[p] * M_PI / 180), 0.02);
    for (double reach = cap / 16; reach <= cap; reach *= 4) {
      EACH_EDGE(b, x, y, reach, shrink, { best = fmin(best, edge_km(b->xy + 2 * (int64_t)b->edge[i], x, y, shrink)); })
      if (best <= reach) break;
    }
    out[p] = best;
  }
}

// Writes up to `most` distinct owners of borders within `reach` km, padded with -1.
void border_owners(const Border *b, const int32_t *owner, const double *lat, const double *lng, int64_t n, double reach, int most, int32_t *out) {
  for (int64_t p = 0; p < n; p++) {
    double x = lng[p] * 2000, y = lat[p] * 2000, shrink = fmax(cos(lat[p] * M_PI / 180), 0.02);
    int32_t *mine = out + p * most;
    int hits = 0;
    EACH_EDGE(b, x, y, reach, shrink, {
      int32_t o = owner[b->edge[i]];
      int seen = hits == most;
      for (int k = 0; k < hits && !seen; k++) seen = mine[k] == o;
      if (!seen && edge_km(b->xy + 2 * (int64_t)b->edge[i], x, y, shrink) <= reach) mine[hits++] = o;
    })
    while (hits < most) mine[hits++] = -1;
  }
}
