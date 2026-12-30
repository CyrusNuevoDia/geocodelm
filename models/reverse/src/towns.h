// Everything about a town besides its borders: name, population and centre. Also region names and country codes.
#pragma once
#include "locate.h"
#include "text.h"

struct Middle { double x, y, area; };

// The centre of mass of every label, from the borders alone.
template <bool W> Middle *middles(const Net<W> &net) {
  Middle *m = (Middle *)grab(net.label_count * sizeof(Middle));
  for (u32 c = 0; c < net.chain_count; c++) {
    const Chain &chain = net.chains[c];
    int ox = chain.from.x, oy = chain.from.y, x0 = ox, y0 = oy;
    double area = 0, sx = 0, sy = 0;
    for (u32 i = chain.first + 1; i < net.chains[c + 1].first; i++) {
      int x1 = Map::near(net.xs[i], x0), y1 = Map::near(net.ys[i], y0);
      // Measured from the middle of the map, which keeps the sums small enough to be exact in a double.
      double ax = x0 - 360000, ay = y0 - 180000, bx = x1 - 360000, by = y1 - 180000, twice = ax * by - bx * ay;
      area += twice, sx += twice * (ax + bx), sy += twice * (ay + by);
      x0 = x1, y0 = y1;
    }
    Middle &l = m[chain.left], &r = m[chain.right];
    l.area += area, l.x += sx, l.y += sy, r.area -= area, r.x -= sx, r.y -= sy;
  }
  for (int l = 1; l < net.label_count; l++) {
    Middle &a = m[l];
    if (a.area > 1) a.x = a.x / (3 * a.area) + 360000, a.y = a.y / (3 * a.area) + 180000, a.area /= 2;
    else a = {360000, 180000, 0};
  }
  return m;
}

void scratch(bool start);  // memory grabbed between start and end is given back

struct Town { int name, population, x, y; };  // where the name starts, people, and units of 1/2000 degree

const int MIDDLE = 9;  // the level of a city whose circle wins over the areas in its middle

// Cities that stand in no town area, such as Karachi, answer for a circle that grows with their population. So do cities whose
// centre is in an area named after something smaller, such as Zhengzhou. Their middle wins over that area, see middle().
struct Loose {
  const Town *towns = nullptr;
  const Label *labels = nullptr;
  u32 count = 0;
  int people_step = 1;
  float *reach2 = nullptr;
  int *first = nullptr, *next = nullptr;  // by square degree

  static int square(int x, int y) { return least(179, y / 2000) * 360 + least(359, x / 2000); }
  // 3.5 km for 100,000 people, and 1.36 times that for each doubling, to the power 0.45. In units of latitude.
  double reach(int people) const {
    double r = 3.5 * 17.99;
    int steps = people - (people_step == 1 ? 17 : 33);
    for (; steps > 0; steps--) r *= people_step == 1 ? 1.366 : 1.1688;
    for (; steps < 0; steps++) r /= people_step == 1 ? 1.366 : 1.1688;
    return r;
  }
  // About a third of that, from 0.8 to 5 km, is the middle, where people name the city and not the district.
  double core(int people) const {
    double r = 0.35 * reach(people);
    return r < 14.4 ? 14.4 : r > 90 ? 90 : r;
  }
  void build(const Town *from, const Label *at, u32 n, int step) {
    towns = from, labels = at, count = n, people_step = step;
    reach2 = (float *)grab(n * 4 + 4), next = (int *)grab(n * 4 + 4), first = (int *)grab(360 * 180 * 4);
    for (u32 i = 0; i < n; i++) {
      double r = reach(towns[i].population);
      reach2[i] = r * r;
      int s = square(towns[i].x, towns[i].y);
      next[i] = first[s], first[s] = i + 1;
    }
  }
  // The city whose middle this point is deepest in, or -1. It never reaches into another region. The inner half is the city's.
  // In the outer half `area`, the town whose area this is, keeps its name where its own centre is nearer for its size.
  int middle(double x, double y, int region, const Town *area) const {
    double deepest = 1;
    int found = search<true>(x, y, region, deepest);
    if (found >= 0 && area && deepest > 0.25) {
      double dx = (area->x - x) * cosine(y), dy = area->y - y, own = core(area->population);
      if ((dx * dx + dy * dy) / (own * own) < deepest) return -1;
    }
    return found;
  }
  // The city whose circle this point is deepest in, or -1.
  int at(double x, double y) const {
    double deepest = 1;
    return search<false>(x, y, 0, deepest);
  }
  template <bool CORE> int search(double x, double y, int region, double &deepest) const {
    if (!count) return -1;
    double shrink = cosine(y);
    int found = -1, sx = int(x) / 2000, sy = int(y) / 2000;
    for (int j = most(0, sy - 1); j <= least(179, sy + 1); j++)
      for (int i = most(0, sx - 1); i <= least(359, sx + 1); i++)
        for (int t = first[j * 360 + i]; t; t = next[t - 1]) {
          if (CORE && (labels[t - 1].level != MIDDLE || labels[t - 1].region != region)) continue;
          double dx = (towns[t - 1].x - x) * shrink, dy = towns[t - 1].y - y, own = CORE ? core(towns[t - 1].population) : 0;
          double depth = (dx * dx + dy * dy) / (CORE ? own * own : reach2[t - 1]);
          if (depth < deepest) deepest = depth, found = t - 1;
        }
    return found;
  }
};

