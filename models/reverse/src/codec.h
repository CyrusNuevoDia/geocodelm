// The border network's format, written once: Net<true> writes it, Net<false> reads it, through the same code().
//
// The network is walked chain by chain. The front is a ring of slots, the chains still to be drawn, in the order they
// leave the part already known. Each slot knows the label on either side, so a chain that ends on the front costs a bit
// or two, and a junction only has to name the label that opens up between its chains.
#pragma once
#include <stdint.h>
#ifdef __wasm__
#include <wasm_simd128.h>
inline void *operator new(__SIZE_TYPE__, void *at) { return at; }
#else
#include <new>
#endif

typedef uint32_t u32;
typedef int64_t i64;
void *grab(u32 bytes);  // zeroed, never freed

const int WIDE = 720000, TALL = 360000;  // units of 1/2000 degree
const u32 NONE = ~0u;

static inline int length(u32 v) { return v ? 32 - __builtin_clz(v) : 0; }
static inline int least(int a, int b) { return a < b ? a : b; }
static inline int most(int a, int b) { return a > b ? a : b; }
static inline int size(int v) { return v < 0 ? -v : v; }

struct Prob {
  uint16_t fast = 32768, slow = 32768;
};

struct Spot { int x, y; };

// A Hilbert curve over cells of 16 units, both ways.
static inline u32 along(Spot s) {
  u32 x = s.x >> 4, y = s.y >> 4, d = 0;
  for (u32 k = 1 << 15; k; k >>= 1) {
    u32 rx = (x & k) > 0, ry = (y & k) > 0;
    d = d * 4 + ((3 * rx) ^ ry);
    if (!ry) {
      if (rx) x = 65535 - x, y = 65535 - y;
      u32 t = x; x = y, y = t;
    }
  }
  return d;
}
static inline Spot spot_at(u32 d) {
  u32 x = 0, y = 0;
  for (u32 k = 1; k < 65536; k <<= 1, d >>= 2) {
    u32 rx = d >> 1 & 1, ry = (d ^ rx) & 1;
    if (!ry) {
      if (rx) x = k - 1 - x, y = k - 1 - y;
      u32 t = x; x = y, y = t;
    }
    x += k * rx, y += k * ry;
  }
  return {int(x), int(y)};
}

