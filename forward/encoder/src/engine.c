// The matcher's arithmetic, compiled to WASM SIMD by compile.sh. JS owns the memory layout and passes pointers.
// Queries hold at most 64 letters, and the reader sees at most 20 letters of a name, as in train/model.py.
#include <stdint.h>
#include <wasm_simd128.h>

#define EXPORT(name) __attribute__((export_name(#name))) name
typedef v128_t v;
#define LOAD wasm_v128_load
#define STORE wasm_v128_store
#define SPLAT wasm_f32x4_splat
#define ADD wasm_f32x4_add
#define MUL wasm_f32x4_mul

static float scratch[1 << 18] __attribute__((aligned(16)));

// y[n×b] = x[n×a] · w[a×b] + bias. Only nonzero inputs are visited: a ReLU leaves about half.
static void multiply(const float *x, int n, int a, const float *w, const float *bias, int b, float *y) {
  static int used[2048];
  for (int r = 0; r < n; r++, x += a, y += b) {
    int m = 0, c = 0;
    for (int i = 0; i < a; i++) used[m] = i, m += x[i] != 0;
    for (; c + 32 <= b; c += 32) {
      v s[8];
      for (int k = 0; k < 8; k++) s[k] = bias ? LOAD(bias + c + 4 * k) : SPLAT(0);
      for (int j = 0; j < m; j++) {
        v xi = wasm_v128_load32_splat(x + used[j]);
        const float *row = w + used[j] * b + c;
#pragma clang loop unroll(full)
        for (int k = 0; k < 8; k++) s[k] = ADD(s[k], MUL(xi, LOAD(row + 4 * k)));
      }
      for (int k = 0; k < 8; k++) STORE(y + c + 4 * k, s[k]);
    }
    for (; c + 4 <= b; c += 4) {
      v s = bias ? LOAD(bias + c) : SPLAT(0);
      for (int j = 0; j < m; j++) s = ADD(s, MUL(wasm_v128_load32_splat(x + used[j]), LOAD(w + used[j] * b + c)));
      STORE(y + c, s);
    }
    for (; c < b; c++) {
      float s = bias ? bias[c] : 0;
      for (int j = 0; j < m; j++) s += x[used[j]] * w[used[j] * b + c];
      y[c] = s;
    }
  }
}