template <bool W> struct Towns {
  Coder<W> coder;
  Prob people[9][12][64], centre[2][160], sign[2], ahead[176], loose_people[64], is_middle;
  const char *text = nullptr;
  int used = 0;
  const uint16_t *alphabet = nullptr;  // the writer's letters, and how many
  int letter_count = 0;
  Town *towns = nullptr;  // by label, then the loose ones
  int *region_name = nullptr, *country_code = nullptr;

  // The writer passes each label's true values, the reader gets them back. Names are read from `plain` if it's given,
  // which costs the largest packages a few bytes and saves them a third of their startup.
  template <class Name, class True, class Where> void code(const Net<W> &net, int centre_step, u32 loose, const char *plain, Name name_of, True truth, Where region_at) {
    Middle *m = middles(net);
    towns = (Town *)grab((net.label_count + loose) * sizeof(Town));
    region_name = (int *)grab(net.region_count * 4 + 4), country_code = (int *)grab(net.country_count * 4 + 4);
    char *room = plain ? nullptr : (char *)grab(coder.raw(24, W ? used : 0) + 16);
    text = plain ? plain : room;
    used = 0;
    scratch(true);  // the name tables are only needed here
    Text<W> *letters = plain ? nullptr : new (grab(sizeof(Text<W>))) Text<W>(coder);
    if (letters) letters->alphabet(alphabet, letter_count);
    auto put = [&](const char *in, u32 place) {
      int at = used;
      if (letters) used += letters->name(in, room + at, place);
      else while (text[used++]) {}
      return at;
    };
    for (int c = 0; c < net.country_count; c++) country_code[c] = put(W ? name_of(2, c) : nullptr, 999);
    for (int r = 0; r < net.region_count; r++) region_name[r] = put(W ? name_of(1, r) : nullptr, net.country_of[r]);
    for (int l = 1; l < net.label_count; l++) {
      if (net.labels[l].kind != TOWN) continue;
      Town t{};
      if (W) t = truth(l);
      int reach = 1;
      t.name = put(W ? name_of(0, l) : nullptr, net.country_of[net.labels[l].region]);
      t.population = coder.symbol(people[net.labels[l].level][least(11, length(u32(m[l].area) >> 8) / 2)], 6, t.population) & 63;
      while (i64(reach) * reach * centre_step < m[l].area && reach < 128) reach *= 2;  // 7 km at most
      if (reach < 8) reach = 8;
      int off[2];
      for (int k = 0; k < 2; k++) {
        double middle = k ? m[l].y : m[l].x, d = W ? ((k ? t.y : t.x) - middle) / reach : 0;
        int v = int(d + (d < 0 ? -0.5 : 0.5));
        if (v > 5000 || v < -5000) v = 0;
        int n = coder.number(centre[k], size(v));
        if (n) n = coder.bit(sign[k], v < 0) ? -n : n;
        off[k] = int(middle) + n * reach;
      }
      t.x = off[0], t.y = off[1];
      towns[l] = t;
    }
    u32 key = 0;
    for (u32 i = 0; i < loose; i++) {
      int l = net.label_count + i;
      Town t{};
      if (W) t = truth(l);
      key += coder.number(ahead, (W ? along({t.x, t.y}) : 0) - key);
      Spot at = spot_at(key);
      const int level = coder.bit(is_middle, t.name) ? MIDDLE : 8;  // the writer passes this in place of the name
      if (level == MIDDLE) t.x = at.x * 16 + coder.raw(2, t.x >> 2 & 3) * 4 + 2, t.y = at.y * 16 + coder.raw(2, t.y >> 2 & 3) * 4 + 2;
      else t.x = at.x * 16 + 8, t.y = at.y * 16 + 8;
      t.population = coder.symbol(loose_people, 6, t.population) & 63;
      int region = region_at(t.x, t.y);
      net.labels[l] = {region, TOWN, uint8_t(level)};
      t.name = put(W ? name_of(0, l) : nullptr, region < 0 ? 998 : net.country_of[region]);
      towns[l] = t;
    }
    scratch(false);
  }
};
