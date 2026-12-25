// Packs lists of names about a tenth smaller than brotli: a context-mixing coder that learns the letters as it goes, so no model ships.
// The build packs and the package unpacks with this same code. WebAssembly arithmetic is exact, so both sides agree everywhere.
#include <wasm_simd128.h>

typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;
typedef unsigned long long u64;
#define EXPORT(name) __attribute__((export_name(name)))

#define ORDERS 8
#define CELLS 8     // one cell per node of a three-level piece of the code tree; the first is unused
#define STEPS 4096  // resolution of the stretch table
#define SETS 256
#define NEWLINE 10

static float stretched[STEPS], rates[256], squashed[STEPS];
static u16 child[512][2]; // below 256 is a finished letter, the rest are nodes
static u32 codes[256];
static u8 lengths[256];
static float weights[ORDERS + 1][SETS][ORDERS] __attribute__((aligned(16)));

static u32 *table, mask;
static const u16 *groups;
static u32 line, low, high, code, history, older, word;
static u8 *stream;

static float logarithm(float x) {
  float shift = 0;
  for (; x > 1.4f; x *= 0.5f) shift += 0.69314718f;
  for (; x < 0.7f; x *= 2.0f) shift -= 0.69314718f;
  float y = (x - 1) / (x + 1), square = y * y, term = y, sum = 0;
  for (int k = 1; k < 20; k += 2, term *= square) sum += term / k;
  return shift + 2 * sum;
}
static float exponential(float x) {
  int halvings = 0;
  for (; x > 0.5f || x < -0.5f; x *= 0.5f) halvings++;
  float term = 1, sum = 1;
  for (int k = 1; k < 10; k++) term *= x / k, sum += term;
  while (halvings--) sum *= sum;
  return sum;
}

/** `sizes` has the code length of each byte. `memory` must hold 2^bits * 32 bytes of zeros. `lineGroups` says which lines are alike. */
EXPORT("codecStart") void codecStart(const u8 *sizes, u32 *memory, u32 bits, const u16 *lineGroups, u8 *bytes, u32 decoding) {
  for (u32 i = 0; i < STEPS; i++) {
    float p = (i + 0.5f) / STEPS;
    stretched[i] = logarithm(p / (1 - p));
    squashed[i] = 1 / (1 + exponential(-((float)i - STEPS / 2) / (STEPS / 24.0f)));
  }
  for (u32 i = 0; i < 256; i++) rates[i] = 1 / (i + 1.6f);
  for (u32 i = 0; i <= ORDERS; i++) for (u32 s = 0; s < SETS; s++) for (u32 o = 0; o < ORDERS; o++) weights[i][s][o] = 0.25f;
  u32 nodes = 257, next = 0;
  for (u32 i = 0; i < 512; i++) child[i][0] = child[i][1] = 0;
  for (u32 length = 1; length <= 24; length++, next <<= 1)
    for (u32 c = 0; c < 256; c++) {
      if (sizes[c] != length) continue;
      codes[c] = next, lengths[c] = length;
      u32 node = 256;
      for (int b = length - 1; b > 0; b--) {
        u16 *to = &child[node][next >> b & 1];
        if (!*to) *to = nodes++;
        node = *to;
      }
      child[node][next & 1] = c;
      next++;
    }
  table = memory, mask = (1u << bits) - 1, groups = lineGroups, stream = bytes;
  line = low = history = older = word = 0, high = ~0u, code = 0;
  if (decoding) for (int i = 0; i < 4; i++) code = code << 8 | *stream++;
}

static inline u32 mix(u32 h) {
  h = (h ^ h >> 15) * 0x2c1b3c6d;
  h = (h ^ h >> 12) * 0x297a2d39;
  return h ^ h >> 15;
}

