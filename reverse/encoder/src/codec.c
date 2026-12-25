// The border codec: one traversal shared by the encoder (native), the trainer (native) and the reader (WASM).
// Float code must give the same bits everywhere, so build with -ffp-contract=off and call no maths library.
#include "codec.h"

enum { K = 11, UNIT = 1024, HALO = 320, NONE = 0xffff, CANDS = 8, DENSE = 12, NEAR = 30, SPOTS = 32, NETS = 5, BINS = 64, BIN = 26 };
enum { COARSE = 5, FIRM = 6 };

typedef struct { f32 b1[H1], v[DENSE][H1], table[4][256][H1], u[H1][H2], b2[H2], o[H2], b; } Net;
static Net nets[NETS]; // coarse cell centres, coarse edge midpoints, points between, fine cell centres, fine edge midpoints

static World world;
int COAST = 6, ALWAYS = 4; // the level the coast stops at, and the one every tile reaches

static inline f32 log2_fast(f32 x) {
  union { f32 f; u32 i; } v = {x};
  i32 e = (i32)(v.i >> 23) - 127;
  v.i = (v.i & 0x7fffff) | 0x3f800000;
  f32 m = v.f - 1.0f;
  return (f32)e + m * (1.4249f + m * (-0.5937f + m * 0.1688f));
}
static inline f32 exp2_fast(f32 x) {
  if (x < -60.0f) x = -60.0f;
  if (x > 60.0f) x = 60.0f;
  i32 i = (i32)(x + 64.0f) - 64;
  f32 t = x - (f32)i;
  union { u32 i; f32 f; } v = {(u32)(i + 127) << 23};
  return v.f * (1.0f + t * (0.695976f + t * (0.224940f + t * 0.079084f)));
}
static inline f32 squash(f32 x) { return x / (1.0f + (x < 0 ? -x : x)); }

int net_size(void) { return H1 + DENSE * H1 + SPOTS * H1 + H1 * H2 + H2 + H2 + 1; }
void net_load(int which, const f32 *w) {
  Net *n = nets + which;
  copy(n->b1, w, sizeof n->b1), w += H1;
  copy(n->v, w, sizeof n->v), w += DENSE * H1;
  for (int part = 0; part < 4; part++)
    for (int byte = 0; byte < 256; byte++)
      for (int h = 0; h < H1; h++) {
        f32 sum = 0;
        for (int bit = 0; bit < 8; bit++) if (byte >> bit & 1) sum += w[(part * 8 + bit) * H1 + h];
        n->table[part][byte][h] = sum;
      }
  w += SPOTS * H1;
  copy(n->u, w, sizeof n->u), w += H1 * H2;
  copy(n->b2, w, sizeof n->b2), w += H2;
  copy(n->o, w, sizeof n->o), w += H2;
  n->b = *w;
}
static f32 score(const Net *n, u32 mask, const f32 *dense) {
  f32 h[H1], g[H2];
  const f32 *a = n->table[0][mask & 255], *b = n->table[1][mask >> 8 & 255], *c = n->table[2][mask >> 16 & 255], *d4 = n->table[3][mask >> 24];
  for (int i = 0; i < H1; i++) h[i] = n->b1[i] + a[i] + b[i] + c[i] + d4[i];
  for (int d = 0; d < DENSE; d++) {
    f32 x = dense[d];
    if (x != 0) for (int i = 0; i < H1; i++) h[i] += x * n->v[d][i];
  }
  for (int i = 0; i < H2; i++) g[i] = n->b2[i];
  for (int i = 0; i < H1; i++) {
    f32 x = h[i];
    if (x > 0) for (int j = 0; j < H2; j++) g[j] += x * n->u[i][j];
  }
  f32 out = n->b;
  for (int j = 0; j < H2; j++) out += (g[j] > 0 ? g[j] : 0.0f) * n->o[j];
  return out;
}

// Tiles

void world_set(const World *w) { world = *w; }

static f32 local_x(const Tile *t, i32 town, int row) { // a town's column position in this tile's units
  int cols = world.cols[row];
  i32 tile = world.town_tile[town];
  f64 lng = ((f64)(tile - world.row_start[row]) + ((f64)world.cx[town] + 0.5) / UNIT) / cols; // turns, 0 to 1
  f64 away = lng - ((f64)t->col + 0.5) / t->cols;
  if (away > 0.5) away -= 1;
  if (away < -0.5) away += 1;
  return (f32)((away * t->cols + 0.5) * UNIT);
}

