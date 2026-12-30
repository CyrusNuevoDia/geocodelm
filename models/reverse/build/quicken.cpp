// clang++ -O3 -std=c++20 build/quicken.cpp -o work/quicken && work/quicken <map.bin from the planner> <map.bin to ship>
//
// Takes the moves out of the adaptive coder and writes them as Quick reads them: a tenth of the time to open, for a
// little more space. Everything else keeps its place and its odds. Reads the result back and compares.
#include <algorithm>
#include <cmath>
#include <cstring>
#include "../src/file.h"
#include "files.h"
using namespace std;
void *grab(u32 bytes) { return calloc(bytes, 1); }
void scratch(bool) {}

struct Moves : Tap {
  struct One { uint16_t row; uint8_t value; };
  vector<One> symbols;
  vector<uint8_t> bits;
  u32 held = 0, count = 0;
  void symbol(int row, int value) override { symbols.push_back({uint16_t(row), uint8_t(value)}); }
  void raw(int n, u32 value) override {
    for (held = held << n | value, count += n; count >= 8; count -= 8) bits.push_back(held >> (count - 8));
  }
};

uint16_t rows[Quick::ROWS][17];

// Shares of WHOLE close to how often each symbol occurs, none of them 0.
void share(const vector<Moves::One> &symbols) {
  static double seen[Quick::ROWS][16];
  for (auto s : symbols) seen[s.row][s.value]++;
  for (int r = 0; r < Quick::ROWS; r++) {
    double all = 0;
    int left = Quick::WHOLE, most_seen = 0, shares[16];
    for (double n : seen[r]) all += n;
    for (int s = 0; s < 16; s++) {
      shares[s] = seen[r][s] ? max(1, int(lround(seen[r][s] / all * Quick::WHOLE))) : 0, left -= shares[s];
      if (seen[r][s] > seen[r][most_seen]) most_seen = s;
    }
    if (all) shares[most_seen] += left;
    for (int s = 0; s < 16; s++) rows[r][s + 1] = rows[r][s] + shares[s];
  }
}

vector<uint16_t> pack(const vector<Moves::One> &symbols) {
  u32 state[2] = {1 << 16, 1 << 16};
  vector<uint16_t> out;
  for (size_t i = symbols.size(); i--;) {
    const uint16_t *at = rows[symbols[i].row] + symbols[i].value;
    u32 &x = state[i & 1], n = at[1] - at[0];
    if (x >= uint64_t(n) << (32 - Quick::TOP)) out.push_back(x), x >>= 16;
    x = (x / n << Quick::TOP) + x % n + at[0];
  }
  for (int i : {1, 0}) out.push_back(state[i]), out.push_back(state[i] >> 16);
  reverse(out.begin(), out.end());
  return out;
}

Net<false> *walk(const Head &head, uint8_t *borders, Tap *tap, Coder<true> *echo) {
  auto net = new Net<false>{};
  net->setup(head.labels + head.loose + 1, head.regions + 1, head.points, head.chains, head.slots, head.depth);
  net->root_shift = head.root_shift;
  net->coder.begin(borders, borders + head.border_bytes - head.move_bytes);
  net->tap = tap, net->echo = net->coder.echo = echo;
  int parts = net->coder.raw(20, 0);
  if (echo && rows[0][16]) tables(*echo, rows);
  if (head.move_bytes) {
    auto read = new uint16_t[Quick::ROWS][17]();
    tables(net->coder, read);
    net->quick.begin(read, borders + head.border_bytes - head.move_bytes, borders + head.border_bytes - head.move_bytes + head.symbol_bytes);
  }
  while (parts--) net->component(0, nullptr, nullptr, {});
  return net;
}

int main(int, char **argv) {
  auto file = load<uint8_t>(argv[1]);
  Head head = *(Head *)file.data();
  if (head.move_bytes) return fprintf(stderr, "already quick\n"), 1;
  uint8_t *borders = file.data() + sizeof(Head);
  vector<uint8_t> out(file.size() + 1'000'000);
  Moves moves;
  Coder<true> writer;
  writer.begin(out.data(), out.data() + out.size());
  auto before = walk(head, borders, &moves, &writer);
  share(moves.symbols);
  moves = {}, writer = {};
  writer.begin(out.data(), out.data() + out.size());
  walk(head, borders, &moves, &writer);
  writer.finish();
  moves.raw(7, 0);
  auto words = pack(moves.symbols);
  size_t rest = writer.bytes - out.data();

  Head quick = head;
  quick.symbol_bytes = words.size() * 2, quick.move_bytes = quick.symbol_bytes + moves.bits.size(), quick.border_bytes = rest + quick.move_bytes;
  vector<uint8_t> made((uint8_t *)&quick, (uint8_t *)(&quick + 1));
  made.insert(made.end(), out.data(), out.data() + rest);
  made.insert(made.end(), (uint8_t *)words.data(), (uint8_t *)(words.data() + words.size()));
  made.insert(made.end(), moves.bits.begin(), moves.bits.end());
  made.insert(made.end(), borders + head.border_bytes, file.data() + file.size());
  auto after = walk(quick, made.data() + sizeof(Head), nullptr, nullptr);
  bool same = after->points == before->points && after->chain_count == before->chain_count && after->label_count == before->label_count &&
              !memcmp(after->xs, before->xs, head.points * 2) && !memcmp(after->ys, before->ys, head.points * 2) &&
              !memcmp(after->chains, before->chains, head.chains * sizeof(Chain)) && !memcmp(after->labels, before->labels, head.labels * sizeof(Label));
  printf("%zu -> %zu bytes: %zu for the rest, %u symbols in %u, %zu plain bits. %s\n", file.size(), made.size(), rest, u32(moves.symbols.size()), quick.symbol_bytes, moves.bits.size(), same ? "Same map" : "NOT THE SAME");
  if (!same) return 1;
  save(argv[2], made);
}