// The same product with whole-number weights, twice as fast: m is their step, then panels of 16 outputs that keep the
// weights of two inputs side by side. Inputs round to 12 bits, far finer than the weights. a must be even and b a multiple of 16.
static void apply(const float *x, int n, int a, const float *m, const float *bias, int b, float *y) {
  static int16_t rounded[1 << 17] __attribute__((aligned(16)));
  v top = wasm_f32x4_splat(1e-9f);
  for (int i = 0; i < n * a; i += 4) top = wasm_f32x4_pmax(top, wasm_f32x4_abs(LOAD(x + i)));
  top = wasm_f32x4_pmax(top, wasm_i32x4_shuffle(top, top, 2, 3, 0, 1));
  top = wasm_f32x4_pmax(top, wasm_i32x4_shuffle(top, top, 1, 0, 3, 2));
  float fine = 2047 / wasm_f32x4_extract_lane(top, 0);
  v scale = SPLAT(fine), back = SPLAT(m[0] / fine);
  for (int i = 0; i < n * a; i += 8)
    STORE(rounded + i, wasm_i16x8_narrow_i32x4(wasm_i32x4_trunc_sat_f32x4(wasm_f32x4_nearest(MUL(LOAD(x + i), scale))), wasm_i32x4_trunc_sat_f32x4(wasm_f32x4_nearest(MUL(LOAD(x + i + 4), scale)))));
  const int16_t *weights = (const int16_t *)(m + 4), *r = rounded;
  int row = 0;
  for (; row + 2 <= n; row += 2, r += 2 * a, y += 2 * b)
    for (int c = 0; c < b; c += 16) {
      const int16_t *w = weights + c * a;
      v s0 = wasm_i32x4_splat(0), s1 = s0, s2 = s0, s3 = s0, t0 = s0, t1 = s0, t2 = s0, t3 = s0;
      for (int j = 0; j < a; j += 2, w += 32) {
        v e = wasm_v128_load32_splat(r + j), f = wasm_v128_load32_splat(r + a + j), w0 = LOAD(w), w1 = LOAD(w + 8), w2 = LOAD(w + 16), w3 = LOAD(w + 24);
        s0 = wasm_i32x4_add(s0, wasm_i32x4_dot_i16x8(e, w0)), s1 = wasm_i32x4_add(s1, wasm_i32x4_dot_i16x8(e, w1));
        s2 = wasm_i32x4_add(s2, wasm_i32x4_dot_i16x8(e, w2)), s3 = wasm_i32x4_add(s3, wasm_i32x4_dot_i16x8(e, w3));
        t0 = wasm_i32x4_add(t0, wasm_i32x4_dot_i16x8(f, w0)), t1 = wasm_i32x4_add(t1, wasm_i32x4_dot_i16x8(f, w1));
        t2 = wasm_i32x4_add(t2, wasm_i32x4_dot_i16x8(f, w2)), t3 = wasm_i32x4_add(t3, wasm_i32x4_dot_i16x8(f, w3));
      }
      v out[8] = {s0, s1, s2, s3, t0, t1, t2, t3};
#pragma clang loop unroll(full)
      for (int k = 0; k < 8; k++) STORE(y + (k >> 2) * b + c + 4 * (k & 3), ADD(LOAD(bias + c + 4 * (k & 3)), MUL(back, wasm_f32x4_convert_i32x4(out[k]))));
    }
  if (row < n)
    for (int c = 0; c < b; c += 16) {
      const int16_t *w = weights + c * a;
      v s0 = wasm_i32x4_splat(0), s1 = s0, s2 = s0, s3 = s0;
      for (int j = 0; j < a; j += 2, w += 32) {
        v e = wasm_v128_load32_splat(r + j);
        s0 = wasm_i32x4_add(s0, wasm_i32x4_dot_i16x8(e, LOAD(w))), s1 = wasm_i32x4_add(s1, wasm_i32x4_dot_i16x8(e, LOAD(w + 8)));
        s2 = wasm_i32x4_add(s2, wasm_i32x4_dot_i16x8(e, LOAD(w + 16))), s3 = wasm_i32x4_add(s3, wasm_i32x4_dot_i16x8(e, LOAD(w + 24)));
      }
      v out[4] = {s0, s1, s2, s3};
#pragma clang loop unroll(full)
      for (int k = 0; k < 4; k++) STORE(y + c + 4 * k, ADD(LOAD(bias + c + 4 * k), MUL(back, wasm_f32x4_convert_i32x4(out[k]))));
    }
}

static float sum(v x) {
  return wasm_f32x4_extract_lane(x, 0) + wasm_f32x4_extract_lane(x, 1) + wasm_f32x4_extract_lane(x, 2) + wasm_f32x4_extract_lane(x, 3);
}

static float dot(const float *a, const float *b, int n) {
  v s = SPLAT(0);
  for (int i = 0; i < n; i += 4) s = ADD(s, MUL(LOAD(a + i), LOAD(b + i)));
  return sum(s);
}

static void relu(float *x, int n) {
  for (int i = 0; i < n; i += 4) STORE(x + i, wasm_f32x4_max(LOAD(x + i), SPLAT(0)));
}

// Layer norm; g holds d gains then d offsets.
static void normalise(const float *x, int n, int d, const float *g, float *y) {
  for (int r = 0; r < n; r++, x += d, y += d) {
    v s = SPLAT(0), q = SPLAT(0);
    for (int i = 0; i < d; i += 4) s = ADD(s, LOAD(x + i));
    v mean = SPLAT(sum(s) / d);
    for (int i = 0; i < d; i += 4) {
      v e = wasm_f32x4_sub(LOAD(x + i), mean);
      q = ADD(q, MUL(e, e));
    }
    v scale = SPLAT(1 / __builtin_sqrtf(sum(q) / d + 1e-5f));
    for (int i = 0; i < d; i += 4) STORE(y + i, ADD(MUL(MUL(wasm_f32x4_sub(LOAD(x + i), mean), scale), LOAD(g + i)), LOAD(g + d + i)));
  }
}

static v exponential(v x) {
  x = wasm_f32x4_max(MUL(x, SPLAT(1.44269504f)), SPLAT(-126));
  v whole = wasm_f32x4_floor(x), f = wasm_f32x4_sub(x, whole);
  v p = SPLAT(1.8775767e-3f);
  p = ADD(MUL(p, f), SPLAT(8.9893397e-3f));
  p = ADD(MUL(p, f), SPLAT(5.5826318e-2f));
  p = ADD(MUL(p, f), SPLAT(2.4015361e-1f));
  p = ADD(MUL(p, f), SPLAT(6.9315308e-1f));
  p = ADD(MUL(p, f), SPLAT(9.9999994e-1f));
  return MUL(p, wasm_i32x4_shl(wasm_i32x4_add(wasm_i32x4_trunc_sat_f32x4(whole), wasm_i32x4_splat(127)), 23));
}