static void tile_wire(Tile *t, void *block, i64 most) {
  i32 **whole[] = {&t->global, &t->region, &t->next};
  f32 **real[] = {&t->x, &t->y, &t->pop, &t->shrink};
  for (int i = 0; i < 3; i++) *whole[i] = (i32 *)block + i * most;
  for (int i = 0; i < 4; i++) *real[i] = (f32 *)block + (3 + i) * most;
  t->depth = (u8 *)block + 28 * most, t->kind = t->depth + most;
  for (int i = 0, at = 0; i < K; i++) t->split_at[i] = at, at += 1 << (2 * i);
}
static LOCAL i32 bins[BINS * BINS]; // the first town of each bin in the tile being decoded

static void add_label(Tile *t, i32 global, f32 x, f32 y) {
  int i = t->labels++;
  t->global[i] = global;
  t->x[i] = x, t->y[i] = y;
  int town = global < world.towns;
  t->depth[i] = town ? world.depth[global] : global == world.sea ? 0 : world.rural_depth;
  t->kind[i] = town ? 0 : global == world.sea ? 2 : 1;
  t->pop[i] = town ? world.pop[global] : 0;
  t->region[i] = town ? world.region[global] : global;
  t->shrink[i] = exp2_fast(-0.5f * t->pop[i]);
}

static void tile_bins(Tile *t) {
  fill(bins, 0xff, sizeof bins);
  for (int i = t->implicit - 1; i >= 0; i--) {
    int bx = (int)(t->x[i] + HALO) / BIN, by = (int)(t->y[i] + HALO) / BIN;
    if (bx > BINS - 1) bx = BINS - 1;
    if (by > BINS - 1) by = BINS - 1;
    t->next[i] = bins[by * BINS + bx], bins[by * BINS + bx] = i;
  }
}

void tile_open(Tile *t, i32 id, int k, const i32 *extra, int extras) {
  int row = 0;
  while (world.row_start[row + 1] <= id) row++;
  t->id = id, t->row = row, t->cols = world.cols[row], t->col = id - world.row_start[row], t->k = k, t->labels = 0;
  for (int r = row - 1; r <= row + 1; r++) {
    if (r < 0 || r >= ROWS) continue;
    int cols = world.cols[r];
    int low = (int)(((f64)t->col - 0.32) / t->cols * cols + cols) - cols, high = (int)(((f64)t->col + 1.32) / t->cols * cols + cols) - cols;
    if (high - low >= cols) low = 0, high = cols - 1;
    for (int c = low; c <= high; c++) {
      i32 tile = world.row_start[r] + (c + cols) % cols;
      for (i32 town = world.tile_town[tile]; town < world.tile_town[tile + 1]; town++) {
        f32 x = local_x(t, town, r), y = (f32)world.cy[town] + 0.5f + (f32)((r - row) * UNIT);
        if (x < -HALO || x > UNIT + HALO || y < -HALO || y > UNIT + HALO || t->labels >= LABELS - 64) continue;
        add_label(t, town, x, y);
      }
    }
  }
  t->implicit = t->labels;
  for (int i = 0; i < extras; i++) {
    i32 g = extra[i];
    f32 x = 0, y = 0;
    if (g < world.towns) {
      int r = 0;
      while (world.row_start[r + 1] <= world.town_tile[g]) r++;
      x = local_x(t, g, r), y = (f32)world.cy[g] + 0.5f + (f32)((r - row) * UNIT);
    }
    add_label(t, g, x, y);
  }
  tile_bins(t);
}

