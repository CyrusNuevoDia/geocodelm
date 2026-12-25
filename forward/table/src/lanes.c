// Lays spellings out for scan.c and search.c, and finds exact ones. Built into kernel.wasm by build.ts.
#include <wasm_simd128.h>

typedef unsigned char u8;
typedef unsigned int u32;
typedef unsigned long long u64;

#define LONGEST 64
#define EXPORT(name) __attribute__((export_name(name)))

// By length: where its lanes start, its first position, and how many spellings it has so far.
u32 lanes[LONGEST + 1], firsts[LONGEST + 1], filled[LONGEST + 1];

/** Digits share four slots, because the tables of scan.c hold 32 entries. */
static inline u8 narrow(u32 code) { return code < 32 ? code : 28 + (code & 3); }
static inline u32 codeOf(u8 c) { return c == 32 ? 27 : c < 97 ? c - 20 : c - 96; }

static inline void put(const u8 *codes, u32 length, u32 place, u32 prior, u32 toll, u32 *owners, u8 *priors) {
  u32 i = filled[length]++;
  u8 *at = (u8 *)lanes[length] + (i >> 4) * 16 * length + (i & 15);
  for (u32 j = 0; j < length; j++, at += 16) *at = narrow(codes[j]);
  u32 position = firsts[length] + i;
  owners[position] = place;
  priors[position] = prior + toll > 254 ? 254 : prior + toll;
}

// Engines compile hot functions properly only after many calls, never in the middle of one, so the long loops here work in pieces.
static u8 codes[LONGEST];
static u32 length, place, foreign;
EXPORT("rewind") void rewind(void) { length = place = foreign = 0; }
/** Marks the owner of a spelling that was romanised from another script. */
#define FOREIGN 0x80000000u

/** Adds to `counts` how many spellings of each length a piece of a list has. The list must end in a newline. */
EXPORT("tally") void tally(const u8 *text, const u8 *end, u32 *counts) {
  u32 n = length;
  for (; text < end; text++) {
    if (*text >= 32) n++;
    else counts[n > LONGEST ? LONGEST : n]++, n = 0;
  }
  length = n;
}

/** Adds the aliases in a piece of the list: one line per place, with tabs between them. An empty one means the rest come from other scripts. */
EXPORT("fillText") void fillText(const u8 *text, const u8 *end, const u8 *placePriors, u32 toll, u32 *owners, u8 *priors) {
  u32 n = length, i = place, mark = foreign;
  for (; text < end; text++) {
    u8 c = *text;
    if (c >= 32) {
      if (n < LONGEST) codes[n++] = codeOf(c);
      continue;
    }
    if (n) put(codes, n, i | mark, placePriors[i], toll, owners, priors);
    else mark = FOREIGN;
    n = 0;
    if (c == 10) i++, mark = 0;
  }
  length = n, place = i, foreign = mark;
}

/** Adds spellings that are already in letter codes, one after another in `pool`. */
EXPORT("fillPool") void fillPool(const u8 *pool, const u32 *starts, const u32 *places, const u8 *tolls, u32 from, u32 to, const u8 *placePriors, u32 *owners, u8 *priors) {
  for (u32 k = from; k < to; k++) {
    u32 length = starts[k + 1] - starts[k];
    if (length) put(pool + starts[k], length > LONGEST ? LONGEST : length, places[k], placePriors[places[k]], tolls[k], owners, priors);
  }
}

/** Positions of the spellings equal to `query` among lanes that start at position `first`. */
EXPORT("exact") u32 exact(const u8 *query, u32 length, const u8 *names, u32 blocks, u32 first, u32 *found, u32 limit) {
  v128_t want[LONGEST];
  for (u32 j = 0; j < length; j++) want[j] = wasm_i8x16_splat(narrow(query[j]));
  u32 n = 0;
  for (u32 b = 0; b < blocks; b++, names += 16 * length) {
    v128_t same = wasm_i8x16_splat(-1);
    for (u32 j = 0; j < length && wasm_v128_any_true(same); j++) same = wasm_v128_and(same, wasm_i8x16_eq(wasm_v128_load(names + 16 * j), want[j]));
    for (u32 mask = wasm_i8x16_bitmask(same); mask && n < limit; mask &= mask - 1) found[n++] = first + 16 * b + __builtin_ctz(mask);
  }
  return n;
}

#define RADIX 2048
#define ID_BITS 29
static u32 buckets[RADIX];

/** Keys that sort `ids` by the first seven letters of the spellings they stand for, with the id in the low bits. */
EXPORT("keys") void makeKeys(const u8 *pool, const u32 *starts, const u32 *ids, u64 *keys, u32 from, u32 to) {
  for (u32 k = from; k < to; k++) {
    u32 at = starts[ids[k]], end = starts[ids[k] + 1];
    u64 key = 0;
    for (u32 j = 0; j < 7; j++, at++) key = key << 5 | (at < end ? (pool[at] == 27 ? 1 : pool[at] > 27 ? 0 : pool[at] + 1) : 0);
    keys[k] = key << ID_BITS | ids[k];
  }
}
/** One pass of a radix sort is `clear`, `count` over everything, then `scatter` over everything. Four passes cover seven letters. */
EXPORT("clear") void clear(void) { for (u32 b = 0; b < RADIX; b++) buckets[b] = 0; }
EXPORT("count") void count(const u64 *keys, u32 pass, u32 from, u32 to) {
  for (u32 k = from; k < to; k++) buckets[keys[k] >> (ID_BITS + 11 * pass) & (RADIX - 1)]++;
}
EXPORT("sum") void sum(void) {
  for (u32 b = 0, total = 0; b < RADIX; b++) total += buckets[b], buckets[b] = total - buckets[b];
}
EXPORT("scatter") void scatter(const u64 *keys, u64 *sorted, u32 pass, u32 from, u32 to) {
  for (u32 k = from; k < to; k++) sorted[buckets[keys[k] >> (ID_BITS + 11 * pass) & (RADIX - 1)]++] = keys[k];
}

/** Writes sorted spellings: letters (a-z as 1-26, space as 0, no digits), where each ends, how much it shares with the last, and its place. */
EXPORT("lay") void lay(const u8 *pool, const u32 *starts, const u32 *places, const u8 *placeCosts, const u64 *keys, u32 longest, u8 *letters, u32 *ends, u8 *shared, u8 *costs, u32 *owners, u32 from, u32 to) {
  if (!from) ends[0] = 0;
  for (u32 k = from; k < to; k++) {
    u32 id = keys[k] & ((1u << ID_BITS) - 1), start = ends[k], at = start;
    for (u32 j = starts[id]; j < starts[id + 1] && at - start < longest; j++)
      if (pool[j] <= 27) letters[at++] = pool[j] == 27 ? 0 : pool[j];
    u32 same = 0, before = k ? ends[k - 1] : 0;
    while (same < at - start && before + same < start && letters[start + same] == letters[before + same]) same++;
    shared[k] = same;
    ends[k + 1] = at;
    owners[k] = places[id];
    costs[k] = placeCosts[places[id]];
  }
}