// Softmax over the first n of `room` values; the rest become 0.
static void softmax(float *x, int n, int room) {
  for (int i = n; i < room; i++) x[i] = -1e4f;
  v top = SPLAT(-1e4f), s = SPLAT(0);
  for (int i = 0; i < room; i += 4) top = wasm_f32x4_pmax(top, LOAD(x + i));
  top = wasm_f32x4_pmax(top, wasm_i32x4_shuffle(top, top, 2, 3, 0, 1));
  top = wasm_f32x4_pmax(top, wasm_i32x4_shuffle(top, top, 1, 0, 3, 2));
  for (int i = 0; i < room; i += 4) {
    v e = exponential(wasm_f32x4_sub(LOAD(x + i), top));
    STORE(x + i, e);
    s = ADD(s, e);
  }
  v scale = SPLAT(1 / sum(s));
  for (int i = 0; i < room; i += 4) STORE(x + i, MUL(LOAD(x + i), scale));
}

// Weights are read in the order train/export.py writes them.
static const float *take(const float **w, int n) {
  const float *at = *w;
  *w += (n + 3) & ~3;
  return at;
}

// A whole-number matrix, as apply reads it.
static const float *matrix(const float **w, int a, int b) { return take(w, 4 + a * b / 2); }

// x += down(relu(up(norm(y))))
static void feed(float *x, const float *y, int n, int d, int wide, const float **w, float *room) {
  const float *g = take(w, 2 * d), *up = matrix(w, d, wide), *ub = take(w, wide), *down = matrix(w, wide, d), *db = take(w, d);
  float *h = room, *u = h + n * d, *o = u + n * wide;
  normalise(y, n, d, g, h);
  apply(h, n, d, up, ub, wide, u);
  relu(u, n * wide);
  apply(u, n, wide, down, db, d, o);
  for (int i = 0; i < n * d; i += 4) STORE(x + i, ADD(LOAD(x + i), LOAD(o + i)));
}

// Only the first `kept` rows come out updated, which saves most of a reranker's last block.
static void attention(float *x, int n, int kept, int d, int wide, int heads, const float **w, float *room) {
  const float *g = take(w, 2 * d), *qkv = matrix(w, d, 3 * d), *qb = take(w, 3 * d), *out = matrix(w, d, d), *ob = take(w, d);
  int e = d / heads, n4 = (n + 3) & ~3;
  float *h = room, *p = h + n * d, *mixed = p + n * 3 * d, *q = mixed + n * d, *k = q + n * e, *val = k + e * n4, *a = val + n4 * e, *o = a + n * n4;
  normalise(x, n, d, g, h);
  apply(h, n, d, qkv, qb, 3 * d, p);
  v scale = SPLAT(1 / __builtin_sqrtf(e));
  for (int j = 0; j < heads; j++) {
    for (int r = 0; r < n4; r++) {
      const float *row = p + (r < n ? r : 0) * 3 * d + j * e;
      for (int i = 0; i < e; i++) k[i * n4 + r] = r < n ? row[d + i] : 0;
      for (int i = 0; i < e; i += 4) {
        if (r < n) STORE(q + r * e + i, MUL(LOAD(row + i), scale));
        STORE(val + r * e + i, LOAD(row + 2 * d + i));
      }
    }
    multiply(q, kept, e, k, 0, n4, a);
    for (int r = 0; r < kept; r++) softmax(a + r * n4, n, n4);
    multiply(a, kept, n4, val, 0, e, o);
    for (int r = 0; r < kept; r++)
      for (int i = 0; i < e; i += 4) STORE(mixed + r * d + j * e + i, LOAD(o + r * e + i));
  }
  apply(mixed, kept, d, out, ob, d, h);
  for (int i = 0; i < kept * d; i += 4) STORE(x + i, ADD(LOAD(x + i), LOAD(h + i)));
  feed(x, x, kept, d, wide, w, room);
}