static const i8 C_NEAR[NEAR][2] = {{-1,-1},{1,-1},{-1,1},{1,1},{-3,-1},{-1,-3},{1,-3},{3,-1},{3,1},{1,3},{-1,3},{-3,1},{-3,-3},{3,-3},{-3,3},{3,3},{-2,0},{0,-2},{-2,-2},{2,-2},{-4,0},{0,-4},{-5,-1},{-1,-5},{1,-5},{5,-1},{5,1},{1,5},{-1,5},{-5,1}};
static const i8 E_NEAR[NEAR][2] = {{0,-1},{-1,0},{1,0},{0,1},{-1,-2},{1,-2},{-2,-1},{2,-1},{-2,1},{2,1},{-1,2},{1,2},{0,-3},{-3,0},{3,0},{0,3},{-1,-1},{1,-1},{-2,0},{0,-2},{-2,-2},{2,-2},{-2,-3},{2,-3},{-3,-2},{3,-2},{-3,2},{3,2},{-2,3},{2,3}};

typedef struct { int n; u16 label[CANDS]; u32 mask[CANDS]; f32 dense[CANDS][DENSE]; } Choice;

typedef u16 Lanes __attribute__((vector_size(16)));
static inline u32 matches(const Lanes *around, u16 label) {
  const Lanes same = (Lanes){0} + label, low = {1, 2, 4, 8, 16, 32, 64, 128}, high = low << 8;
  u32 first = __builtin_reduce_add(((Lanes)(around[0] == same) & low) | ((Lanes)(around[1] == same) & high));
  u32 second = __builtin_reduce_add(((Lanes)(around[2] == same) & low) | ((Lanes)(around[3] == same) & high));
  return first | second << 16;
}
// The labels around a lattice point in order of nearness, each with a bit for every spot it holds.
static void gather(const Tile *t, Choice *c, const i8 near[][2], int x, int y, int unit) {
  int size = 1 << t->k, w = size + 1, far = 5 * unit;
  union { Lanes lanes[4]; u16 label[SPOTS]; } around;
  const u16 *lab = t->lab + (i64)y * w + x;
  around.label[30] = around.label[31] = NONE;
  if (x >= far && y >= far && x + far <= size && y + far <= size)
    for (int i = 0; i < NEAR; i++) around.label[i] = lab[((i64)near[i][1] * w + near[i][0]) * unit];
  else
    for (int i = 0; i < NEAR; i++) {
      int nx = x + near[i][0] * unit, ny = y + near[i][1] * unit;
      around.label[i] = nx < 0 || ny < 0 || nx > size || ny > size ? NONE : lab[((i64)near[i][1] * w + near[i][0]) * unit];
    }
  u32 left = ~matches(around.lanes, NONE);
  for (c->n = 0; left && c->n < CANDS - 3; c->n++) {
    u16 label = around.label[__builtin_ctz(left)];
    u32 mask = matches(around.lanes, label);
    c->label[c->n] = label, c->mask[c->n] = mask, left &= ~mask;
  }
}
static int offer(Choice *c, int label) {
  for (int j = 0; j < c->n; j++) if (c->label[j] == label) return 0;
  if (c->n >= CANDS - 1) return 0;
  c->label[c->n] = label, c->mask[c->n++] = 0;
  return 1;
}

// ux, uy: the point in 1/1024 tile units. scale: the spacing in those units.
static void describe(const Tile *t, Choice *c, f32 ux, f32 uy, f32 scale, f32 level, f32 f1, f32 f2, int from, int fine) { // fine: only labels not seen nearby need their centres
  f32 distinct = (f32)from * 0.25f;
  i32 region = c->n ? t->region[c->label[0]] : 0;
  for (int j = 0; j < c->n; j++) {
    f32 *d = c->dense[j];
    int label = c->label[j], kind = t->kind[label];
    d[0] = level * 0.1f, d[1] = f1, d[2] = f2, d[3] = kind == 0, d[4] = kind == 2, d[9] = distinct, d[10] = 0;
    d[11] = t->region[label] == region;
    d[8] = fine && c->mask[j] ? 0 : (f32)t->depth[label] * 0.05f;
    if (kind == 0 && !(fine && c->mask[j])) {
      f32 dx = t->x[label] - ux, dy = t->y[label] - uy;
      d[5] = log2_fast(dx * dx + dy * dy + 0.5f) * 0.1f;
      d[6] = squash(dx / (2 * scale)), d[7] = squash(dy / (2 * scale));
      d[10] = t->pop[label] * 0.1f;
    } else d[5] = d[6] = d[7] = 0;
  }
}

