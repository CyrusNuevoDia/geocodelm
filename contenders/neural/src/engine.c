// The matcher's arithmetic, compiled to WASM SIMD by build.ts. JS owns the memory layout and passes pointers.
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

// x += down(relu(up(norm(y))))
static void feed(float *x, const float *y, int n, int d, int wide, const float **w, float *room) {
  const float *g = take(w, 2 * d), *up = take(w, d * wide), *ub = take(w, wide), *down = take(w, wide * d), *db = take(w, d);
  float *h = room, *u = h + n * d, *o = u + n * wide;
  normalise(y, n, d, g, h);
  multiply(h, n, d, up, ub, wide, u);
  relu(u, n * wide);
  multiply(u, n, wide, down, db, d, o);
  for (int i = 0; i < n * d; i += 4) STORE(x + i, ADD(LOAD(x + i), LOAD(o + i)));
}

// Only the first `kept` rows come out updated, which saves most of a reranker's last block.
static void attention(float *x, int n, int kept, int d, int wide, int heads, const float **w, float *room) {
  const float *g = take(w, 2 * d), *qkv = take(w, 3 * d * d), *qb = take(w, 3 * d), *out = take(w, d * d), *ob = take(w, d);
  int e = d / heads, n4 = (n + 3) & ~3;
  float *h = room, *p = h + n * d, *mixed = p + n * 3 * d, *q = mixed + n * d, *k = q + n * e, *val = k + e * n4, *a = val + n4 * e, *o = a + n * n4;
  normalise(x, n, d, g, h);
  multiply(h, n, d, qkv, qb, 3 * d, p);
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
  multiply(mixed, kept, d, out, ob, d, h);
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
  const float *up = take(&w, c * d), *ub = take(&w, d), *position = take(&w, 40 * d);
  for (int r = 0; r < n; r++) {
    multiply(letters + tokens[r] * c, 1, c, up, ub, d, x + r * d);
    for (int i = 0; i < d; i += 4) STORE(x + r * d + i, ADD(LOAD(x + r * d + i), LOAD(position + r * d + i)));
  }
  // Bit b of `blocks` is set when block b is attention; a leading 1 marks the end.
  for (; blocks > 1; blocks >>= 1) blocks & 1 ? attention(x, n, n, d, wide, heads, &w, room) : convolution(x, n, d, wide, &w, room);
  const float *g = take(&w, 2 * d), *focus = take(&w, d), *fb = take(&w, 1), *out = take(&w, d * D), *ob = take(&w, D), *none = take(&w, d), *nb = take(&w, 1);
  normalise(x, n, d, g, h);
  float *a = room, *pooled = room + 64;
  multiply(h, n, d, focus, fb, 1, a);
  softmax(a, n, (n + 3) & ~3);
  multiply(a, 1, n, h, 0, d, pooled);
  multiply(pooled, 1, d, out, ob, D, e);
  float length = 1 / __builtin_sqrtf(dot(e, e, D));
  for (int i = 0; i < D; i++) e[i] *= length;
  return dot(pooled, none, d) + nb[0];
}

// Vectors for n letter trigrams.
void EXPORT(trigrams)(const uint16_t *spelled, int n, int c, int hidden, int D, const float *letters, const float *w, float *out) {
  const float *up = take(&w, 3 * c * hidden), *ub = take(&w, hidden), *down = take(&w, hidden * D), *db = take(&w, D);
  float *x = scratch, *h = scratch + 3 * c + 4;
  for (int t = 0; t < n; t++) {
    for (int k = 0; k < 3; k++)
      for (int i = 0; i < c; i++) x[k * c + i] = letters[spelled[3 * t + k] * c + i];
    multiply(x, 1, 3 * c, up, ub, hidden, h);
    relu(h, hidden);
    multiply(h, 1, hidden, down, db, D, out + t * D);
  }
}

// One int8 vector per place, from its trigram ids.
void EXPORT(places)(const uint16_t *ids, const uint32_t *starts, const uint16_t *country, int count, int D, const float *trigram, const float *gate, const float *countries, float scale, int8_t *out) {
  float *s = scratch;
  for (int p = 0; p < count; p++, out += D) {
    int from = starts[p], n = starts[p + 1] - from;
    for (int i = 0; i < D; i += 4) STORE(s + i, LOAD(countries + country[p] * D + i));
    for (int j = 0; j < n; j++) {
      int left = j < 7 ? j : 7, right = n - 1 - j < 7 ? n - 1 - j : 7;
      v g = SPLAT(gate[left * 8 + right]);
      const float *t = trigram + ids[from + j] * D;
      for (int i = 0; i < D; i += 4) STORE(s + i, ADD(LOAD(s + i), MUL(g, LOAD(t + i))));
    }
    v g = SPLAT(scale / __builtin_sqrtf(dot(s, s, D)));
    for (int i = 0; i < D; i += 16) {
      v q[4];
      for (int k = 0; k < 4; k++) q[k] = wasm_i32x4_trunc_sat_f32x4(wasm_f32x4_nearest(MUL(LOAD(s + i + 4 * k), g)));
      STORE(out + i, wasm_i8x16_narrow_i16x8(wasm_i16x8_narrow_i32x4(q[0], q[1]), wasm_i16x8_narrow_i32x4(q[2], q[3])));
    }
  }
}