static void convolution(float *x, int n, int d, int wide, const float **w, float *room) {
  const float *depth = take(w, 5 * d);
  for (int r = 0; r < n; r++)
    for (int i = 0; i < d; i += 4) {
      v s = SPLAT(0);
      for (int k = 0; k < 5; k++)
        if (r + k >= 2 && r + k - 2 < n) s = ADD(s, MUL(LOAD(x + (r + k - 2) * d + i), LOAD(depth + k * d + i)));
      STORE(room + r * d + i, s);
    }
  feed(x, room, n, d, wide, w, room + n * d);
}

// Encodes a query into h[n×d] and its search vector e[D]; returns the logit for "not a place".
float EXPORT(query)(const uint16_t *tokens, int n, int d, int wide, int heads, int blocks, int c, int D, const float *letters, const float *w, float *h, float *e) {
  float *x = scratch, *room = scratch + n * d;
  const float *up = matrix(&w, c, d), *ub = take(&w, d), *position = take(&w, 64 * d);
  for (int r = 0; r < n; r++)
    for (int i = 0; i < c; i += 4) STORE(room + r * c + i, LOAD(letters + tokens[r] * c + i));
  apply(room, n, c, up, ub, d, x);
  for (int i = 0; i < n * d; i += 4) STORE(x + i, ADD(LOAD(x + i), LOAD(position + i)));
  // Bit b of `blocks` is set when block b is attention; a leading 1 marks the end.
  for (; blocks > 1; blocks >>= 1) blocks & 1 ? attention(x, n, n, d, wide, heads, &w, room) : convolution(x, n, d, wide, &w, room);
  const float *g = take(&w, 2 * d), *focus = take(&w, d), *fb = take(&w, 1), *out = matrix(&w, d, D), *ob = take(&w, D), *none = take(&w, d), *nb = take(&w, 1);
  normalise(x, n, d, g, h);
  float *a = room, *pooled = room + 64;
  multiply(h, n, d, focus, fb, 1, a);
  softmax(a, n, (n + 3) & ~3);
  multiply(a, 1, n, h, 0, d, pooled);
  apply(pooled, 1, d, out, ob, D, e);
  float length = 1 / __builtin_sqrtf(dot(e, e, D));
  for (int i = 0; i < D; i++) e[i] *= length;
  return dot(pooled, none, d) + nb[0];
}

static float peak(const float *x, int n) {
  float top = 1e-6f;
  for (int i = 0; i < n; i++) {
    float a = __builtin_fabsf(x[i]);
    if (a > top) top = a;
  }
  return top;
}

static int16_t whole(float x) { return (int16_t)__builtin_nearbyintf(x); }

// Four numbers of a trigram's vector, before its step.
static inline v entries(const int16_t *t) { return wasm_f32x4_convert_i32x4(wasm_i32x4_load16x4(t)); }

// Copies n one-byte weights to where they're used: a matrix as apply reads it, and anything else as floats.
void EXPORT(unpack)(const int8_t *from, int n, float step, int inputs, int outputs, float *to) {
  if (!inputs) {
    for (int i = 0; i < n; i++) to[i] = from[i] * step;
    return;
  }
  to[0] = step;
  int16_t *w = (int16_t *)(to + 4);
  for (int j = 0; j < inputs; j++)
    for (int c = 0; c < outputs; c++) w[(c & ~15) * inputs + (j & ~1) * 16 + (c & 15) * 2 + (j & 1)] = *from++;
}

// How often each run of 1-4 letters occurs in names, by the letter classes of chance.ts. `counts` holds four tables of 2^5 to 2^20.
void EXPORT(tally)(const uint16_t *letters, const uint32_t *starts, const uint8_t *classes, int from, int to, uint32_t *counts) {
  uint32_t *two = counts + (1 << 5), *three = two + (1 << 10), *four = three + (1 << 15);
  for (int i = from; i < to; i++) {
    uint32_t key = 0;
    for (uint32_t j = starts[i]; j <= starts[i + 1]; j++) {
      key = (key << 5 | (j < starts[i + 1] ? classes[letters[j]] : 0)) & 0xfffff;
      counts[key & 31]++, two[key & 1023]++, three[key & 32767]++, four[key]++;
    }
  }
}

// The functions below take pieces of a long job, because engines only swap in fast code between calls.

