// Weighted edit distance from one query to every name, 16 names at a time. Costs are bytes, in eighths of a nat.
// Built into kernel.wasm by build.ts.
#include <wasm_simd128.h>

typedef unsigned char u8;
typedef unsigned int u32;

#define MAX_QUERY 48

static inline v128_t lookup(v128_t low, v128_t high, v128_t code) {
  // swizzle gives 0 for indexes above 15, so the two halves of a 32-entry table can be OR-ed together.
  return wasm_v128_or(wasm_i8x16_swizzle(low, code), wasm_i8x16_swizzle(high, wasm_i8x16_sub(code, wasm_i8x16_splat(16))));
}

// names: blocks of `length` rows of 16 interleaved codes. subs: 32 costs per query position. swap = 0 turns transpositions off.
// Names that cost more than `most`, prior included, may score 255.
__attribute__((export_name("scan"))) void scan(const u8 *names, u32 length, u32 blocks, const u8 *query, const u8 *subs, const u8 *ins,
                                               u32 m, const u8 *dels, u32 swap, const u8 *priors, u8 *out, u32 most) {
  v128_t low[MAX_QUERY], high[MAX_QUERY], insert[MAX_QUERY], letter[MAX_QUERY], start[MAX_QUERY + 1];
  start[0] = wasm_i8x16_splat(0);
  for (u32 i = 0; i < m; i++) {
    low[i] = wasm_v128_load(subs + 32 * i);
    high[i] = wasm_v128_load(subs + 32 * i + 16);
    insert[i] = wasm_i8x16_splat(ins[i]);
    letter[i] = wasm_i8x16_splat(query[i]);
    start[i + 1] = wasm_u8x16_add_sat(start[i], insert[i]);
  }
  const v128_t delLow = wasm_v128_load(dels), delHigh = wasm_v128_load(dels + 16), swapCost = wasm_i8x16_splat(swap), limit = wasm_i8x16_splat(most);
  for (u32 b = 0; b < blocks; b++, priors += 16, out += 16) {
    v128_t cost[MAX_QUERY + 1], older[MAX_QUERY + 1], before = wasm_i8x16_splat(0), lowBefore = before;
    const v128_t prior = wasm_v128_load(priors);
    for (u32 i = 0; i <= m; i++) cost[i] = start[i], older[i] = wasm_i8x16_splat(-1);
    for (u32 j = 0; j < length; j++, names += 16) {
      const v128_t code = wasm_v128_load(names), del = lookup(delLow, delHigh, code);
      v128_t diagonal = cost[0], left = wasm_u8x16_add_sat(cost[0], del);
      v128_t twoBack = older[0], oneBack = older[0];
      older[0] = cost[0];
      cost[0] = left;
      v128_t least = left;
      for (u32 i = 0; i < m; i++) {
        const v128_t up = cost[i + 1];
        v128_t best = wasm_u8x16_add_sat(diagonal, lookup(low[i], high[i], code));
        best = wasm_u8x16_min(best, wasm_u8x16_add_sat(up, del));
        best = wasm_u8x16_min(best, wasm_u8x16_add_sat(left, insert[i]));
        if (swap) {
          if (i) {
            const v128_t crossed = wasm_v128_and(wasm_i8x16_eq(code, letter[i - 1]), wasm_i8x16_eq(before, letter[i]));
            best = wasm_u8x16_min(best, wasm_u8x16_add_sat(wasm_v128_or(twoBack, wasm_v128_not(crossed)), swapCost));
          }
          twoBack = oneBack;
          oneBack = older[i + 1];
          older[i + 1] = up;
        }
        diagonal = up;
        cost[i + 1] = left = best;
        least = wasm_u8x16_min(least, best);
      }
      // A swap can step over one row, so give up once two in a row are hopeless.
      const v128_t low = wasm_u8x16_add_sat(wasm_u8x16_min(least, lowBefore), prior);
      if (!wasm_v128_any_true(wasm_u8x16_le(low, limit))) {
        names += 16 * (length - j);
        cost[m] = wasm_i8x16_splat(-1);
        break;
      }
      lowBefore = least;
      before = code;
    }
    wasm_v128_store(out, wasm_u8x16_add_sat(cost[m], prior));
  }
}

// Writes the positions of the `limit` lowest scores. Ties at the worst of them go to whoever comes first; 255 means no match.
__attribute__((export_name("lowest"))) u32 lowest(const u8 *scores, u32 count, u32 limit, u32 *found) {
  u32 histogram[256];
  for (u32 s = 0; s < 256; s++) histogram[s] = 0;
  for (u32 i = 0; i < count; i++) histogram[scores[i]]++;
  u32 worst = 0, room = limit;
  while (worst < 254 && histogram[worst] < room) room -= histogram[worst++];
  u32 n = 0;
  for (u32 i = 0; i < count && n < limit; i++) {
    if (scores[i] > worst) continue;
    if (scores[i] == worst) {
      if (!room) continue;
      room--;
    }
    found[n++] = i;
  }
  return n;
}