template <bool WRITE> struct Coder {
  u32 low = 0, high = NONE, at = 0;
  uint8_t *bytes = nullptr, *end = nullptr;
#ifndef __wasm__
  Coder<true> *echo = nullptr;  // build/quicken.cpp writes again what it reads
#endif

  void begin(uint8_t *from, uint8_t *to) {
    bytes = from, end = to;
    if (!WRITE) for (int i = 0; i < 4; i++) at = at << 8 | next();
  }
  u32 next() { return bytes < end ? *bytes++ : 0; }
  int split(u32 one, int bit) {
#ifndef __wasm__
    if (echo) {
      Coder<true> *to = echo;
      echo = nullptr, bit = split(one, bit), echo = to;
      return to->split(one, bit);
    }
#endif
    u32 middle = low + u32((uint64_t(high - low) * one) >> 16);
    if (!WRITE) bit = at <= middle;
    if (bit) high = middle;
    else low = middle + 1;
    settle();
    return bit;
  }
  void settle() {
    while (!((low ^ high) >> 24)) {
      if (WRITE) *bytes++ = high >> 24;
      else at = at << 8 | next();
      low <<= 8, high = high << 8 | 255;
    }
  }
  __attribute__((always_inline)) int bit(Prob &p, int bit) {
    u32 one = (u32(p.fast) + p.slow) >> 1;
    bit = split(one < 64 ? 64 : one > 65472 ? 65472 : one, bit);
    if (bit) p.fast += (65535 - p.fast) >> 4, p.slow += (65535 - p.slow) >> 7;
    else p.fast -= p.fast >> 4, p.slow -= p.slow >> 7;
    return bit;
  }
  u32 raw(int bits, u32 v) {
#ifndef __wasm__
    if (echo) {
      Coder<true> *to = echo;
      echo = nullptr, v = raw(bits, v), echo = to;
      to->raw(bits, v);
      return v;
    }
#endif
    u32 out = 0, share = (high - low) >> bits;
    if (bits > 1 && bits <= 12 && share > 4096) {  // all at once, when the range has room for it
      out = WRITE ? v & ((1u << bits) - 1) : least((at - low) / share, (1 << bits) - 1);
      low += out * share;
      if (out + 1 < 1u << bits) high = low + share - 1;
      settle();
      return out;
    }
    while (bits--) out = out << 1 | u32(split(32768, v >> bits & 1));
    return out;
  }
  // A symbol below 1 << bits, one modelled bit at a time.
  int symbol(Prob *tree, int bits, int v) {
    int node = 1;
    while (bits--) node = node << 1 | bit(tree[node], v >> bits & 1);
    return node;  // with a leading one
  }
  // The length of a number, 0 to 13. Most are 2 or 3, then 1 or 4, so asking in that order takes the fewest steps.
  __attribute__((always_inline)) int width(Prob *tree, int v) {
    if (bit(tree[0], v == 2 || v == 3)) return 2 + bit(tree[1], v == 3);
    if (bit(tree[2], v == 1 || v == 4)) return bit(tree[3], v == 4) ? 4 : 1;
    if (bit(tree[4], v == 0 || v == 5)) return bit(tree[5], v == 5) ? 5 : 0;
    return 6 + (symbol(tree + 7, 3, v - 6) & 7);
  }
  // The bits under the leading one of a number that is n bits long. The top two are modelled.
  __attribute__((always_inline)) u32 tail(Prob *tree, int n, u32 v) {
    u32 out = 1;
    int left = n - 1;
    for (int k = 0; left && k < 2; k++) left--, out = out << 1 | u32(bit(tree[out], v >> left & 1));
    return left ? out << left | raw(left, v & ((1u << left) - 1)) : out;
  }
  u32 number(Prob *model, u32 v) {
    int n = 0, want = length(v);
    while (bit(model[n], n < want)) n++;
    return n > 1 ? tail(model + 24 + 4 * n, n, v) : n;
  }
  void finish() { for (int i = 0; i < 4; i++) *bytes++ = low >> 24, low <<= 8; }
};

// The same moves for packages that have to start fast. Moves are most of a map, and take the coder above ten or more
// guesses each. Here a move is four or five symbols below 16, each found without branching in a fixed table, from two
// streams that take turns so that one can be readied while the other is read. build/quicken.cpp rewrites a map this way.
struct Quick {
  static const int TOP = 14, WHOLE = 1 << TOP, SIZES = 14;
  // The tables: by points so far and distance to an end, by the last two moves, by those and the longer side, by the turn
  // before and which side is longer, and by both sides.
  enum { ENDS = 0, LONGER = ENDS + 7 * 10, SHORTER = LONGER + 4 * 2 * 8 * 8, SIGNS = SHORTER + 2 * 4 * 8 * SIZES, LEADS = SIGNS + 4 * 4 * 3 * 5, ROWS = LEADS + SIZES * SIZES };
  int longer, shorter, signs;  // which tables suit the next move
  // hx >= hy >= 0 is the last move, turned to point that way, and p the one before it, turned alike.
  __attribute__((always_inline)) void suit(int hx, int hy, int px, int py, int kind, int slope, int scale) {
    int angle = (4 * hy >= hx) + (2 * hy >= hx) + (4 * hy >= 3 * hx), cross = px * hy - py * hx, turn = (cross > 0) * 2 + (cross < 0);
    longer = LONGER + ((kind * 2 + slope) * 8 + scale) * 8 + least(7, length(most(size(px), size(py))));
    shorter = SHORTER + (((kind ? 4 : 0) + angle) * 8 + scale) * SIZES;
    signs = SIGNS + ((kind * 4 + angle) * 3 + turn) * 5 + 2;
  }
  static int apart(int nu, int nv) { return least(2, most(-2, nu - nv)); }
  uint16_t (*rows)[17] = nullptr;  // where each symbol starts, out of WHOLE
  const uint16_t *words = nullptr;
  const uint8_t *bits = nullptr;
  u32 state = 0, other = 0, at = 0;

