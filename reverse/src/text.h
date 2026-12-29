// Names, by mixing four guesses at the next letter: from the last letter or two in this country, from the last three
// anywhere, and from the word so far. Seven guesses saved 1% and took twice as long.
//
// Names arrive in lower case. A letter that starts a word is a capital unless a 1 comes before it, and any other letter
// is a capital only after a 1. index.ts undoes this, and build/spell.py does it.
#pragma once
#include "codec.h"

const int ORDERS = 4, TABLE = 1 << 20, COMMON = 31;  // the commonest letters take five steps, the others fifteen

template <bool WRITE> struct Text {
  Coder<WRITE> &coder;
  uint16_t *tables[ORDERS];  // 12 bits of probability, 4 bits of how often it was seen
  int *weights;              // by how many contexts were seen before, then by position in the letter
  int16_t *stretched;
  uint16_t letters[1024];
  int letter_count = 0;
  int squashed[34] = {1, 2, 3, 6, 10, 16, 27, 45, 73, 120, 194, 310, 488, 747, 1101, 1546, 2047, 2549, 2994, 3348, 3607, 3785, 3901, 3975, 4024, 4050, 4068, 4079, 4085, 4089, 4092, 4093, 4094, 4094};

  typedef __SIZE_TYPE__ Address;
  Text(Coder<WRITE> &c) : coder(c) {
    for (auto &t : tables) {
      t = (uint16_t *)(((Address)grab(TABLE * 2 + 64) + 63) & ~(Address)63);
      for (int i = 0; i < TABLE; i++) t[i] = 2048 << 4;
    }
    weights = (int *)grab(8 * 16 * ORDERS * 4);
    for (int i = 0; i < 8 * 16 * ORDERS; i++) weights[i] = 65536 * 4 / 10;
    stretched = (int16_t *)grab(4096 * 2);
    int p = 0;
    for (int x = -2047; x <= 2047; x++) for (int v = squash(x); p <= v; p++) stretched[p] = x;
    for (; p < 4096; p++) stretched[p] = 2047;
  }
  int squash(int x) {
    if (x > 2047) return 4095;
    if (x < -2047) return 0;
    int w = x & 127, i = (x >> 7) + 16;
    return (squashed[i] * (128 - w) + squashed[i + 1] * w + 64) >> 7;
  }

  // `line` holds where each order's 32 counters for this letter start, on one cache line.
  __attribute__((always_inline)) int bit(const u32 *line, int node, int place, int bit) {
    static const int rate[16] = {110, 85, 64, 51, 43, 37, 32, 28, 26, 23, 21, 20, 18, 17, 16, 15};
    int x[ORDERS], seen = 0, sum = 0;
    uint16_t *cell[ORDERS];
    for (int i = 0; i < ORDERS; i++) {
      cell[i] = tables[i] + line[i] + node;
      int v = *cell[i];
      seen += (v & 15) > 0;
      x[i] = v & 15 ? stretched[v >> 4] : 0;
    }
    int *w = weights + (seen * 16 + place) * ORDERS;
    for (int i = 0; i < ORDERS; i++) sum += x[i] * (w[i] >> 2) >> 14;
    int p = squash(sum);
    bit = coder.split(u32(p < 16 ? 16 : p > 4079 ? 4079 : p) << 4, bit);
    int error = ((bit << 12) - p) * LEARN, target = bit ? 4095 : 0;
    for (int i = 0; i < ORDERS; i++) {
      w[i] += (x[i] * error + 0x2000) >> 14;
      // A context met for the first time starts from what all the others said.
      int v = *cell[i], n = v & 15, q = n ? v >> 4 : p;
      q += (target - q) * rate[n] >> 8;
      *cell[i] = uint16_t(q << 4 | (n < LIMIT ? n + 1 : LIMIT));
    }
    return bit;
  }
  static const int LEARN = 3, LIMIT = 15;

  __attribute__((noinline)) int symbol(const u32 *slot, int salt, int bits, int place, int v) {
    u32 line[ORDERS];
    for (int i = 0; i < ORDERS; i++) line[i] = (slot[i] + u32(salt) * 0x9E3779B1u) >> 8 & (TABLE - 32);
    int node = 1;
    while (bits--) node = node << 1 | bit(line, node, place + bits, v >> bits & 1);
    return node;
  }

  // One name, ending in a zero byte. `place` is its country.
  __attribute__((noinline)) int name(const char *in, char *out, u32 place) {
    auto mix = [](u32 a, u32 b) { u32 h = ((a + 0x7F4A7C15u) * 0x9E3779B1u) ^ ((b + 0x3C6EF372u) * 0x85EBCA6Bu); return (h ^ h >> 15) * 0xC2B2AE35u; };
    u32 last = 0, word = 0;
    int count = 0;
    while (true) {
      u32 slot[ORDERS] = {
        mix(last & 255, place + 7000),
        mix(last & 0xffff, place * 8 + 5 + (1 << 20)),
        mix(last & 0xffffff, 3),
        mix(word, 6 + (1 << 24)),
      };
      int code = 0, letter = 0;
      if (WRITE) {
        letter = uint8_t(*in++);
        if (letter >= 0xE0) letter = (letter & 15) << 12 | (in[0] & 63) << 6 | (in[1] & 63), in += 2;
        else if (letter >= 0xC0) letter = (letter & 31) << 6 | (*in++ & 63);
        while (letters[code] != letter) if (++code >= letter_count) __builtin_trap();
      }
      int v = symbol(slot, 0, 5, 0, code < COMMON ? code : COMMON) & 31;
      if (v == COMMON) {
        int high = symbol(slot, 1, 5, 5, code >> 5);
        v = (high & 31) << 5 | (symbol(slot, high + 2, 5, 10, code & 31) & 31);
      }
      letter = letters[v];
      if (out) {
        if (letter >= 0x800) out[count++] = 0xE0 | letter >> 12, out[count++] = 0x80 | (letter >> 6 & 63), out[count++] = 0x80 | (letter & 63);
        else if (letter >= 0x80) out[count++] = 0xC0 | letter >> 6, out[count++] = 0x80 | (letter & 63);
        else out[count++] = letter;
      }
      if (!letter) return count;
      last = last << 8 | u32(v & 255);
      word = letter == ' ' || letter == '-' ? 0 : mix(word, v);
    }
  }

  // The writer orders letters by how often they occur, with the end of a name first.
  void alphabet(const uint16_t *order, int count) {
    letter_count = coder.raw(10, count);
    for (int i = 0; i < letter_count; i++) letters[i] = coder.raw(16, WRITE ? order[i] : 0);
  }
};

// Counts letters over all names, for the writer.
struct Census {
  u32 seen[65536] = {};
  void add(const char *in) {
    do {
      int letter = uint8_t(*in++);
      if (letter >= 0xE0) letter = (letter & 15) << 12 | (in[0] & 63) << 6 | (in[1] & 63), in += 2;
      else if (letter >= 0xC0) letter = (letter & 31) << 6 | (*in++ & 63);
      seen[letter]++;
      if (!letter) return;
    } while (true);
  }
  int order(uint16_t *out) {
    int count = 0;
    seen[0] = NONE;
    while (count < 1023) {
      int best = 0;
      for (int i = 1; i < 65536; i++) if (seen[i] > seen[best]) best = i;
      if (!seen[best]) break;
      out[count++] = best, seen[best] = 0;
    }
    return count;
  }
};
