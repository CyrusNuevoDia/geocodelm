// Place vectors at four bits a number, which halves the memory they take. Nearly all of a vector is the same for every place, so
// what gets stored is its difference from the average place. Search only draws up a shortlist from these, and the encoder's engine
// scores that at full precision. Compiled by compile.sh, and run in the engine's memory: it has no data of its own.
#include <stdint.h>
#include <wasm_simd128.h>

#define EXPORT(name) __attribute__((export_name(#name))) name
typedef v128_t v;
#define LOAD(p) wasm_v128_load(p)

// Levels are 1.25 apart, in units of the engine's one-byte vectors, where differences have a spread of 3 to 4.
#define STEP 1.25f

// Sixteen levels, 0 to 15, of eight numbers less the average, which is in sixty-fourths.
static inline v levels(v x, const int16_t *average) {
  v off = wasm_i16x8_sub(wasm_i16x8_shl(x, 6), LOAD(average));
  return wasm_i16x8_shr(wasm_i16x8_add(wasm_i16x8_q15mulr_sat(off, wasm_i16x8_splat(32768 / STEP)), wasm_i16x8_splat(8 * 64)), 6);
}
static inline v sixteen(const int8_t *from, const int16_t *average) {
  v x = LOAD(from), both = wasm_u8x16_narrow_i16x8(levels(wasm_i16x8_extend_low_i8x16(x), average), levels(wasm_i16x8_extend_high_i8x16(x), average + 8));
  return wasm_u8x16_min(both, wasm_i8x16_splat(15));
}

// Packs count vectors of D numbers, a multiple of 32: each byte holds a number and the one 16 after it.
void EXPORT(pack)(const int8_t *from, int count, int D, const int16_t *average, uint8_t *to) {
  for (; count--; from += D)
    for (int i = 0; i < D; i += 32, to += 16) wasm_v128_store(to, wasm_v128_or(sixteen(from + i, average + i), wasm_i8x16_shl(sixteen(from + i + 16, average + i + 16), 4)));
}

// As search() in engine.c, but scores are all off by the same amount. `world` is its World: the fifth field points to population buckets and the tenth to what each adds.
void EXPORT(search)(const float *e, const uint32_t *world, const uint8_t *vectors, int count, int D, float scale, float unit, int k, uint32_t *best, float *scores) {
  const uint8_t *bucket = (const uint8_t *)world[4];
  const float *prior = (const float *)world[9];
  int8_t q[256] __attribute__((aligned(16)));
  for (int i = 0; i < D; i++) {
    float x = __builtin_nearbyintf(e[i] * unit);
    q[i] = x > 127 ? 127 : x < -127 ? -127 : x;
  }
  scale *= STEP / (unit * unit);
  const v mask = wasm_i8x16_splat(15);
  int held = 0;
  for (int p = 0; p < count; p++, vectors += D / 2) {
    // A lane adds up 24 products, which can't pass 15 · √24 · unit = 29,394, so 16 bits are enough.
    v s = wasm_i16x8_splat(0);
    for (int i = 0; i < D; i += 32) {
      v x = LOAD(vectors + i / 2), y = LOAD(q + i), z = LOAD(q + i + 16);
      v low = wasm_v128_and(x, mask), high = wasm_u8x16_shr(x, 4);
      s = wasm_i16x8_add(s, wasm_i16x8_add(wasm_i16x8_extmul_low_i8x16(low, y), wasm_i16x8_extmul_high_i8x16(low, y)));
      s = wasm_i16x8_add(s, wasm_i16x8_add(wasm_i16x8_extmul_low_i8x16(high, z), wasm_i16x8_extmul_high_i8x16(high, z)));
    }
    s = wasm_i32x4_extadd_pairwise_i16x8(s);
    s = wasm_i32x4_add(s, wasm_i32x4_shuffle(s, s, 2, 3, 0, 1));
    float score = (wasm_i32x4_extract_lane(s, 0) + wasm_i32x4_extract_lane(s, 1)) * scale + prior[bucket[p]];
    if (held == k && score <= scores[k - 1]) continue;
    int j = held < k ? held++ : k - 1;
    for (; j > 0 && scores[j - 1] < score; j--) scores[j] = scores[j - 1], best[j] = best[j - 1];
    scores[j] = score, best[j] = p;
  }
}