  void begin(uint16_t (*tables)[17], const uint8_t *symbols, const uint8_t *rest) {
    rows = tables, words = (const uint16_t *)symbols, bits = rest, at = 0;
    state = u32(words[0]) << 16 | words[1], other = u32(words[2]) << 16 | words[3], words += 4;
  }
  __attribute__((always_inline)) int symbol(int row) {
    const uint16_t *starts = rows[row];
    u32 x = state, slot = x & (WHOLE - 1);
#ifdef __wasm__
    const v128_t want = wasm_i16x8_splat(slot);
    int found = __builtin_popcount(wasm_i8x16_bitmask(wasm_i8x16_narrow_i16x8(wasm_i16x8_le(wasm_v128_load(starts + 1), want), wasm_i16x8_le(wasm_v128_load(starts + 9), want))));
#else
    int found = 0;
    while (starts[found + 1] <= slot) found++;
#endif
    x = (starts[found + 1] - starts[found]) * (x >> TOP) + slot - starts[found];
    bool low = x < 65536;
    state = other, other = low ? x << 16 | *words : x;
    words += low;
    return found;
  }
  // The next `one` bits and then the next `two`, 24 at most in all.
  __attribute__((always_inline)) void raw(int one, int two, u32 &a, u32 &b) {
    u32 next;
    __builtin_memcpy(&next, bits + (at >> 3), 4);
    next = __builtin_bswap32(next) << (at & 7);
    a |= u32(i64(next) << one >> 32), b |= u32(i64(next << one) << two >> 32);
    at += one + two;
  }
  static int under(int length) { return length > 3 ? length - 3 : 0; }  // bits that are as they are
  static u32 lead(int length, int symbol) { return !length ? 0 : length < 3 ? (length == 2) * 2 | (length == 2 ? symbol : 1) : 4 | symbol; }
};

#ifndef __wasm__
// Hears every move that is read in the first way.
struct Tap {
  virtual void symbol(int row, int value) = 0;
  virtual void raw(int bits, u32 value) = 0;
};
#endif

enum Kind : uint8_t { SEA, RURAL, TOWN };
struct Label { int region; Kind kind; uint8_t level; };
struct Chain { u32 first, left, right; Spot from; };
struct Slot {
  u32 next, prev, left, right;
  Spot at, heading;  // where it leaves from, and the direction the network arrived there
  u32 half;          // the writer's half-edge
  uint8_t turn;
};

// Longitude is stored more coarsely towards the poles, where its units shrink.
static inline int squeeze(int y) { int up = size(y - TALL / 2); return up > 138000 ? 2 : up > 90000 ? 1 : 0; }
static inline Spot step(int level, int y) { return {level + squeeze(y), level}; }