static void centres(const Tile *t, Choice *c, f32 ux, f32 uy, f32 reach, int coarse) {
  if (!coarse) {
    int x0 = (int)(ux - reach + HALO) / BIN, x1 = (int)(ux + reach + HALO) / BIN, y0 = (int)(uy - reach + HALO) / BIN, y1 = (int)(uy + reach + HALO) / BIN;
    for (int by = y0 < 0 ? 0 : y0; by <= y1 && by < BINS; by++)
      for (int bx = x0 < 0 ? 0 : x0; bx <= x1 && bx < BINS; bx++)
        for (int i = bins[by * BINS + bx]; i >= 0; i = t->next[i]) {
          f32 dx = t->x[i] - ux, dy = t->y[i] - uy;
          if (dx < reach && dx > -reach && dy < reach && dy > -reach) offer(c, i);
        }
    return;
  }
  for (int i = t->implicit; i < t->labels && c->n < CANDS - 3; i++) if (t->kind[i]) offer(c, i);
  int best[4], n = 0;
  f32 at[4];
  for (int from = 0; from < t->labels; from += 16) { // most blocks hold nothing near enough
    int to = from + 16 < t->labels ? from + 16 : t->labels, near = 0;
    f32 away[16];
    for (int i = from; i < to; i++) {
      f32 dx = t->x[i] - ux, dy = t->y[i] - uy;
      away[i - from] = (dx * dx + dy * dy) * t->shrink[i];
    }
    for (int i = 0; i < to - from; i++) near |= n < 4 || away[i] < at[3];
    if (!near) continue;
    for (int i = from; i < to; i++) {
      f32 d = away[i - from];
      if (t->kind[i] || (n == 4 && d >= at[3])) continue;
      int j = n < 4 ? n++ : 3;
      for (; j > 0 && at[j - 1] > d; j--) at[j] = at[j - 1], best[j] = best[j - 1];
      at[j] = d, best[j] = i;
    }
  }
  for (int j = 0; j < n; j++) offer(c, best[j]);
}

// Range coder: carryless binary, 16-bit probabilities.
static void put_bit(Coder *r, int bit, u32 p) {
  u32 mid = r->low + (u32)(((u64)(r->high - r->low) * p) >> 16);
  if (bit) r->high = mid; else r->low = mid + 1;
  while (!((r->low ^ r->high) >> 24)) {
    if (r->at < r->end) *r->at = r->high >> 24;
    r->at++, r->low <<= 8, r->high = r->high << 8 | 255;
  }
}
static int get_bit(Coder *r, u32 p) {
  u32 mid = r->low + (u32)(((u64)(r->high - r->low) * p) >> 16);
  int bit = r->code <= mid;
  if (bit) r->high = mid; else r->low = mid + 1;
  while (!((r->low ^ r->high) >> 24)) r->low <<= 8, r->high = r->high << 8 | 255, r->code = r->code << 8 | (r->at < r->end ? *r->at++ : 0);
  return bit;
}

// Whole numbers with adaptive probabilities: how many bits, then the leading two, then the rest as they are.
typedef struct { u16 length[64], lead[32][4]; } Numbers;
static void numbers_new(Numbers *n) {
  for (int i = 0; i < 64; i++) n->length[i] = 32768;
  for (int i = 0; i < 128; i++) n->lead[i >> 2][i & 3] = 32768;
}
static int number_bit(Coder *r, u16 *p, int bit, int reading) {
  u32 now = *p < 64 ? 64 : *p > 65472 ? 65472 : *p;
  if (reading) bit = get_bit(r, now); else put_bit(r, bit, now);
  *p = bit ? *p + ((65535 - *p) >> 5) : *p - (*p >> 5);
  return bit;
}
static u32 number(Coder *r, Numbers *n, u32 value, int reading) {
  int bits = 0, node = 1;
  while (bits < 32 && value >> bits) bits++;
  for (int i = 4; i >= 0; i--) node = node << 1 | number_bit(r, n->length + node, bits >> i & 1, reading);
  bits = node & 31;
  if (bits < 2) return bits;
  u32 out = 1;
  node = 1;
  for (int i = bits - 2; i >= 0; i--) {
    int bit = value >> i & 1;
    if (node < 4) bit = number_bit(r, n->lead[bits] + node, bit, reading), node = node << 1 | bit;
    else if (reading) bit = get_bit(r, 32768);
    else put_bit(r, bit, 32768);
    out = out << 1 | bit;
  }
  return out;
}