// Vectors for n letter trigrams. The first layer is a sum over three letters, so each letter's share is computed once:
// `spelled` holds positions in `used`, the distinct letters of all place names. The table keeps them as 16-bit numbers after their
// step, so this runs twice: a first pass, with step 0, that returns the largest entry, and a second that stores them.
float EXPORT(trigrams)(const uint16_t *spelled, int from, int to, const uint16_t *used, int kinds, int c, int hidden, int D, const float *letters, const float *w, float *shares, float step, float *out) {
  const float *up = take(&w, 3 * c * hidden), *ub = take(&w, hidden), *down = take(&w, hidden * D), *db = take(&w, D);
  if (from == 0)
    for (int k = 0; k < 3; k++)
      for (int l = 0; l < kinds; l++) multiply(letters + used[l] * c, 1, c, up + k * c * hidden, 0, hidden, shares + (k * kinds + l) * hidden);
  float *h = scratch;
  int rows = to - from;
  for (int t = 0; t < rows; t++) {
    const uint16_t *three = spelled + 3 * (from + t);
    const float *a = shares + three[0] * hidden, *b = shares + (kinds + three[1]) * hidden, *z = shares + (2 * kinds + three[2]) * hidden;
    for (int i = 0; i < hidden; i += 4) STORE(h + t * hidden + i, ADD(ADD(LOAD(ub + i), LOAD(a + i)), ADD(LOAD(b + i), LOAD(z + i))));
  }
  relu(h, rows * hidden);
  float *y = h + rows * hidden;
  multiply(h, rows, hidden, down, db, D, y);
  if (!step) return peak(y, rows * D);
  out[0] = step;
  int16_t *row = (int16_t *)(out + 4) + from * D;
  for (int i = 0; i < rows * D; i++) row[i] = whole(y[i] / step);
  return 0;
}

// One vector per region, from the trigrams of its name.
void EXPORT(regions)(const uint16_t *ids, const uint32_t *starts, int count, int D, const float *trigram, const float *w, float *out) {
  const float *mix = take(&w, D * D), *bias = take(&w, D);
  const int16_t *table = (const int16_t *)(trigram + 4);
  float *s = scratch;
  for (int r = 0; r < count; r++) {
    int from = starts[r], n = starts[r + 1] - from;
    v g = SPLAT(trigram[0] / __builtin_sqrtf(n > 0 ? n : 1));
    for (int i = 0; i < D; i += 4) STORE(s + i, SPLAT(0));
    for (int j = 0; j < n; j++)
      for (int i = 0; i < D; i += 4) STORE(s + i, ADD(LOAD(s + i), MUL(g, entries(table + ids[from + j] * D + i))));
    multiply(s, 1, D, mix, bias, D, out + r * D);
  }
}

typedef struct {
  const uint16_t *ids;
  const uint32_t *starts;
  const uint16_t *country, *region;
  const uint8_t *bucket;
  const float *trigram, *gate, *countries, *regions, *prior;
} World;

// The vector of place p, at full precision and unit length times `scale`.
static void vector(const World *o, int p, int D, float scale, float *s) {
  int from = o->starts[p], n = o->starts[p + 1] - from;
  const float *country = o->countries + o->country[p] * D, *region = o->regions + o->region[p] * D;
  for (int i = 0; i < D; i += 4) STORE(s + i, ADD(LOAD(country + i), LOAD(region + i)));
  for (int j = 0; j < n; j++) {
    int left = j < 7 ? j : 7, right = n - 1 - j < 7 ? n - 1 - j : 7;
    v g = SPLAT(o->gate[left * 8 + right] * o->trigram[0]);
    const int16_t *t = (const int16_t *)(o->trigram + 4) + o->ids[from + j] * D;
    for (int i = 0; i < D; i += 4) STORE(s + i, ADD(LOAD(s + i), MUL(g, entries(t + i))));
  }
  v g = SPLAT(scale / __builtin_sqrtf(dot(s, s, D)));
  for (int i = 0; i < D; i += 4) STORE(s + i, MUL(LOAD(s + i), g));
}

// places works in 16-bit fixed point, because it runs a few million additions of trigram vectors. This fills `narrow` with the
// gates, countries and regions at that width.
void EXPORT(narrows)(const World *o, int nations, int regions, int D, int16_t *narrow) {
  float loudest = peak(o->gate, 64), step = 1 / (loudest * o->trigram[0]);
  for (int i = 0; i < 64; i++) *narrow++ = whole(o->gate[i] / loudest * 32767);
  for (int i = 0; i < nations * D; i++) *narrow++ = whole(__builtin_fmaxf(-32767, __builtin_fminf(32767, o->countries[i] * step)));
  for (int i = 0; i < regions * D; i++) *narrow++ = whole(__builtin_fmaxf(-32767, __builtin_fminf(32767, o->regions[i] * step)));
}