template <bool WRITE> struct Net {
  Coder<WRITE> coder;
  Quick quick;  // has rows if the moves are written the second way
#ifndef __wasm__
  Tap *tap = nullptr;
  Coder<true> *echo = nullptr;
  void hush(bool on) { if (tap) coder.echo = on ? nullptr : echo; }
#else
  void hush(bool) {}
#endif
  Label *labels;
  int *country_of, *rural_of;
  int label_count = 1, region_count = 0, country_count = 0;
  uint16_t *xs, *ys;
  Chain *chains;
  u32 points = 0, chain_count = 0;

  Slot *slots;
  u32 *stack;
  u32 free_slot = NONE, slot_count = 0, depth = 0, deepest = 0;

  Prob level_model[9][9][8], end_model[7][10], fresh_model[2][10], four_model[1], root_model[4], rank_model[160];
  Prob long_model[4][2][8][16], short_model[3][16][2][16], sign_u[4][2][3], sign_v[4][2][3][2], tail_u[16][8], tail_v[16][8];
  Prob new_model[3][3], hit_model[16][3], kind_model[3][3], same_a[2][3], same_b[2], region_model, country_model[3], escape_model;
  Prob ahead_model[176];

  // What the writer has to answer. The reader never calls these.
  struct Source {
    virtual int root(int &degree, u32 *label, u32 *half, Spot &at) = 0;
    virtual void chain(u32 half, const Prob *levels, Spot from, const Spot *closes, int &level, Spot *&path, int &count) = 0;
    virtual bool ends(u32 half, u32 *halves, int &degree) = 0;  // false when it runs into a slot already on the front
    virtual u32 twin(u32 half) = 0;
    virtual u32 left(u32 half) = 0;
    virtual Label describe(u32 label) = 0;
    virtual int country(int region) = 0;
  } *source = nullptr;
  int *id_of = nullptr, *region_id = nullptr, *country_id = nullptr;  // writer: numbers in order of first appearance, or -1
  u32 *label_order = nullptr;
  int *region_order = nullptr;
  double cost[8] = {};

  void setup(int most_labels, int most_regions, u32 most_points, u32 most_chains, u32 most_slots, u32 most_depth) {
    labels = (Label *)grab(most_labels * sizeof(Label));
    country_of = (int *)grab(most_regions * 4), rural_of = (int *)grab(most_regions * 4);
    xs = (uint16_t *)grab(most_points * 2), ys = (uint16_t *)grab(most_points * 2);
    chains = (Chain *)grab((most_chains + 1) * sizeof(Chain));
    slots = (Slot *)grab(most_slots * sizeof(Slot)), stack = (u32 *)grab(most_depth * 4);
    labels[0] = {-1, SEA, 8};
  }

  u32 slot() {
    if (free_slot == NONE) return slot_count++;
    u32 s = free_slot;
    free_slot = slots[s].next;
    return s;
  }
  void drop(u32 s) { slots[s].prev = NONE, slots[s].next = free_slot, free_slot = s; }
  void push(u32 s) { stack[depth++] = s; if (depth > deepest) deepest = depth; }
  void link(u32 a, u32 b) { slots[a].next = b, slots[b].prev = a; }
  void add(Spot p) { xs[points] = uint16_t(p.x), ys[points++] = uint16_t(p.y); }

  bool fits(u32 s, u32 t) { return t != s && slots[t].left == slots[s].right && slots[t].right == slots[s].left; }
  // The nearest slot along the front, on either side, where a chain from s could end.
  u32 match(u32 s, int steps) {
    u32 a = s, b = s;
    while (steps--) {
      a = slots[a].next, b = slots[b].prev;
      if (fits(s, a)) return a;
      if (fits(s, b)) return b;
      if (a == s || b == s) break;
    }
    return NONE;
  }

  int region_code(int near_a, int near_b, int want) {
    if (near_a >= 0) { if (coder.bit(same_a[near_b == near_a][0], want == near_a)) return near_a; }
    if (near_b >= 0 && near_b != near_a) { if (coder.bit(same_b[near_a >= 0], want == near_b)) return near_b; }
    if (!coder.bit(region_model, want < 0)) return coder.raw(13, want);
    return -1;
  }

  // A label nobody has met yet. a and b are the labels beside it.
  u32 invent(u32 a, u32 b, u32 real) {
    Label l{};
    if (WRITE) l = source->describe(real);
    l.kind = coder.bit(kind_model[labels[a].kind][labels[b].kind], l.kind == TOWN) ? TOWN : RURAL;
    int ra = labels[a].region, rb = labels[b].region, region = region_code(ra, rb, WRITE ? region_id[l.region] : 0);
    if (region < 0) {
      int ca = ra >= 0 ? country_of[ra] : -1, cb = rb >= 0 ? country_of[rb] : -1, real_country = WRITE ? source->country(l.region) : 0;
      int want = WRITE ? country_id[real_country] : 0, country = -1;
      if (ca >= 0 && coder.bit(country_model[0], want == ca)) country = ca;
      else if (cb >= 0 && cb != ca && coder.bit(country_model[1], want == cb)) country = cb;
      else if (!coder.bit(country_model[2], want < 0)) country = coder.raw(9, want);
      if (country < 0) {
        country = country_count++;
        if (WRITE) country_id[real_country] = country;
      }
      region = region_count++;
      country_of[region] = country, rural_of[region] = -1;
      if (WRITE) region_id[l.region] = region, region_order[region] = l.region;
    }
    u32 id = label_count++;
    labels[id] = {region, l.kind, 8};
    if (l.kind == RURAL) rural_of[region] = id;
    if (WRITE) id_of[real] = id, label_order[id] = real;
    return id;
  }

  // One label beside the front at s: usually new, or one that the front already touches nearby.
  u32 name(u32 s, u32 a, u32 b, u32 not_a, u32 not_b, u32 real) {
    int want = WRITE ? id_of[real] : 0;
    if (coder.bit(new_model[labels[a].kind][labels[b].kind], want < 0)) return invent(a, b, real);
    u32 seen[20];
    int count = 0;
    bool found = false;
    u32 answer = 0;
    auto offer = [&](u32 l) {
      if (found || count >= 15 || l == not_a || l == not_b || l == NONE) return;
      for (int i = 0; i < count; i++) if (seen[i] == l) return;
      if (coder.bit(hit_model[count][labels[l].kind], u32(want) == l)) found = true, answer = l;
      seen[count++] = l;
    };
    if (s != NONE) {
      u32 up = s, down = s;
      for (int k = 0; k < 12 && !found; k++) {
        up = slots[up].next, down = slots[down].prev;
        offer(slots[up].left), offer(slots[down].right);
      }
    }
    offer(0);
    int ra = labels[a].region, rb = labels[b].region;
    if (ra >= 0) offer(rural_of[ra]);
    if (rb >= 0) offer(rural_of[rb]);
    if (found) return answer;
    if (coder.bit(escape_model, labels[want].kind == RURAL)) return rural_of[coder.raw(13, labels[want].region)];
    return coder.raw(18, want);
  }

  Prob *level_tree(u32 l, u32 r) {
    int a = labels[l].level, b = labels[r].level;
    if (labels[l].kind == SEA || a == 8) a = b;
    if (labels[r].kind == SEA || b == 8) b = a;
    return level_model[least(a, b)][most(a, b)];
  }

  // A step on the chain's own lattice, described relative to the previous direction.
  __attribute__((always_inline)) Spot move(Spot d, Spot heading, Spot before, int kind) {
    int hx = heading.x, hy = heading.y;
    bool fx = hx < 0, fy = hy < 0;
    if (fx) hx = -hx;
    if (fy) hy = -hy;
    bool turn = hy > hx;
    if (turn) { int t = hx; hx = hy, hy = t; }
    bool mirrored = fx ^ fy ^ turn, slope = 3 * hy > hx;
    if (mirrored && (kind == 1 || kind == 2)) kind ^= 3;  // first steps on the left and right mirror each other
    int u = 0, v = 0;
    if (WRITE) {
      u = fx ? -d.x : d.x, v = fy ? -d.y : d.y;
      if (turn) { int t = u; u = v, v = t; }
    }
    int scale = least(7, length(most(hx, hy)));
    auto suit = [&] {
      int px = fx ? -before.x : before.x, py = fy ? -before.y : before.y;
      quick.suit(hx, hy, turn ? py : px, turn ? px : py, kind, slope, scale);
    };
    if (!WRITE && quick.rows) {
      suit();
      int nu = quick.symbol(quick.longer), nv = quick.symbol(quick.shorter + nu);
      int signs = quick.symbol(quick.signs + Quick::apart(nu, nv)), leads = quick.symbol(Quick::LEADS + nu * Quick::SIZES + nv);
      int below = Quick::under(nu), after = Quick::under(nv);
      u32 a = Quick::lead(nu, leads >> 2) << below, b = Quick::lead(nv, leads & 3) << after;
      quick.raw(below, after, a, b);
      u = signs & 2 ? -int(a) : int(a), v = signs & 1 ? -int(b) : int(b);
    } else {
      int nu = coder.width(long_model[kind][slope][scale], length(size(u)));
      int nv = coder.width(short_model[kind ? 1 : 0][nu][slope], length(size(v)));
      int shape = nu > nv ? 0 : nu == nv ? 1 : 2, back = 0;
      if (nu) back = coder.bit(sign_u[kind][slope][shape], u < 0);
      if (nv) {
        int down = coder.bit(sign_v[kind][slope][shape][back], v < 0), n = coder.tail(tail_v[nv], nv, size(v));
        v = down ? -n : n;
      } else v = 0;
      if (nu) {
        int n = coder.tail(tail_u[nu], nu, size(u));
        u = back ? -n : n;
      } else u = 0;
#ifndef __wasm__
      if (tap) {
        auto lead = [](int n, int v) { return n < 2 ? 0 : n == 2 ? size(v) & 1 : size(v) >> (n - 3) & 3; };
        suit();
        tap->symbol(quick.longer, nu), tap->symbol(quick.shorter + nu, nv);
        tap->symbol(quick.signs + Quick::apart(nu, nv), (u < 0) * 2 + (v < 0));
        tap->symbol(Quick::LEADS + nu * Quick::SIZES + nv, lead(nu, u) * 4 + lead(nv, v));
        if (int n = Quick::under(nu)) tap->raw(n, size(u) & ((1 << n) - 1));
        if (int n = Quick::under(nv)) tap->raw(n, size(v) & ((1 << n) - 1));
      }
#endif
    }
    if (turn) { int t = u; u = v, v = t; }
    return {fx ? -u : u, fy ? -v : v};
  }

  // Kept out of line so that browsers can swap in optimised code between calls.
  __attribute__((noinline)) void chain(u32 s) {
    Slot from = slots[s];
    int level = 0, count = 0;
    Spot *path = nullptr;
    u32 close = match(s, 24), halves[4], end = NONE;
    int degree = 0;
    bool opens = false;
    if (WRITE) {
      opens = source->ends(from.half, halves, degree);
      if (!opens) {
        u32 twin = source->twin(from.half);
        for (end = slots[s].next; slots[end].half != twin; end = slots[end].next)
          if (end == s) __builtin_trap();
      }
      source->chain(from.half, level_tree(from.left, from.right), from.at, opens ? nullptr : &slots[end].at, level, path, count);
    }
    level = coder.symbol(level_tree(from.left, from.right), 3, level) & 7;
    labels[from.left].level = labels[from.right].level = level;
    Spot q = step(level, from.at.y), at = from.at, heading = from.heading, older{};
    int kind = from.turn;
    chains[chain_count++] = {points, from.left, from.right, at};
    add(at);
    i64 reach = i64(64) << (2 * level);
    for (int k = 0;; k++) {
      int gap = 0;
      if (close != NONE) {
        i64 dx = slots[close].at.x - at.x, dy = slots[close].at.y - at.y, far = (dx * dx + dy * dy) * 4 / (reach + 1);
        gap = 1 + least(8, (length(u32(far >> 31 ? 0x7fffffff : far)) + 1) / 2);
      }
      int end_row = Quick::ENDS + least(k, 6) * 10 + gap, ending;  // 1 at the last point, 2 if a slot on the front is there
      if (!WRITE && quick.rows) ending = quick.symbol(end_row);
      else {
        hush(true);
        ending = coder.bit(end_model[least(k, 6)][gap], k + 1 == count);
        if (ending && !coder.bit(fresh_model[k > 0][gap], opens)) ending = 2;
        hush(false);
#ifndef __wasm__
        if (tap) tap->symbol(end_row, ending);
#endif
      }
      if (ending == 2) {
        // Which of the slots that fit, counting outwards along the front.
        int rank = 0;
        if (WRITE) {
          for (u32 a = s, b = s, stop = 0; !stop;) {
            a = slots[a].next, b = slots[b].prev;
            if (fits(s, a)) { if (a == end) break; rank++; }
            if (b != a && fits(s, b)) { if (b == end) break; rank++; }
          }
        }
        rank = coder.number(rank_model, rank);
        for (u32 a = s, b = s;;) {
          a = slots[a].next, b = slots[b].prev;
          if (fits(s, a) && rank-- == 0) { end = a; break; }
          if (b != a && fits(s, b) && rank-- == 0) { end = b; break; }
        }
        add(slots[end].at);
        u32 before = slots[s].prev, after = slots[end].next, inner = slots[end].prev, outer = slots[s].next;
        if (before != end) link(before, after);
        if (inner != s) link(inner, outer);
        drop(s), drop(end);
        return;
      }
      Spot d{};
      if (WRITE) d = {path[k].x - (at.x >> q.x), path[k].y - (at.y >> q.y)};
      hush(true);
      d = move(d, heading, older, kind);
      hush(false);
      Spot to = {((at.x >> q.x) + d.x) << q.x, ((at.y >> q.y) + d.y) << q.y};
      older = heading;
      if (d.x || d.y) heading = d;
      kind = 0;
      i64 dx = to.x - at.x, dy = to.y - at.y;
      reach = dx * dx + dy * dy;
      at = to;
      add(at);
      if (ending) break;
    }
    degree = coder.bit(four_model[0], degree == 4) ? 4 : 3;
    u32 between[4];
    between[0] = from.right, between[degree - 1] = from.left;
    for (int i = 1; i < degree - 1; i++)
      between[i] = name(s, from.left, from.right, between[i - 1], i == degree - 2 ? from.left : NONE, WRITE ? source->left(halves[i - 1]) : 0);
    u32 before = slots[s].prev, after = slots[s].next;
    bool alone = after == s;
    for (int i = 0; i < degree - 1; i++) {
      u32 t = i ? slot() : s;
      Slot &n = slots[t];
      n.left = between[i + 1], n.right = between[i], n.at = at, n.heading = heading;
      n.turn = i == degree - 2 ? 1 : 2;
      if (WRITE) n.half = halves[i];
      if (i || !alone) link(before, t);
      before = t;
      push(t);
    }
    link(before, alone ? s : after);
  }

  int root_shift = 3;
  u32 last_root = 0;
  u32 last_outer = 0;

  void component(int degree, const u32 *real, const u32 *half, Spot at) {
    if (WRITE) degree -= 2;
    degree = 2 + (coder.symbol(root_model, 2, degree) & 3);
    // Parts come in the order of a curve that keeps neighbours together, then the last bits of the position.
    u32 key = WRITE ? along(at) : 0;
    last_root += coder.number(ahead_model, key - last_root);
    Spot cell = spot_at(last_root);
    int fine = 4 - root_shift, mask = (1 << fine) - 1;
    at = {(cell.x << fine | int(coder.raw(fine, at.x >> root_shift & mask))) << root_shift, (cell.y << fine | int(coder.raw(fine, at.y >> root_shift & mask))) << root_shift};
    u32 around[4];
    if (coder.bit(same_a[1][1], WRITE && id_of[real[0]] == int(last_outer))) around[0] = last_outer;
    else around[0] = name(NONE, last_outer, last_outer, last_outer, NONE, WRITE ? real[0] : 0);
    last_outer = around[0];
    for (int i = 1; i < degree; i++) around[i] = name(NONE, around[i - 1], around[0], around[i - 1], i == degree - 1 ? around[0] : NONE, WRITE ? real[i] : 0);
    u32 first = NONE, before = NONE;
    for (int i = 0; i < degree; i++) {
      u32 t = slot();
      slots[t] = {t, t, around[(i + 1) % degree], around[i], at, {1, 0}, WRITE ? half[i] : 0, 3};
      if (i) link(before, t);
      else first = t;
      before = t;
      push(t);
    }
    link(before, first);
    while (depth) {
      u32 s = stack[--depth];
      if (slots[s].prev != NONE) chain(s);
    }
  }
};