/** Codes one letter. When decoding, `letter` is ignored and the one read is returned. */
static inline __attribute__((always_inline)) u32 step(u32 letter, int decoding) {
  const u32 group = groups[line], last = history & 255;
  const u32 contexts[ORDERS] = {
    group * 0x10001 + 1, mix(group << 8 | last) + 2, mix(history & 0xffff) + 3, mix(mix(history & 0xffff) + group) + 4,
    mix(history & 0xffffff) + 5, mix(history) + 6, mix(mix(history) + (older & 0xffff)) + 7, mix(word + 77) + 8,
  };
  u32 node = 256, at = 1, *cells[ORDERS];
  for (u32 depth = 0;; depth++) {
    if (depth % 3 == 0) {
      for (u32 o = 0; o < ORDERS; o++) cells[o] = table + (mix(contexts[o] + node * 0x9e3779b1) & mask) * CELLS;
      at = 1;
    }
    float inputs[ORDERS] __attribute__((aligned(16)));
    u32 seen = 0;
    for (u32 o = 0; o < ORDERS; o++) {
      const u32 cell = cells[o][at], count = cell & 255;
      // Sure contexts speak louder. An unseen one says nothing.
      inputs[o] = count ? stretched[cell >> 20] * (count > 2 ? 1.0f : 0.7f) : 0;
      seen += count > 0;
    }
    float *w = weights[seen][depth < 3 ? (node - 256) & 63 : 64 + last % 64 + (depth < 6 ? 64 : 0)];
    v128_t a = wasm_f32x4_mul(wasm_v128_load(inputs), wasm_v128_load(w)), b = wasm_f32x4_mul(wasm_v128_load(inputs + 4), wasm_v128_load(w + 4));
    a = wasm_f32x4_add(a, b);
    a = wasm_f32x4_add(a, wasm_i32x4_shuffle(a, a, 2, 3, 0, 1));
    float dot = wasm_f32x4_extract_lane(a, 0) + wasm_f32x4_extract_lane(a, 1);
    float place = dot * (STEPS / 24.0f) + STEPS / 2;
    u32 slot = place < 0 ? 0 : place > STEPS - 1 ? STEPS - 1 : (u32)place;
    float p = squashed[slot];
    u32 chance = p * 65536.0f;
    chance = chance < 24 ? 24 : chance > 65512 ? 65512 : chance;
    u32 middle = low + (u32)((u64)(high - low) * chance >> 16), bit;
    if (decoding) bit = code <= middle;
    else bit = codes[letter] >> (lengths[letter] - 1 - depth) & 1;
    if (bit) high = middle;
    else low = middle + 1;
    while (!((low ^ high) >> 24)) {
      if (decoding) code = code << 8 | *stream++;
      else *stream++ = high >> 24;
      low <<= 8, high = high << 8 | 255;
    }
    const v128_t error = wasm_f32x4_splat(((float)bit - p) * 0.02f);
    wasm_v128_store(w, wasm_f32x4_add(wasm_v128_load(w), wasm_f32x4_mul(error, wasm_v128_load(inputs))));
    wasm_v128_store(w + 4, wasm_f32x4_add(wasm_v128_load(w + 4), wasm_f32x4_mul(error, wasm_v128_load(inputs + 4))));
    for (u32 o = 0; o < ORDERS; o++) {
      const u32 cell = cells[o][at], count = cell & 255;
      const float chance = count ? (cell >> 8) * (1.0f / 16777216) : 0.5f;
      float moved = chance + ((float)bit - chance) * rates[count];
      moved = moved < 0.001f ? 0.001f : moved > 0.999f ? 0.999f : moved;
      cells[o][at] = (u32)(moved * 16777216) << 8 | (count < 30 ? count + 1 : count);
    }
    node = child[node][bit];
    at = at * 2 + bit;
    if (node < 256) break;
  }
  older = older << 8 | history >> 24;
  history = history << 8 | node;
  word = node == NEWLINE || node == ' ' || node == '-' || node == '\t' ? 0 : mix(word + node + 1);
  if (node == NEWLINE) line++;
  return node;
}

EXPORT("pack") void pack(const u8 *text, u32 from, u32 to) {
  for (u32 i = from; i < to; i++) step(text[i], 0);
}
/** Writes the last bytes and returns where the stream ends. */
EXPORT("packEnd") u8 *packEnd(void) {
  for (int i = 0; i < 4; i++) *stream++ = high >> 24, high <<= 8;
  return stream;
}
EXPORT("unpack") void unpack(u8 *text, u32 from, u32 to) {
  for (u32 i = from; i < to; i++) text[i] = step(0, 1);
}