// One int8 vector per place.
void EXPORT(places)(const World *o, int nations, int start, int end, int D, float unit, const int16_t *gate, int8_t *out) {
  const int16_t *trigram = (const int16_t *)(o->trigram + 4), *country = gate + 64, *region = country + nations * D;
  out += start * D;
  v128_t total[32];
  for (int p = start; p < end; p++, out += D) {
    int from = o->starts[p], n = o->starts[p + 1] - from;
    for (int c = 0; c < D; c += 32) {
      v s[4];
#pragma clang loop unroll(full)
      for (int k = 0; k < 4; k++) s[k] = wasm_i16x8_add_sat(LOAD(country + o->country[p] * D + c + 8 * k), LOAD(region + o->region[p] * D + c + 8 * k));
      for (int j = 0; j < n; j++) {
        int left = j < 7 ? j : 7, right = n - 1 - j < 7 ? n - 1 - j : 7;
        v g = wasm_i16x8_splat(gate[left * 8 + right]);
        const int16_t *t = trigram + o->ids[from + j] * D + c;
#pragma clang loop unroll(full)
        for (int k = 0; k < 4; k++) s[k] = wasm_i16x8_add_sat(s[k], wasm_i16x8_q15mulr_sat(LOAD(t + 8 * k), g));
      }
#pragma clang loop unroll(full)
      for (int k = 0; k < 4; k++) total[c / 8 + k] = s[k];
    }
    v energy = SPLAT(0);
    for (int i = 0; i < D / 8; i++) {
      v low = wasm_f32x4_convert_i32x4(wasm_i32x4_extend_low_i16x8(total[i])), high = wasm_f32x4_convert_i32x4(wasm_i32x4_extend_high_i16x8(total[i]));
      energy = ADD(energy, ADD(MUL(low, low), MUL(high, high)));
    }
    v g = SPLAT(unit / __builtin_sqrtf(sum(energy)));
    for (int i = 0; i < D / 8; i += 2) {
      v q[4];
#pragma clang loop unroll(full)
      for (int k = 0; k < 2; k++) {
        q[2 * k] = wasm_i32x4_trunc_sat_f32x4(wasm_f32x4_nearest(MUL(g, wasm_f32x4_convert_i32x4(wasm_i32x4_extend_low_i16x8(total[i + k])))));
        q[2 * k + 1] = wasm_i32x4_trunc_sat_f32x4(wasm_f32x4_nearest(MUL(g, wasm_f32x4_convert_i32x4(wasm_i32x4_extend_high_i16x8(total[i + k])))));
      }
      STORE(out + 8 * i, wasm_i8x16_narrow_i16x8(wasm_i16x8_narrow_i32x4(q[0], q[1]), wasm_i16x8_narrow_i32x4(q[2], q[3])));
    }
  }
}

// The k best places by e·vector·scale + prior[bucket], best first. `unit` is the int8 value of 1.0 in both vectors.
//
// Sums stay in 16 bits: a lane only overflows if it holds a third of both vectors' energy, and then it saturates.
void EXPORT(search)(const float *e, const World *o, const int8_t *vectors, int count, int D, float scale, float unit, int k, uint32_t *best, float *scores) {
  int8_t *q = (int8_t *)scratch;
  for (int i = 0; i < D; i++) q[i] = wasm_i8x16_extract_lane(wasm_i8x16_narrow_i16x8(wasm_i16x8_splat(__builtin_nearbyintf(e[i] * unit)), wasm_i16x8_splat(0)), 0);
  scale /= unit * unit;
  int held = 0;
  for (int p = 0; p < count; p++, vectors += D) {
    v s = wasm_i16x8_splat(0), t = s;
    for (int i = 0; i < D; i += 16) {
      v x = LOAD(vectors + i), y = LOAD(q + i);
      s = wasm_i16x8_add_sat(s, wasm_i16x8_extmul_low_i8x16(x, y));
      t = wasm_i16x8_add_sat(t, wasm_i16x8_extmul_high_i8x16(x, y));
    }
    s = wasm_i32x4_add(wasm_i32x4_extadd_pairwise_i16x8(s), wasm_i32x4_extadd_pairwise_i16x8(t));
    s = wasm_i32x4_add(s, wasm_i32x4_shuffle(s, s, 2, 3, 0, 1));
    float score = (wasm_i32x4_extract_lane(s, 0) + wasm_i32x4_extract_lane(s, 1)) * scale + o->prior[o->bucket[p]];
    if (held == k && score <= scores[k - 1]) continue;
    int j = held < k ? held++ : k - 1;
    for (; j > 0 && scores[j - 1] < score; j--) scores[j] = scores[j - 1], best[j] = best[j - 1];
    scores[j] = score, best[j] = p;
  }
}