enum { READ, WRITE, COLLECT };
typedef struct { Tile *t; Coder *coder; int mode; Truth truth; int (*bring)(Tile *, i32 global, int late); Record *records; i64 room, used; u32 seed, rate; f64 bits[12]; } Run;

// Most fine points lie between two labels, and then the odds depend on little enough to look them up.
enum { MEMO_BITS = 16 };
typedef struct { u64 key; u32 key2; u16 p; u8 first; } Memo;
static LOCAL Memo memos[1 << MEMO_BITS];
static int pair(Run *r, const Choice *c, int first, u32 p, int want) {
  if (r->mode == READ) return c->label[get_bit(r->coder, p) ? first : !first];
  int hit = want != c->label[!first];
  put_bit(r->coder, hit, p);
  return c->label[hit ? first : !first];
}

// A point in a town the package leaves out may take any nearby label of the right region, so the likeliest is taken for free.
// The map gives such points as -2 minus the region's label. order: the candidates from likeliest to least.
static int whichever(Run *r, const Choice *c, const int *order, int n, int want, int late) {
  if (want >= -1) return want;
  i32 region = -2 - want;
  for (int i = 0; i < n; i++) {
    int label = c->label[order ? order[i] : i];
    if (label != NONE && r->t->region[label] == region) return label;
  }
  return r->bring(r->t, region, late);
}

static int decide(Run *r, int which, int x, int y, int unit, int level, f32 f1) {
  Tile *t = r->t;
  f32 step = (f32)UNIT / (f32)(1 << t->k), ux = (f32)x * step, uy = (f32)y * step, scale = (f32)unit * step;
  Choice c;
  gather(t, &c, which ? E_NEAR : C_NEAR, x, y, unit);
  int from = c.n;
  centres(t, &c, ux, uy, scale * 1.5f, level <= COARSE);
  int fine = level > FIRM, net = which + (fine ? 3 : 0);
  c.label[c.n] = NONE, c.mask[c.n] = 0; // the escape
  if (r->mode != COLLECT && fine && c.n == 1) return c.label[0];
  Memo *memo = 0;
  u64 key = 0;
  u32 key2 = 0;
  if (r->mode != COLLECT && fine && c.n == 2 && from == 2) {
    int a = c.label[0], b = c.label[1];
    key = (u64)c.mask[0] | (u64)c.mask[1] << 30 | (u64)(level - FIRM) << 60;
    key2 = 128 | which << 6 | (f1 != 0) << 5 | t->kind[a] << 3 | t->kind[b] << 1 | (t->region[a] == t->region[b]);
    memo = memos + ((key * 0x9E3779B97F4A7C15ull ^ (u64)key2 * 0xC2B2AE3D27D4EB4Full) >> (64 - MEMO_BITS));
    if (memo->key == key && memo->key2 == key2) return pair(r, &c, memo->first, memo->p, r->mode == READ ? 0 : whichever(r, &c, (int[]){memo->first, !memo->first}, 2, r->truth(t, ux / UNIT, uy / UNIT, 1), 1));
  }
  describe(t, &c, ux, uy, scale, (f32)level, f1, 0, from, fine);
  f32 *d = c.dense[c.n];
  for (int i = 0; i < DENSE; i++) d[i] = 0;
  d[0] = (f32)level * 0.1f, d[2] = 1, d[9] = (f32)from * 0.25f;
  int n = c.n + !fine, want = -1; // too late for new labels at the fine levels
  if (r->mode != READ) {
    want = r->truth(t, ux / UNIT, uy / UNIT, level > FIRM);
    if (r->mode == COLLECT) {
      int soft = want < -1, j = 0;
      want = whichever(r, &c, 0, c.n, want, fine);
      if (soft) return want < 0 ? c.label[0] : want;
      while (j < c.n && c.label[j] != want) j++;
      r->seed = r->seed * 1664525u + 1013904223u;
      if ((r->seed >> 8) % r->rate == 0 && r->used < r->room) {
        Record *o = r->records + r->used++;
        if (n < 2 || j >= n) { r->used--; return want < 0 ? c.label[0] : want; }
        o->n = n, o->target = j, o->which = net, o->level = level;
        copy(o->mask, c.mask, sizeof o->mask), copy(o->dense, c.dense, sizeof o->dense);
      }
      return want < 0 ? c.label[0] : want;
    }
  }
  f32 s[CANDS], e[CANDS], top = -1e30f, sum = 0;
  int order[CANDS];
  for (int j = 0; j < n; j++) {
    s[j] = score(nets + net, c.mask[j], c.dense[j]);
    if (s[j] > top) top = s[j];
    int i = j;
    for (; i > 0 && s[order[i - 1]] < s[j]; i--) order[i] = order[i - 1];
    order[i] = j;
  }
  want = whichever(r, &c, order, n, want, fine);
  for (int i = n - 1; i >= 0; i--) sum += e[i] = exp2_fast((s[order[i]] - top) * 1.442695f);
  if (memo) {
    u32 p = (u32)(e[0] / sum * 65536.0f);
    memo->key = key, memo->key2 = key2, memo->first = order[0], memo->p = p < 24 ? 24 : p > 65512 ? 65512 : p;
    return pair(r, &c, memo->first, memo->p, want);
  }
  if (r->mode == WRITE && fine) { // keep the likeliest when the right one is out of reach
    int j = 0;
    while (j < c.n && c.label[j] != want) j++;
    if (j == c.n) want = c.label[order[0]];
  }
  for (int i = 0; i < n; i++) {
    int label = c.label[order[i]], hit = i == n - 1;
    if (!hit) {
      u32 p = (u32)(e[i] / sum * 65536.0f);
      p = p < 24 ? 24 : p > 65512 ? 65512 : p;
      if (r->mode == READ) hit = get_bit(r->coder, p);
      else {
        hit = label == NONE ? 1 : label == want;
        if (label == NONE) for (int k = i + 1; k < n; k++) if (c.label[order[k]] == want) hit = 0;
        put_bit(r->coder, hit, p);
      }
      sum -= e[i];
    }
    if (!hit) continue;
    if (label != NONE) return label;
    int bits = 0;
    while ((1 << bits) < t->labels) bits++;
    if (r->mode == READ) {
      want = 0;
      for (int b = 0; b < bits; b++) want = want << 1 | get_bit(r->coder, 32768);
      return want < t->labels ? want : 0;
    }
    for (int b = bits - 1; b >= 0; b--) put_bit(r->coder, want >> b & 1, 32768);
    return want;
  }
  return 0;
}