// The k best places by e·vector·scale + prior[bucket], best first. `unit` is the int8 value of 1.0 in both vectors.
//
// Sums stay in 16 bits: a lane only overflows if it holds a third of both vectors' energy, and then it saturates.
void EXPORT(search)(const float *e, const int8_t *vectors, const uint8_t *bucket, int count, int D, const float *prior, float scale, float unit, int k, uint32_t *best, float *scores) {
  int8_t *q = (int8_t *)scratch;
  for (int i = 0; i < D; i++) q[i] = wasm_i8x16_extract_lane(wasm_i8x16_narrow_i16x8(wasm_i16x8_splat(__builtin_nearbyintf(e[i] * unit)), wasm_i16x8_splat(0)), 0);
  scale /= unit * unit;
  int held = 0;
  for (int p = 0; p < count; p++, vectors += D) {
    v s = wasm_i16x8_splat(0), t = s;
#pragma clang loop unroll(full)
    for (int i = 0; i < 128; i += 16) {
      if (i >= D) break;
      v x = LOAD(vectors + i), y = LOAD(q + i);
      s = wasm_i16x8_add_sat(s, wasm_i16x8_extmul_low_i8x16(x, y));
      t = wasm_i16x8_add_sat(t, wasm_i16x8_extmul_high_i8x16(x, y));
    }
    s = wasm_i32x4_add(wasm_i32x4_extadd_pairwise_i16x8(s), wasm_i32x4_extadd_pairwise_i16x8(t));
    s = wasm_i32x4_add(s, wasm_i32x4_shuffle(s, s, 2, 3, 0, 1));
    float score = (wasm_i32x4_extract_lane(s, 0) + wasm_i32x4_extract_lane(s, 1)) * scale + prior[bucket[p]];
    if (held == k && score <= scores[k - 1]) continue;
    int j = held < k ? held++ : k - 1;
    for (; j > 0 && scores[j - 1] < score; j--) scores[j] = scores[j - 1], best[j] = best[j - 1];
    scores[j] = score, best[j] = p;
  }
}

// Projects the query and every trigram into the reranker's space, once each.
void EXPORT(project)(const float *x, int n, int a, int b, const float *w, const float *bias, float *y) { multiply(x, n, a, w, bias, b, y); }

// Rescores candidates in place. query[n×d] is projected already, and so is the trigram table.
void EXPORT(rerank)(const float *query, int n, int d, int heads, int blocks, const uint32_t *best, float *scores, int k, const uint16_t *ids, const uint32_t *starts, const uint16_t *country, const uint8_t *bucket, const float *trigram, const float *countries, const float *w) {
  const float *population = take(&w, 26 * d), *query_position = take(&w, 40 * d), *name_position = take(&w, 24 * d), *trust = take(&w, 1);
  for (int c = 0; c < k; c++) {
    const float *at = w;
    int p = best[c], from = starts[p], m = starts[p + 1] - from;
    if (m > 24) m = 24;
    int t = 1 + n + m;
    float *x = scratch, *room = scratch + t * d;
    for (int i = 0; i < d; i += 4) STORE(x + i, ADD(LOAD(countries + country[p] * d + i), LOAD(population + bucket[p] * d + i)));
    for (int r = 0; r < n * d; r += 4) STORE(x + d + r, ADD(LOAD(query + r), LOAD(query_position + r)));
    for (int r = 0; r < m; r++)
      for (int i = 0; i < d; i += 4) STORE(x + (1 + n + r) * d + i, ADD(LOAD(trigram + ids[from + r] * d + i), LOAD(name_position + r * d + i)));
    for (int b = 0; b < blocks; b++) attention(x, t, b == blocks - 1 ? 1 : t, d, 2 * d, heads, &at, room);
    const float *g = take(&at, 2 * d), *out = take(&at, d), *ob = take(&at, 1);
    normalise(x, 1, d, g, room);
    scores[c] = dot(room, out, d) + ob[0] + trust[0] * scores[c];
  }
}