// Search scores again at full precision, for any list of places.
void EXPORT(rescore)(const float *e, const World *o, int D, float scale, int k, const uint32_t *best, float *scores) {
  for (int j = 0; j < k; j++) {
    vector(o, best[j], D, 1, scratch);
    scores[j] = dot(e, scratch, D) * scale + o->prior[o->bucket[best[j]]];
  }
}

// Softmax over a row split in two parts, a[0..n) and b[0..m). Both have room for whole vectors.
static void split_softmax(float *a, int n, float *b, int m) {
  int n4 = (n + 3) & ~3, m4 = (m + 3) & ~3;
  for (int i = n; i < n4; i++) a[i] = -1e4f;
  for (int i = m; i < m4; i++) b[i] = -1e4f;
  v top = SPLAT(-1e4f), s = SPLAT(0);
  for (int i = 0; i < n4; i += 4) top = wasm_f32x4_pmax(top, LOAD(a + i));
  for (int i = 0; i < m4; i += 4) top = wasm_f32x4_pmax(top, LOAD(b + i));
  top = wasm_f32x4_pmax(top, wasm_i32x4_shuffle(top, top, 2, 3, 0, 1));
  top = wasm_f32x4_pmax(top, wasm_i32x4_shuffle(top, top, 1, 0, 3, 2));
  for (int i = 0; i < n4; i += 4) { v e = exponential(wasm_f32x4_sub(LOAD(a + i), top)); STORE(a + i, e); s = ADD(s, e); }
  for (int i = 0; i < m4; i += 4) { v e = exponential(wasm_f32x4_sub(LOAD(b + i), top)); STORE(b + i, e); s = ADD(s, e); }
  v scale = SPLAT(1 / sum(s));
  for (int i = 0; i < n4; i += 4) STORE(a + i, MUL(LOAD(a + i), scale));
  for (int i = 0; i < m4; i += 4) STORE(b + i, MUL(LOAD(b + i), scale));
}

static inline int letter(int t) { return t < 4 ? 0 : t; }  // padding, unknown, space and comma all end a word

