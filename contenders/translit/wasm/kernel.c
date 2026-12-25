// The network's inner loops. Built by wasm/build.sh, which writes the bytes into src/kernel.ts.
#include <wasm_simd128.h>
#define V v128_t
#define LOAD wasm_v128_load
#define ADD wasm_f32x4_add
#define SUB wasm_f32x4_sub
#define MUL wasm_f32x4_mul
#define ALL wasm_f32x4_splat
#define EXPORT(name) __attribute__((export_name(#name))) void name

// y = W x, with W stored row by row and cols a multiple of 4.
EXPORT(multiply)(const float *w, const float *x, float *y, int rows, int cols) {
  for (int r = 0; r < rows; r++, w += cols) {
    V a = ALL(0), b = a, c = a, d = a;
    int k = 0;
    for (; k + 16 <= cols; k += 16) {
      a = ADD(a, MUL(LOAD(w + k), LOAD(x + k)));
      b = ADD(b, MUL(LOAD(w + k + 4), LOAD(x + k + 4)));
      c = ADD(c, MUL(LOAD(w + k + 8), LOAD(x + k + 8)));
      d = ADD(d, MUL(LOAD(w + k + 12), LOAD(x + k + 12)));
    }
    for (; k < cols; k += 4) a = ADD(a, MUL(LOAD(w + k), LOAD(x + k)));
    a = ADD(ADD(a, b), ADD(c, d));
    y[r] = wasm_f32x4_extract_lane(a, 0) + wasm_f32x4_extract_lane(a, 1) + wasm_f32x4_extract_lane(a, 2) + wasm_f32x4_extract_lane(a, 3);
  }
}

// 1 / (1 + exp(-x)): exp by splitting off the power of two and a fifth-order polynomial for the rest.
static inline V sigmoid(V x) {
  x = wasm_f32x4_max(wasm_f32x4_min(wasm_f32x4_neg(x), ALL(80)), ALL(-80));
  V n = wasm_f32x4_nearest(MUL(x, ALL(1.44269504f)));
  V r = SUB(x, MUL(n, ALL(0.69314718f)));
  V p = ADD(MUL(r, ALL(0.0083333f)), ALL(0.0416667f));
  p = ADD(MUL(p, r), ALL(0.1666667f));
  p = ADD(MUL(p, r), ALL(0.5f));
  p = ADD(MUL(p, r), ALL(1));
  p = ADD(MUL(p, r), ALL(1));
  V e = wasm_i32x4_add(p, wasm_i32x4_shl(wasm_i32x4_trunc_sat_f32x4(n), 23));
  return wasm_f32x4_div(ALL(1), ADD(ALL(1), e));
}

// One GRU step from the gates' input and state halves (3 x n each: reset, keep, fresh). Updates h in place and copies it to out.
EXPORT(step)(const float *i, const float *s, const float *bi, const float *bs, float *h, float *out, int n) {
  for (int k = 0; k < n; k += 4) {
    int z = n + k, f = 2 * n + k;
    V reset = sigmoid(ADD(ADD(LOAD(i + k), LOAD(bi + k)), ADD(LOAD(s + k), LOAD(bs + k))));
    V keep = sigmoid(ADD(ADD(LOAD(i + z), LOAD(bi + z)), ADD(LOAD(s + z), LOAD(bs + z))));
    V x = ADD(ADD(LOAD(i + f), LOAD(bi + f)), MUL(reset, ADD(LOAD(s + f), LOAD(bs + f))));
    V fresh = SUB(MUL(ALL(2), sigmoid(ADD(x, x))), ALL(1));
    V next = ADD(fresh, MUL(keep, SUB(LOAD(h + k), fresh)));
    wasm_v128_store(h + k, next);
    wasm_v128_store(out + k, next);
  }
}
