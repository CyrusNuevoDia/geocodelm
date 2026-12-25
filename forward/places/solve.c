// solve <in> <out> <threads>
//
// Finds, for every block, the shortest string of bits x such that each key's equations hold: bit i of the key's value is
// the parity of (row i AND x), where the rows are the key's own random stream. See reader.ts, which computes the same.
#include <pthread.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct { uint32_t a, b, length, spare; uint64_t bits; } Key;
typedef struct { uint32_t words; uint32_t *x; } Solved;

static uint32_t blocks, *starts;
static Key *keys;
static Solved *solved;
static atomic_uint next;

static int solve(const Key *key, uint32_t n, uint32_t equations, uint32_t words, uint32_t *x) {
  // Column `words` holds the right-hand side. Rounded up to whole vectors.
  uint32_t wide = (words + 1 + 7) & ~7u, columns = words * 32, row = 0;
  uint32_t *m = aligned_alloc(32, (size_t)equations * wide * 4), **rows = malloc(equations * sizeof *rows);
  memset(m, 0, (size_t)equations * wide * 4);
  for (uint32_t k = 0; k < n; k++) {
    uint32_t a = key[k].a, b = key[k].b, c = 0x9e3779b9, d = 1;
    for (uint32_t i = 0; i < 8 + key[k].length * words; i++) {
      uint32_t t = a + b + d++;
      a = b ^ (b >> 9);
      b = c + (c << 3);
      c = (c << 21) | (c >> 11);
      c += t;
      if (i >= 8) m[(size_t)(row + (i - 8) / words) * wide + (i - 8) % words] = t;
    }
    for (uint32_t i = 0; i < key[k].length; i++) m[(size_t)(row + i) * wide + words] = (key[k].bits >> i) & 1;
    row += key[k].length;
  }
  for (uint32_t i = 0; i < equations; i++) rows[i] = m + (size_t)i * wide;
  uint32_t *pivot = malloc(equations * 4), found = 0;
  for (uint32_t column = 0; column < columns && found < equations; column++) {
    uint32_t w = column >> 5, bit = column & 31, r = found;
    while (r < equations && !(rows[r][w] >> bit & 1)) r++;
    if (r == equations) continue;
    uint32_t *p = rows[r];
    rows[r] = rows[found];
    rows[found] = p;
    for (r = r + 1; r < equations; r++)
      if (rows[r][w] >> bit & 1) {
        uint32_t *q = rows[r];
        for (uint32_t j = w & ~7u; j < wide; j++) q[j] ^= p[j];
      }
    pivot[found++] = column;
  }
  if (found == equations) {
    memset(x, 0, words * 4);
    for (uint32_t i = equations; i-- > 0;) {
      uint32_t sum = 0;
      for (uint32_t j = pivot[i] >> 5; j < words; j++) sum ^= rows[i][j] & x[j];
      if ((__builtin_popcount(sum) ^ rows[i][words]) & 1) x[pivot[i] >> 5] |= 1u << (pivot[i] & 31);
    }
  }
  free(m), free(rows), free(pivot);
  return found == equations;
}

static void *work(void *_) {
  for (uint32_t b; (b = atomic_fetch_add(&next, 1)) < blocks;) {
    uint32_t n = starts[b + 1] - starts[b], equations = 0;
    for (uint32_t k = starts[b]; k < starts[b + 1]; k++) equations += keys[k].length;
    uint32_t words = (equations + 1 + 31) / 32;
    uint32_t *x = malloc((words + 8) * 4);
    while (!solve(keys + starts[b], n, equations, words, x)) x = realloc(x, (++words + 8) * 4);
    solved[b] = (Solved){words, x};
  }
  return _;
}

int main(int argc, char **argv) {
  FILE *f = fopen(argv[1], "rb");
  if (fread(&blocks, 4, 1, f) != 1) return 1;
  starts = malloc((blocks + 1) * 4);
  if (fread(starts, 4, blocks + 1, f) != blocks + 1) return 1;
  keys = malloc((size_t)starts[blocks] * sizeof *keys);
  if (fread(keys, sizeof *keys, starts[blocks], f) != starts[blocks]) return 1;
  fclose(f);
  solved = calloc(blocks, sizeof *solved);
  int threads = atoi(argv[3]);
  pthread_t t[256];
  for (int i = 0; i < threads; i++) pthread_create(t + i, 0, work, 0);
  for (int i = 0; i < threads; i++) pthread_join(t[i], 0);
  f = fopen(argv[2], "wb");
  for (uint32_t b = 0; b < blocks; b++) fwrite(&solved[b].words, 4, 1, f);
  for (uint32_t b = 0; b < blocks; b++) fwrite(solved[b].x, 4, solved[b].words, f);
  return fclose(f);
}