// Scores k candidates in place by reading their names against the query's letter states h[n×qd].
// `room` needs blocks·2·n4·d + 64k floats. `spelled` holds each trigram's three letters as query tokens.
void EXPORT(read)(const uint16_t *tokens, const float *h, int n, int qd, int D, int d, int wide, int heads, int blocks, const World *o, const uint16_t *spelled, const uint32_t *best, float *scores, int k, int nations, const float *w, float *room) {
  const float *name = matrix(&w, D, d), *nb = take(&w, d), *place = matrix(&w, D, d), *pb = take(&w, d), *countries = take(&w, nations * d);
  const float *population = take(&w, 26 * d), *position = take(&w, 20 * d), *trust = take(&w, 1);
  int e = d / heads, n4 = (n + 3) & ~3;

  // The query's keys and values, once per block. Keys are stored sideways, ready to multiply by.
  float *far = room, *space = room + blocks * 2 * n4 * d;
  const float *at = w;
  for (int b = 0; b < blocks; b++) {
    const float *memory = matrix(&at, qd, 2 * d), *mb = take(&at, 2 * d);
    take(&at, 2 * d), matrix(&at, d, 3 * d), take(&at, 3 * d), matrix(&at, d, d), take(&at, d), take(&at, 2 * heads);
    take(&at, 2 * d), matrix(&at, d, wide), take(&at, wide), matrix(&at, wide, d), take(&at, d);
    apply(h, n, qd, memory, mb, 2 * d, space);
    float *keys = far + b * 2 * n4 * d, *values = keys + n4 * d;
    for (int j = 0; j < heads; j++)
      for (int r = 0; r < n4; r++)
        for (int i = 0; i < e; i++) {
          keys[(j * e + i) * n4 + r] = r < n ? space[r * 2 * d + j * e + i] : 0;
          values[(j * n4 + r) * e + i] = r < n ? space[r * 2 * d + d + j * e + i] : 0;
        }
  }
  v shrink = SPLAT(1 / __builtin_sqrtf(e));
  for (int c = 0; c < k; c++) {
    int p = best[c], from = o->starts[p], letters = o->starts[p + 1] - from;
    if (letters > 20) letters = 20;
    int m = letters + 2, m4 = (m + 3) & ~3;
    static uint8_t same[22 * 64];
    float *x = space, *y = x + m * d, *q3 = y + m * d, *q = q3 + m * 3 * d, *key = q + m * e, *value = key + e * m4, *a = value + m4 * e, *a2 = a + m * n4, *mixed = a2 + m * m4, *t1 = mixed + m * d, *t2 = t1 + m * e, *rest = t2 + m * e;
    for (int i = 0; i < d; i += 4) STORE(x + i, ADD(LOAD(countries + o->country[p] * d + i), LOAD(population + o->bucket[p] * d + i)));
    apply(o->regions + o->region[p] * D, 1, D, place, pb, d, x + d);
    for (int j = 0; j < letters; j++)
      for (int i = 0; i < D; i += 4) STORE(rest + j * D + i, MUL(SPLAT(o->trigram[0]), entries((const int16_t *)(o->trigram + 4) + o->ids[from + j] * D + i)));
    apply(rest, letters, D, name, nb, d, x + 2 * d);
    for (int j = 0; j < letters; j++) {
      int id = o->ids[from + j];
      for (int i = 0; i < d; i += 4) STORE(x + (2 + j) * d + i, ADD(LOAD(x + (2 + j) * d + i), LOAD(position + j * d + i)));
      const uint16_t *s = spelled + 3 * id;
      int l = letter(s[0]), z = letter(s[1]), u = letter(s[2]);
      for (int r = 0; r < n; r++) {
        int hit = z && letter(tokens[r]) == z;
        same[j * 64 + r] = hit + (hit && l == (r ? letter(tokens[r - 1]) : 0) && u == (r + 1 < n ? letter(tokens[r + 1]) : 0));
      }
    }
    at = w;
    for (int b = 0; b < blocks; b++) {
      matrix(&at, qd, 2 * d), take(&at, 2 * d);
      const float *g = take(&at, 2 * d), *qkv = matrix(&at, d, 3 * d), *qb = take(&at, 3 * d), *out = matrix(&at, d, d), *ob = take(&at, d), *match = take(&at, 2 * heads);
      const float *keys = far + b * 2 * n4 * d, *values = keys + n4 * d;
      int kept = b == blocks - 1 ? 1 : m;
      normalise(x, m, d, g, y);
      apply(y, m, d, qkv, qb, 3 * d, q3);
      for (int j = 0; j < heads; j++) {
        for (int r = 0; r < m4; r++)
          for (int i = 0; i < e; i++) {
            key[i * m4 + r] = r < m ? q3[r * 3 * d + d + j * e + i] : 0;
            value[r * e + i] = r < m ? q3[r * 3 * d + 2 * d + j * e + i] : 0;
          }
        for (int r = 0; r < kept; r++)
          for (int i = 0; i < e; i += 4) STORE(q + r * e + i, MUL(LOAD(q3 + r * 3 * d + j * e + i), shrink));
        multiply(q, kept, e, keys + j * e * n4, 0, n4, a);
        multiply(q, kept, e, key, 0, m4, a2);
        float bonus[3] = {0, match[j], match[j] + match[heads + j]};
        for (int r = 2; r < kept; r++)
          for (int i = 0; i < n; i++) a[r * n4 + i] += bonus[same[(r - 2) * 64 + i]];
        for (int r = 0; r < kept; r++) split_softmax(a + r * n4, n, a2 + r * m4, m);
        multiply(a, kept, n4, values + j * n4 * e, 0, e, t1);
        multiply(a2, kept, m4, value, 0, e, t2);
        for (int r = 0; r < kept; r++)
          for (int i = 0; i < e; i += 4) STORE(mixed + r * d + j * e + i, ADD(LOAD(t1 + r * e + i), LOAD(t2 + r * e + i)));
      }
      apply(mixed, kept, d, out, ob, d, y);
      for (int i = 0; i < kept * d; i += 4) STORE(x + i, ADD(LOAD(x + i), LOAD(y + i)));
      feed(x, x, kept, d, wide, &at, rest);
    }
    const float *g = take(&at, 2 * d), *out = take(&at, d), *ob = take(&at, 1);
    normalise(x, 1, d, g, y);
    scores[c] = dot(y, out, d) + ob[0] + trust[0] * scores[c];
  }
}