#define POWER(n) (f32)(1u << (n))
static inline int wants_split(const Tile *t, const u16 *lab, int wide, int level) {
  int a = lab[0], b = lab[wide], w = (1 << t->k) + 1, c = lab[(i64)wide * w], d = lab[(i64)wide * w + wide];
  if (a == b && a == c && a == d) return level < ALWAYS;
  if (level < ALWAYS) return 1;
  // A border is worth more the more people and land lie on its two sides, and each finer level costs four times as much.
  int four[4] = {a, b, c, d}, land = -1, mixed = 0, sea = 0, regions = 0;
  f32 worth = 0;
  for (int i = 0; i < 4; i++) {
    int l = four[i], seen = 0;
    for (int j = 0; j < i; j++) seen |= four[j] == l;
    if (seen) continue;
    if (t->kind[l] == 2) { sea = 1; continue; }
    if (land >= 0) mixed = 1, regions |= t->region[land] != t->region[l];
    land = l;
    if (t->kind[l] == 0) worth += POWER(t->depth[l]);
  }
  if (sea && !mixed) return level < COAST;
  return worth + (regions ? POWER(world.rural_depth) : 0) >= POWER(2 * level + 2);
}

static void run_corners(Run *r) {
  Tile *t = r->t;
  int size = 1 << t->k, w = size + 1;
  t->done = 0;
  for (int i = 0; i < 4; i++) t->lab[(i & 1) * size + (i64)(i >> 1) * size * w] = NONE;
  for (int i = 0; i < 4; i++) t->lab[(i & 1) * size + (i64)(i >> 1) * size * w] = decide(r, 1, (i & 1) * size, (i >> 1) * size, size, 0, 0);
}
static void run_level(Run *r) {
  Tile *t = r->t;
  int k = t->k, size = 1 << k, w = size + 1, level = t->done++;
  u16 *lab = t->lab;
  {
    int cells = 1 << level, wide = size >> level, half = wide >> 1;
    u8 *split = t->split + t->split_at[level];
    for (int cy = 0; cy < cells; cy++) {
      const u16 *row = lab + (i64)cy * wide * w;
      for (int cx = 0; cx < cells; cx++) split[cy * cells + cx] = wants_split(t, row + cx * wide, wide, level);
    }
    if (level >= ALWAYS)
      for (int i = 0; i < t->implicit; i++) { // a town no lattice point has found yet
        if (t->depth[i] < 2 * level + 2 || t->x[i] < 0 || t->y[i] < 0 || t->x[i] >= UNIT || t->y[i] >= UNIT) continue;
        int cx = (int)(t->x[i] * (f32)cells / UNIT), cy = (int)(t->y[i] * (f32)cells / UNIT);
        const u16 *at = lab + (i64)cy * wide * w + cx * wide;
        if (at[0] != i && at[wide] != i && at[(i64)wide * w] != i && at[(i64)wide * w + wide] != i) split[cy * cells + cx] = 1;
      }
    for (int cy = 0; cy < cells; cy++)
      for (int cx = 0; cx < cells; cx++) {
        int x = cx * wide + half, y = cy * wide + half;
        lab[(i64)y * w + x] = split[cy * cells + cx] ? decide(r, 0, x, y, half, level + 1, 0) : lab[(i64)(y - half) * w + x - half];
      }
    for (int y = 0; y <= size; y += half) {
      int odd = (y / half) & 1, cy = y / wide;
      for (int x = odd ? 0 : half; x <= size; x += wide) {
        int cx = x / wide, coded;
        if (odd) coded = (cx < cells && split[cy * cells + cx]) || (cx > 0 && split[cy * cells + cx - 1]);
        else coded = (cy < cells && split[cy * cells + cx]) || (cy > 0 && split[(cy - 1) * cells + cx]);
        lab[(i64)y * w + x] = coded ? decide(r, 1, x, y, half, level + 1, odd ? 1.0f : 0.0f) : odd ? lab[(i64)(y - half) * w + x] : lab[(i64)y * w + x - half];
      }
    }
  }
}

