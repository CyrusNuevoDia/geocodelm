#pragma once
#include "towns.h"

// The head of map.bin, then the borders, then the towns. The 5 and 10 MB maps keep their moves apart (see Quick), at the end
// of the borders: symbols, then plain bits. move_bytes and symbol_bytes are 0 in the others.
struct Head { u32 border_bytes, points, chains, labels, regions, slots, depth, shore, people_step, centre_step, root_shift, loose, move_bytes, symbol_bytes; };

// Where the symbols of each table start. Few of them occur in every table, and a missing one costs a bit.
template <bool W> void tables(Coder<W> &coder, uint16_t (*rows)[17]) {
  Prob none[2][16], size[160];
  for (int r = 0; r < Quick::ROWS; r++) {
    int start = 0, before = 1;
    for (int s = 0; s < 16; s++) {
      int share = W ? rows[r][s + 1] - rows[r][s] : 0;
      rows[r][s] = start;
      before = coder.bit(none[before][s], share > 0);
      if (before) share = coder.number(size, share);
      start += share;
    }
    rows[r][16] = start;
  }
}
