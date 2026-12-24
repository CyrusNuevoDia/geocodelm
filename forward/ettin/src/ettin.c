// Ettin's forward pass for one search, compiled to WASM SIMD by compile.sh. JS owns the memory and passes pointers.
// The kernels are forward/encoder's. Weights are floats, in the order export.py writes them.
#include <stdint.h>
#include <wasm_simd128.h>

#define EXPORT(name) __attribute__((export_name(#name))) name
typedef v128_t v;
#define LOAD wasm_v128_load
#define STORE wasm_v128_store
#define SPLAT wasm_f32x4_splat
#define ADD wasm_f32x4_add
#define MUL wasm_f32x4_mul

enum { D = 256, WIDE = 384, HEADS = 4, E = D / HEADS, LAYERS = 7, LONGEST = 40 };
static float room[LONGEST * D * 8] __attribute__((aligned(16)));
static float turn[2][LONGEST][E / 2] __attribute__((aligned(16)));

// y[n×b] = x[n×a] · w[a×b]
static void multiply(const float *x, int n, int a, const float *w, int b, float *y) {
  for (int r = 0; r < n; r++, x += a, y += b) {
    int c = 0;
    for (; c + 32 <= b; c += 32) {
      v s[8];
      for (int k = 0; k < 8; k++) s[k] = SPLAT(0);
      for (int j = 0; j < a; j++) {
        v xj = wasm_v128_load32_splat(x + j);
#pragma clang loop unroll(full)
        for (int k = 0; k < 8; k++) s[k] = ADD(s[k], MUL(xj, LOAD(w + j * b + c + 4 * k)));
      }
      for (int k = 0; k < 8; k++) STORE(y + c + 4 * k, s[k]);
    }
    for (; c < b; c += 4) {
      v s = SPLAT(0);
      for (int j = 0; j < a; j++) s = ADD(s, MUL(wasm_v128_load32_splat(x + j), LOAD(w + j * b + c)));
      STORE(y + c, s);
    }
  }
}

static float sum(v x) {
  return wasm_f32x4_extract_lane(x, 0) + wasm_f32x4_extract_lane(x, 1) + wasm_f32x4_extract_lane(x, 2) + wasm_f32x4_extract_lane(x, 3);
}

static void normalise(const float *x, int n, const float *gain, float *y) {
  for (int r = 0; r < n; r++, x += D, y += D) {
    v s = SPLAT(0), q = SPLAT(0);
    for (int i = 0; i < D; i += 4) s = ADD(s, LOAD(x + i));
    v mean = SPLAT(sum(s) / D);
    for (int i = 0; i < D; i += 4) {
      v e = wasm_f32x4_sub(LOAD(x + i), mean);
      q = ADD(q, MUL(e, e));
    }
    v scale = SPLAT(1 / __builtin_sqrtf(sum(q) / D + 1e-5f));
    for (int i = 0; i < D; i += 4) STORE(y + i, MUL(MUL(wasm_f32x4_sub(LOAD(x + i), mean), scale), LOAD(gain + i)));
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

// Softmax over the first n of n4 values; the rest become 0.
static void softmax(float *x, int n, int n4) {
  for (int i = n; i < n4; i++) x[i] = -1e4f;
  float top = x[0];
  for (int i = 1; i < n; i++) top = x[i] > top ? x[i] : top;
  v s = SPLAT(0);
  for (int i = 0; i < n4; i += 4) {
    v e = exponential(wasm_f32x4_sub(LOAD(x + i), SPLAT(top)));
    STORE(x + i, e);
    s = ADD(s, e);
  }
  v scale = SPLAT(1 / sum(s));
  for (int i = 0; i < n4; i += 4) STORE(x + i, MUL(LOAD(x + i), scale));
}

// x · Φ(x), with Φ from Abramowitz and Stegun 7.1.26, good to 1.5e-7.
static v gelu(v x) {
  v z = MUL(wasm_f32x4_abs(x), SPLAT(0.70710678f));
  v t = wasm_f32x4_div(SPLAT(1), ADD(SPLAT(1), MUL(SPLAT(0.3275911f), z)));
  v p = SPLAT(1.061405429f);
  p = ADD(MUL(p, t), SPLAT(-1.453152027f));
  p = ADD(MUL(p, t), SPLAT(1.421413741f));
  p = ADD(MUL(p, t), SPLAT(-0.284496736f));
  p = ADD(MUL(p, t), SPLAT(0.254829592f));
  v tail = MUL(MUL(MUL(p, t), exponential(wasm_f32x4_neg(MUL(z, z)))), SPLAT(0.5f));
  v below = wasm_f32x4_lt(x, SPLAT(0));
  return MUL(x, wasm_v128_bitselect(tail, wasm_f32x4_sub(SPLAT(1), tail), below));
}

static void rotate(float *x, int at) {
  for (int i = 0; i < E / 2; i += 4) {
    v a = LOAD(x + i), b = LOAD(x + E / 2 + i), cos = LOAD(turn[0][at] + i), sin = LOAD(turn[1][at] + i);
    STORE(x + i, wasm_f32x4_sub(MUL(a, cos), MUL(b, sin)));
    STORE(x + E / 2 + i, ADD(MUL(b, cos), MUL(a, sin)));
  }
}

float *EXPORT(turns)(void) { return turn[0][0]; }

// Encodes a search into x[n×D].
void EXPORT(encode)(const uint16_t *tokens, int n, const float *pieces, const float *w, float *x) {
  int n4 = (n + 3) & ~3;
  float *h = room, *p = h + n * D, *mixed = p + n * 3 * D, *k = mixed + n * D, *val = k + E * n4, *a = val + n4 * E;
  for (int r = 0; r < n; r++) normalise(pieces + tokens[r] * D, 1, w, x + r * D);
  w += D;
  for (int l = 0; l < LAYERS; l++) {
    const float *in = x;
    if (l) normalise(x, n, w, h), w += D, in = h;
    multiply(in, n, D, w, 3 * D, p), w += 3 * D * D;
    for (int j = 0; j < HEADS; j++) {
      for (int r = 0; r < n4; r++) {
        float *row = p + (r < n ? r : 0) * 3 * D + j * E;
        if (r < n) {
          rotate(row, r), rotate(row + D, r);
          for (int i = 0; i < E; i += 4) STORE(row + i, MUL(LOAD(row + i), SPLAT(0.125f)));
        }
        for (int i = 0; i < E; i++) k[i * n4 + r] = r < n ? row[D + i] : 0, val[r * E + i] = row[2 * D + i];
      }
      for (int r = 0; r < n; r++) {
        multiply(p + r * 3 * D + j * E, 1, E, k, n4, a);
        softmax(a, n, n4);
        multiply(a, 1, n4, val, E, mixed + r * D + j * E);
      }
    }
    multiply(mixed, n, D, w, D, h), w += D * D;
    for (int i = 0; i < n * D; i += 4) STORE(x + i, ADD(LOAD(x + i), LOAD(h + i)));
    normalise(x, n, w, h), w += D;
    multiply(h, n, D, w, 2 * WIDE, p), w += D * 2 * WIDE;
    for (int r = 0; r < n; r++)
      for (int i = 0; i < WIDE; i += 4) STORE(mixed + r * WIDE + i, MUL(gelu(LOAD(p + r * 2 * WIDE + i)), LOAD(p + r * 2 * WIDE + WIDE + i)));
    multiply(mixed, n, WIDE, w, D, h), w += WIDE * D;
    for (int i = 0; i < n * D; i += 4) STORE(x + i, ADD(LOAD(x + i), LOAD(h + i)));
  }
  normalise(x, n, w, x);
}