static f64 spent(const Coder *c) { return 8.0 * (f64)(i64)c->at - (f64)log2_fast((f32)(c->high - c->low) + 1.0f); }
static void run(Run *r) {
  run_corners(r);
  while (r->t->done < r->t->k) {
    f64 before = spent(r->coder);
    run_level(r);
    r->bits[r->t->done] = spent(r->coder) - before;
  }
}

// Whether finer levels can still change the answer at a point: not when one label fills the 5 by 5 cells around it,
// because a border seen only later can move into them by less than one cell.
static int settled(const Tile *t, f64 fx, f64 fy) {
  int level = t->done, cells = 1 << level, wide = 1 << (t->k - level), w = (1 << t->k) + 1, cx = (int)(fx * cells), cy = (int)(fy * cells);
  if (level == t->k) return 1;
  if (level <= ALWAYS) return 0;
  int x0 = cx < 2 ? 0 : cx - 2, y0 = cy < 2 ? 0 : cy - 2, x1 = cx + 3 > cells ? cells : cx + 3, y1 = cy + 3 > cells ? cells : cy + 3, label = t->lab[(i64)cy * wide * w + cx * wide];
  for (int y = y0; y <= y1; y++) for (int x = x0; x <= x1; x++) if (t->lab[(i64)y * wide * w + x * wide] != label) return 0;
  f32 one = (f32)UNIT / (f32)cells, left = (f32)x0 * one, right = (f32)x1 * one, top = (f32)y0 * one, bottom = (f32)y1 * one;
  for (int by = (int)(top + HALO) / BIN; by <= (int)(bottom + HALO) / BIN && by < BINS; by++)
    for (int bx = (int)(left + HALO) / BIN; bx <= (int)(right + HALO) / BIN && bx < BINS; bx++)
      for (int i = bins[by * BINS + bx]; i >= 0; i = t->next[i])
        if (i != label && t->depth[i] >= 2 * level + 2 && t->x[i] >= left && t->x[i] <= right && t->y[i] >= top && t->y[i] <= bottom) return 0;
  return 1;
}

