// The inner loop of search.ts: scores every stored spelling against one query. Costs are quarter bits in bytes.
// Build: clang --target=wasm32 -msimd128 -O3 -nostdlib (see build/wasm.sh). Needs WASM SIMD.
#include <wasm_simd128.h>
typedef unsigned char u8;
typedef unsigned int u32;

#define LONG 32 // query positions, 0..n
#define KEEP 8
#define LONGEST 40 // name letters

// What a name chunk costs when it spells the 0, 1 or 2 query letters that end at each position.
u8 one[27][3][LONG];
u8 two[27 * 27][3][LONG];
u8 insert[3][LONG]; // query letters that no name letter explains
u8 rest[LONG];      // least cost of the query from each position on
u8 begin[LONG];     // costs before any name letter is read

u32 places[KEEP], totals[KEEP], found, keep, limit;
u8 *trace; // when set, takes the bare cost of every spelling instead

typedef struct { v128_t v[2]; } row;

#define EACH for (int s = 0; s < W; s++)
#define INLINE static inline __attribute__((always_inline))

INLINE row shift1(row r, int W) {
  row out;
  out.v[0] = wasm_i8x16_shuffle(wasm_i8x16_splat(-1), r.v[0], 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30);
  if (W > 1) out.v[1] = wasm_i8x16_shuffle(r.v[0], r.v[1], 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30);
  return out;
}
INLINE row shift2(row r, int W) {
  row out;
  out.v[0] = wasm_i8x16_shuffle(wasm_i8x16_splat(-1), r.v[0], 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29);
  if (W > 1) out.v[1] = wasm_i8x16_shuffle(r.v[0], r.v[1], 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29);
  return out;
}
#define ADD(a, p) wasm_u8x16_add_sat(a, wasm_v128_load((p) + 16 * s))
#define MIN wasm_u8x16_min

/** Spellings come in an order that shares prefixes: `shared[k]` letters of spelling k equal those of k - 1. */
INLINE void sweep(const u8 *letters, const u32 *starts, const u8 *shared, const u8 *costs, const u32 *owners, u32 count,
                  u32 n, u32 least, int W) {
  row r0[LONGEST + 1], r1[LONGEST + 1], r2[LONGEST + 1]; // each row as is, and moved one and two positions on
  EACH r0[0].v[s] = wasm_v128_load(begin + 16 * s);
  r1[0] = shift1(r0[0], W);
  r2[0] = shift2(r0[0], W);
  u32 dead = LONGEST + 1; // prefixes this long, or longer, cannot win
  for (u32 k = 0; k < count; k++) {
    if (trace) trace[k] = 255;
    if (shared[k] >= dead) continue;
    dead = LONGEST + 1;
    if (limit <= least) return;
    v128_t top = wasm_u8x16_splat(limit - least > 255 ? 255 : limit - least);
    const u8 *name = letters + starts[k];
    u32 length = starts[k + 1] - starts[k];
    for (u32 j = shared[k]; j < length; j++) {
      const u8(*c)[LONG] = one[name[j]];
      row r;
      EACH r.v[s] = MIN(MIN(ADD(r0[j].v[s], c[0]), ADD(r1[j].v[s], c[1])), ADD(r2[j].v[s], c[2]));
      if (j) {
        c = two[27 * name[j - 1] + name[j]];
        EACH r.v[s] = MIN(r.v[s], MIN(MIN(ADD(r0[j - 1].v[s], c[0]), ADD(r1[j - 1].v[s], c[1])), ADD(r2[j - 1].v[s], c[2])));
      }
      // Two passes allow up to four letters in a row that the name does not explain.
      for (int pass = 0; pass < 2; pass++) {
        row a = shift1(r, W), b = shift2(r, W);
        EACH r.v[s] = MIN(r.v[s], MIN(ADD(a.v[s], insert[1]), ADD(b.v[s], insert[2])));
      }
      r0[j + 1] = r;
      r1[j + 1] = shift1(r, W);
      r2[j + 1] = shift2(r, W);
      // A two-letter chunk can step over this row, so the one before it must be hopeless too.
      v128_t alive = wasm_i8x16_splat(0);
      EACH alive = wasm_v128_or(alive, wasm_u8x16_lt(ADD(MIN(r.v[s], r0[j].v[s]), rest), top));
      if (!wasm_v128_any_true(alive)) {
        dead = j + 1;
        break;
      }
    }
    if (dead <= LONGEST) continue;
    u32 total = ((u8 *)&r0[length])[n];
    if (trace) {
      trace[k] = total;
      continue;
    }
    if (total == 255 || (total += costs[k]) >= limit) continue;
    u32 at = 0;
    while (at < found && places[at] != owners[k]) at++;
    if (at < found && totals[at] <= total) continue;
    if (at == found && found < keep) found++;
    else if (at == found) at--;
    for (; at && totals[at - 1] > total; at--) places[at] = places[at - 1], totals[at] = totals[at - 1];
    places[at] = owners[k];
    totals[at] = total;
    if (found == keep) limit = totals[found - 1];
  }
}

/** Adds to `places` any of these spellings that beat `limit`. `least` is the smallest of `costs`. */
__attribute__((export_name("search"))) void search(const u8 *letters, const u32 *starts, const u8 *shared, const u8 *costs,
                                                   const u32 *owners, u32 count, u32 n, u32 least) {
  if (n < 16) sweep(letters, starts, shared, costs, owners, count, n, least, 1);
  else sweep(letters, starts, shared, costs, owners, count, n, least, 2);
}