// The label at any point of an opened tile. fx, fy: 0 to 1 across the tile.
static int leaf(const Tile *t, f64 fx, f64 fy) {
  for (int level = t->done - 1; level >= 0; level--) {
    int cells = 1 << level;
    if (t->split[t->split_at[level] + (int)(fy * cells) * cells + (int)(fx * cells)]) return level + 1;
  }
  return 0;
}
static int between(const Tile *t, f64 fx, f64 fy, Choice *c) {
  int level = leaf(t, fx, fy), cells = 1 << level, wide = 1 << (t->k - level), size = 1 << t->k, w = size + 1;
  int cx = (int)(fx * cells), cy = (int)(fy * cells);
  f32 px = (f32)(fx * cells - cx), py = (f32)(fy * cells - cy);
  int flip_x = px > 0.5f, flip_y = py > 0.5f;
  if (flip_x) px = 1 - px;
  if (flip_y) py = 1 - py;
  int swap = py > px;
  if (swap) { f32 s = px; px = py; py = s; }
  // Mirrored so that the point always lies nearest corner 0,0, below the diagonal.
  c->n = 0;
  for (int i = 0; i < 24; i++) {
    static const i8 AT[24][2] = {{0,0},{1,0},{0,1},{1,1},{-1,0},{0,-1},{-1,-1},{1,-1},{-1,1},{2,0},{0,2},{2,1},{1,2},{2,-1},{-1,2},{2,2},{-2,0},{0,-2},{3,0},{0,3},{-2,1},{1,-2},{3,1},{1,3}};
    int gx = AT[i][swap], gy = AT[i][1 - swap];
    int x = (cx + (flip_x ? 1 - gx : gx)) * wide, y = (cy + (flip_y ? 1 - gy : gy)) * wide;
    if (x < 0 || y < 0 || x > size || y > size) continue;
    int label = t->lab[(i64)y * w + x], j = 0;
    while (j < c->n && c->label[j] != label) j++;
    if (j == c->n) {
      if (j == CANDS - 1) continue;
      c->label[j] = label, c->mask[j] = 0, c->n++;
    }
    c->mask[j] |= 1u << i;
  }
  if (c->n == 1) return 0;
  describe(t, c, (f32)(fx * UNIT), (f32)(fy * UNIT), (f32)wide * UNIT / (f32)size, (f32)level, px, py, c->n, 0);
  if (swap || flip_x || flip_y)
    for (int j = 0; j < c->n; j++) { // the offset to the centre turns with the rest
      f32 *d = c->dense[j], a = flip_x ? -d[6] : d[6], b = flip_y ? -d[7] : d[7];
      d[6] = swap ? b : a, d[7] = swap ? a : b;
    }
  return 1;
}
static int tile_label(const Tile *t, f64 fx, f64 fy, f32 *sure) {
  Choice c;
  if (sure) *sure = 1;
  if (!between(t, fx, fy, &c)) return c.label[0];
  int best = 0;
  f32 s[CANDS], sum = 0;
  for (int j = 0; j < c.n; j++) if ((s[j] = score(nets + 2, c.mask[j], c.dense[j])) > s[best]) best = j;
  if (sure) {
    for (int j = 0; j < c.n; j++) sum += exp2_fast((s[j] - s[best]) * 1.442695f);
    *sure = 1 / sum;
  }
  return c.label[best];
}

static void tile_start(Tile *t, const u8 *data, i32 bytes) {
  Coder c = {.high = 0xffffffff, .at = (u8 *)data, .end = (u8 *)data + bytes};
  for (int i = 0; i < 4; i++) c.code = c.code << 8 | (c.at < c.end ? *c.at++ : 0);
  t->coder = c;
  Run r = {.t = t, .coder = &t->coder, .mode = READ};
  run_corners(&r);
}
static void tile_deepen(Tile *t) { // needs this tile's bins
  Run r = {.t = t, .coder = &t->coder, .mode = READ};
  run_level(&r);
}

#include "names.h"
#ifdef __wasm__
#include "reader.h"
#else
#include "encode.h"
#endif
