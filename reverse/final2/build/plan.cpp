// clang++ -O3 -std=c++20 -ffp-contract=off build/plan.cpp -o work/planner && work/planner <cost of a bit> <out dir> [1 or 2, the raster's cell]
//
// Chooses what to keep. Everything is priced in one currency: the share of answers lost plus `bit` for every bit spent.
// Faces that cost more than they earn are merged away, borders are redrawn with as few points as pay for themselves,
// and the result is written by codec.h, read back, and scored on my own points.
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstring>
#include <map>
#include <numeric>
#include <set>
#include <thread>
#include <unordered_map>
#include "../src/file.h"
#include "files.h"
using namespace std;
void *grab(u32 bytes) { return calloc(bytes, 1); }
void scratch(bool) {}
vector<string> lines(string path) {
  auto raw = load<char>(path);
  vector<string> out(1);
  for (char c : raw) if (c == '\n') out.emplace_back(); else out.back() += c;
  return out;
}

const string FROM = "../final/work/";  // what reverse/final/build/all.sh leaves
const double LAND = 1.475e8;
double BIT, BETA, NAME_BITS, CHAIN;
double option(const char *name, double fallback) { const char *v = getenv(name); return v ? atof(v) : fallback; }

// from and to are junction * 4 + side, or -1 on a loop. A face can be worth more than its label says, by left_more or right_more.
struct Piece { int left, right, from, to, first, count; float left_more = 1, right_more = 1; };
vector<Piece> pieces;
vector<Spot> points, spots;
vector<int> face_label, country;
vector<u32> label_code;
vector<float> face_area, face_more, mass, km2;
vector<double> worth;  // per km2, for each of country, region and town
vector<float> named;   // how much of that the town is worth, 1 but for the areas added by areas.py
vector<int> region_known, country_of_pair;
double SEA_WORTH;
int ROOT;

int town_of(int l) { return label_code[l] & 0x3ffff; }
int pair_of(int l) { return label_code[l] >> 18; }

// What a km2 of label f loses when it is answered as g.
double loss(int f, int g) {
  if (f == g) return 0;
  if (f == 0) return SEA_WORTH;
  double w = worth[f];
  if (g == 0) return w * 3.3;
  double lost = 0;
  if (town_of(f)) lost += named[f] * (town_of(f) == town_of(g) ? 0 : town_of(g) ? 1.15 : 1);
  else if (town_of(g)) lost += 0.5;
  if (pair_of(f) != pair_of(g)) lost += region_known[pair_of(f)] ? 1 : 0.1;
  if (country[f] != country[g]) lost += 1;
  return w * lost;
}

template <class F> void parallel(size_t n, F work) {
  atomic<size_t> at = 0;
  vector<thread> pool;
  static const int THREADS = option("THREADS", 4);
  for (int t = 0; t < THREADS; t++)
    pool.emplace_back([&] { for (size_t i; (i = at.fetch_add(256)) < n;) for (size_t k = i; k < min(n, i + 256); k++) work(k); });
  for (auto &t : pool) t.join();
}

double unit_km2(int y) { return 0.0555975 * 0.0555975 * max(0.02, cos((y / 2000.0 - 90) * M_PI / 180)); }

void thin(const vector<Spot> &p, int a, int b, double most, vector<char> &keep) {
  if (b - a < 2) return;
  double dx = p[b].x - p[a].x, dy = p[b].y - p[a].y, len = hypot(dx, dy), worst = -1;
  int at = a;
  for (int i = a + 1; i < b; i++) {
    double ex = p[i].x - p[a].x, ey = p[i].y - p[a].y, d = len > 0 ? fabs(ex * dy - ey * dx) / len : hypot(ex, ey);
    if (d > worst) worst = d, at = i;
  }
  if (worst <= most) return;
  keep[at] = 1;
  thin(p, a, at, most, keep), thin(p, at, b, most, keep);
}

double coordinate_bits(int dx, int dy) { return 4.6 + 1.62 * log2(1 + max(abs(dx), abs(dy))); }

struct Fit { double cost = 1e300, bits = 0; vector<Spot> path; };

// The cheapest path along p, by dynamic programming over which of the `knots` to keep. The start is fixed. So is the end if it
// closes on a known spot. The path holds lattice positions for every point after the start.
Fit fit(const vector<Spot> &p, const vector<int> &knots, double left_lost, double right_lost, Spot from, const Spot *closes, int level) {
  static const int WINDOW = option("WINDOW", 24);
  const int n = knots.size();
  Spot q = step(level, from.y);
  double unit = unit_km2(from.y);
  static thread_local vector<double> best;
  static thread_local vector<int> back;
  static thread_local vector<Spot> at;
  best.assign(n, 1e300), back.assign(n, 0), at.resize(n);
  for (int i = 0; i < n; i++) at[i] = {int((p[knots[i]].x + (1 << q.x >> 1)) >> q.x) << q.x, int((p[knots[i]].y + (1 << q.y >> 1)) >> q.y) << q.y};
  at[0] = from;
  if (closes) at[n - 1] = *closes;
  best[0] = 0;
  for (int i = 0; i + 1 < n; i++) {
    if (best[i] >= 1e300) continue;
    for (int j = i + 1; j < n && j <= i + WINDOW; j++) {
      int dx = at[j].x - at[i].x, dy = at[j].y - at[i].y;
      if (j > i + 1 && (abs(dx) > 8000 || abs(dy) > 8000)) break;
      bool closing = closes && j == n - 1;
      double cost = best[i] + BIT * (closing ? 1.5 : coordinate_bits(dx >> q.x, dy >> q.y) + (j == n - 1 ? 2 : 0));
      if (cost >= best[j]) continue;
      if (dx || dy) {
        double len2 = double(dx) * dx + double(dy) * dy, over = 0, under = 0, h0 = 0, t0 = 0;
        for (int k = knots[i]; k <= knots[j] + 1; k++) {
          Spot s = k > knots[j] ? at[j] : p[k];
          double ex = s.x - at[i].x, ey = s.y - at[i].y;
          double h1 = (dx * ey - dy * ex), t1 = (ex * dx + ey * dy) / len2, dt = t1 - t0;
          if ((h0 >= 0) == (h1 >= 0)) (h0 + h1 >= 0 ? over : under) += (h0 + h1) / 2 * dt;
          else {
            double cut = h0 / (h0 - h1);
            (h0 >= 0 ? over : under) += h0 / 2 * dt * cut, (h1 >= 0 ? over : under) += h1 / 2 * dt * (1 - cut);
          }
          h0 = h1, t0 = t1;
        }
        // h carries a factor of the chord's length and t is a share of it, so h * t is an area in square units.
        cost += unit * (fabs(over) * right_lost + fabs(under) * left_lost);
      } else {
        double twice = 0;
        for (int k = knots[i], o = k; k < knots[j]; k++) twice += double(p[k].x - p[o].x) * (p[k + 1].y - p[o].y) - double(p[k + 1].x - p[o].x) * (p[k].y - p[o].y);
        cost += unit * fabs(twice) / 2 * max(left_lost, right_lost);
      }
      if (cost < best[j]) best[j] = cost, back[j] = i;
    }
  }
  Fit f;
  f.cost = best[n - 1];
  for (int i = n - 1; i > 0; i = back[i]) f.path.push_back({at[i].x >> q.x, at[i].y >> q.y}), f.bits += coordinate_bits((at[i].x - at[back[i]].x) >> q.x, (at[i].y - at[back[i]].y) >> q.y);
  reverse(f.path.begin(), f.path.end());
  return f;
}

// The path may only jump over WINDOW knots, which would keep it too fine for a ragged coast with little behind it. So a
// long border is also tried with knots 4 and 16 times as coarse. What is lost is measured against all of p each time.
Fit fit(const vector<Spot> &p, double left_lost, double right_lost, Spot from, const Spot *closes, int level) {
  const int n = p.size();
  vector<int> knots(n);
  iota(knots.begin(), knots.end(), 0);
  Fit best = fit(p, knots, left_lost, right_lost, from, closes, level);
  if (n <= 24) return best;
  const double fine = sqrt(BIT * 10 / (max((left_lost + right_lost) / 2, 1e-14) * unit_km2(from.y)) / 5);
  for (double most : {1.6 * fine, 6.4 * fine}) {
    vector<char> keep(n);
    keep[0] = keep[n - 1] = 1;
    if (closes) keep[n / 2] = keep[n / 4] = keep[3 * n / 4] = 1, thin(p, 0, n / 4, most, keep), thin(p, n / 4, n / 2, most, keep), thin(p, n / 2, 3 * n / 4, most, keep), thin(p, 3 * n / 4, n - 1, most, keep);
    else thin(p, 0, n - 1, most, keep);
    knots = {0};
    auto far = [&](int i) { Spot a = p[knots.back()], b = p[i]; return max(abs(a.x - b.x), abs(a.y - b.y)) > 6000; };
    for (int i = 1; i < n; i++) {
      if (far(i) && knots.back() != i - 1) knots.push_back(i - 1);
      if (keep[i]) knots.push_back(i);
    }
    Fit coarse = fit(p, knots, left_lost, right_lost, from, closes, level);
    if (coarse.cost < best.cost) best = coarse;
  }
  return best;
}

vector<Spot> shape(const Piece &c, double lost) {
  vector<Spot> p(points.begin() + c.first, points.begin() + c.first + c.count);
  // First drop points far finer than the final path could use. A point is worth its bits when it saves about this area.
  static const double THIN = option("THIN", 0.4);
  double most = THIN * sqrt(BIT * 10 / (max(lost, 1e-14) * unit_km2(p[0].y)) / 5);
  if (p.size() > 6 && most > 0.8) {
    vector<char> keep(p.size());
    int n = p.size();
    keep[0] = keep[n - 1] = 1;
    if (c.from < 0) keep[n / 2] = keep[n / 4] = keep[3 * n / 4] = 1, thin(p, 0, n / 4, most, keep), thin(p, n / 4, n / 2, most, keep), thin(p, n / 2, 3 * n / 4, most, keep), thin(p, 3 * n / 4, n - 1, most, keep);
    else thin(p, 0, n - 1, most, keep);
    int k = 0;
    for (int i = 0; i < n; i++) if (keep[i]) p[k++] = p[i];
    p.resize(k);
  }
  // The reader keeps 16 bits of each coordinate, so no segment may be long, however straight the border.
  vector<Spot> out = {p[0]};
  for (size_t i = 1; i < p.size(); i++) {
    Spot a = p[i - 1], b = p[i];
    int parts = 1 + max(abs(b.x - a.x), abs(b.y - a.y)) / 6000;
    for (int j = 1; j <= parts; j++) out.push_back({a.x + int(i64(b.x - a.x) * j / parts), a.y + int(i64(b.y - a.y) * j / parts)});
  }
  return out;
}

// Where the writer can start a connected part: ROOT leaves out the last bits.
Spot rooted(Spot s) { return {s.x >> ROOT << ROOT, s.y >> ROOT << ROOT}; }

struct Priced { float cost = 1e30, by_level[8] = {1e30, 1e30, 1e30, 1e30, 1e30, 1e30, 1e30, 1e30}; };
vector<Priced> price(const vector<int> &label_of_face) {
  vector<Priced> out(pieces.size());
  parallel(pieces.size(), [&](size_t i) {
    const Piece &c = pieces[i];
    int l = label_of_face[c.left], r = label_of_face[c.right];
    if (l == r) { out[i].cost = 0; return; }
    double a = loss(l, r) * c.left_more, b = loss(r, l) * c.right_more;
    auto p = shape(c, (a + b) / 2);
    Spot root = rooted(p[0]);
    int guess = clamp(int(lround(log2(max(1.0, 0.12 * sqrt(BIT * 10 / (max((a + b) / 2, 1e-14) * unit_km2(p[0].y))))))), 0, 7);
    Fit best;
    auto attempt = [&](int q) {
      if (q < 0 || q > 7) return false;
      Spot s = step(q, p[0].y), from = {(p[0].x >> s.x) << s.x, (p[0].y >> s.y) << s.y};
      Fit f = fit(p, a, b, c.from < 0 ? root : from, c.from < 0 ? &root : nullptr, q);
      out[i].by_level[q] = f.cost;
      if (f.cost < best.cost) { best = f; return true; }
      return false;
    };
    attempt(guess);
    bool up = false;
    for (int q = guess + 1; attempt(q); q++) up = true;
    if (!up) for (int q = guess - 1; attempt(q); q--) {}
    out[i].cost = CHAIN * (best.cost + (c.from < 0 ? 24 : 5) * BIT);
  });
  return out;
}

// Gives away faces that cost more bits than they are worth, smallest first.
struct Shared {
  double cost = 0, km = 0;
  void operator+=(Shared s) { cost += s.cost, km += s.km; }
};
double length_km(const Piece &c) {
  double km = 0;
  for (int i = c.first; i + 1 < c.first + c.count; i++) {
    Spot a = points[i], b = points[i + 1];
    km += 0.0556 * hypot((b.x - a.x) * cos((a.y / 2000.0 - 90) * M_PI / 180), b.y - a.y);
  }
  return km;
}

void merge(vector<int> &label) {
  static const double DRY = option("DRY", 1e9);
  auto priced = price(label);
  size_t n = label.size();
  vector<unordered_map<int, Shared>> beside(n);
  for (size_t i = 0; i < pieces.size(); i++) {
    auto &c = pieces[i];
    if (Shared s{priced[i].cost, length_km(c)}; c.left != c.right) beside[c.left][c.right] += s, beside[c.right][c.left] += s;
  }
  vector<int> up(n), faces(label_code.size());
  iota(up.begin(), up.end(), 0);
  auto find = [&](int a) { while (up[a] != a) a = up[a] = up[up[a]]; return a; };
  vector<double> area(face_area.begin(), face_area.end());
  // What each face would lose as another label is about its own content, which a merged face carries along.
  vector<vector<pair<int, float>>> content(n);
  for (size_t f = 0; f < n; f++) content[f] = {{face_label[f], face_area[f] * face_more[f]}}, faces[label[f]]++;
  unordered_map<int, int> rural;
  for (size_t l = 1; l < label_code.size(); l++) if (!town_of(l)) rural[pair_of(l)] = l;
  auto total = [&](int f, int g) { double s = 0; for (auto [l, a] : content[f]) s += a * loss(l, g); return s; };
  auto join = [&](int a, int b) {  // both have the same label
    if (beside[a].size() < beside[b].size()) swap(a, b);
    up[b] = a;
    beside[a].erase(b);
    for (auto [h, w] : beside[b]) if (h != a) beside[a][h] += w, beside[h].erase(b), beside[h][a] += w;
    unordered_map<int, Shared>().swap(beside[b]);
    for (auto &c : content[b]) {
      auto it = find_if(content[a].begin(), content[a].end(), [&](auto &d) { return d.first == c.first; });
      if (it == content[a].end()) content[a].push_back(c);
      else it->second += c.second;
    }
    vector<pair<int, float>>().swap(content[b]);
    area[a] += area[b], faces[label[a]]--;
    return a;
  };
  for (int pass = 0; pass < 6; pass++) {
    vector<pair<double, int>> order;
    for (size_t f = 0; f < n; f++) if (up[f] == int(f) && label[f] != 0) {
      double w = 0;
      for (auto [l, a] : content[f]) w += a * worth[l];
      order.push_back({w, f});
    }
    for (size_t f = 0; f < n; f++) if (up[f] == int(f) && label[f] == 0 && area[f] < 1e6) order.push_back({face_area[f] * SEA_WORTH, f});
    sort(order.begin(), order.end());
    int changed = 0;
    for (auto [w, f] : order) {
      if (up[f] != f) continue;
      map<int, Shared> saved;
      double land = 0;
      for (auto [h, s] : beside[f]) { saved[label[h]] += s; if (label[h]) land += s.km; }
      int was = label[f];
      if (town_of(was)) saved[rural[pair_of(was)]] += {};
      // A gap between two areas that is long and thin, such as 1 km by 100, looks like a fault once its sides are redrawn
      // apart. It goes to one of its sides, even at the price of a few bits, and never to an area that touches its end.
      const bool thin = area[f] < 0.01 * land * land;
      double now = total(f, was), best = thin ? 50 * BIT : 0, name = town_of(was) && faces[was] == 1 ? NAME_BITS * BIT : 0;
      int to = -1;
      for (auto [g, s] : saved) if (g != was) {
        double change = total(f, g) - now - s.cost - name;
        if (town_of(g) && !faces[g]) continue;
        if (s.km < (thin ? 0.4 : town_of(g) ? 0.2 : 0) * land) continue;
        // The sea is cheapest for an empty municipality on a ragged coast. One after the other, all the Highlands would go, and
        // then Lewis, as an island.
        if (!g && area[f] > (land > 0 ? DRY : 10 * DRY)) continue;
        if (change < best) best = change, to = g;
      }
      if (to < 0) continue;
      changed++;
      faces[was]--, faces[to]++, label[f] = to;
      vector<int> same;
      for (auto [h, c] : beside[f]) if (label[h] == to) same.push_back(h);
      int a = f;
      for (int h : same) a = join(a, h);
    }
    fprintf(stderr, "  pass %d: %zu faces, %d changed\n", pass, order.size(), changed);
    if (changed < 50) break;
  }
  for (size_t f = 0; f < n; f++) label[f] = label[find(f)];
}

// Drops borders between equal labels and joins the chains that met there.
vector<int> half_at;  // by junction * 4 + side
void rebuild(vector<int> &label) {
  half_at.assign(spots.size() * 4, -1);
  vector<Piece> kept;
  for (auto c : pieces) if (label[c.left] != label[c.right]) kept.push_back(c);
  for (size_t i = 0; i < kept.size(); i++) if (kept[i].from >= 0) half_at[kept[i].from] = 2 * i, half_at[kept[i].to] = 2 * i + 1;
  auto degree = [&](int j) { int d = 0; for (int s = 0; s < 4; s++) d += half_at[4 * j + s] >= 0; return d; };
  vector<char> done(kept.size());
  vector<Piece> out;
  vector<Spot> drawn;
  auto follow = [&](int half, bool loop) {
    Piece n{};
    n.first = drawn.size();
    const Piece &c0 = kept[half / 2];
    n.left = label[half & 1 ? c0.right : c0.left], n.right = label[half & 1 ? c0.left : c0.right];
    n.left_more = n.right_more = 1;
    n.from = half & 1 ? c0.to : c0.from, n.to = -1;
    for (int h = half;;) {
      const Piece &c = kept[h / 2];
      done[h / 2] = 1;
      n.left_more = max(n.left_more, h & 1 ? c.right_more : c.left_more), n.right_more = max(n.right_more, h & 1 ? c.left_more : c.right_more);
      for (int i = 0; i < c.count; i++) {
        Spot s = points[c.first + (h & 1 ? c.count - 1 - i : i)];
        if (i || h == half) drawn.push_back(s);
      }
      int end = h & 1 ? c.from : c.to;
      if (end < 0) break;
      if (degree(end / 4) != 2) { n.to = end; break; }
      int next = -1;
      for (int s = 0; s < 4; s++) if (int o = half_at[end / 4 * 4 + s]; o >= 0 && end % 4 != s) next = o;
      if (next == half) break;
      h = next;
    }
    if (loop) {
      // Start loops where the writer's coarse grid of starting points is closest to the outline. Small islands and
      // the Vatican would be pulled out of shape otherwise. A corner is worth a little more than a point between two.
      n.from = n.to = -1;
      vector<Spot> p(drawn.begin() + n.first, drawn.end() - 1);
      double nearest = 1e30;
      size_t start = 0;
      Spot first = p[0];
      for (size_t i = 0; i < p.size(); i++) {
        Spot a = p[i], b = p[(i + 1) % p.size()];
        int steps = p.size() > 400 ? 1 : max(1, max(abs(b.x - a.x), abs(b.y - a.y)));
        for (int k = 0; k < steps; k++) {
          Spot s = {a.x + int(i64(b.x - a.x) * k / steps), a.y + int(i64(b.y - a.y) * k / steps)}, r = rooted(s);
          if (double off = hypot(s.x - r.x, s.y - r.y) + (k > 0); off < nearest) nearest = off, start = i, first = s;
        }
      }
      bool between = first.x != p[start].x || first.y != p[start].y;
      rotate(p.begin(), p.begin() + start, p.end());
      if (between) p.push_back(p[0]), p[0] = first;  // the corner before it now comes last
      drawn.resize(n.first);
      drawn.insert(drawn.end(), p.begin(), p.end()), drawn.push_back(p[0]);
    }
    n.count = drawn.size() - n.first;
    out.push_back(n);
  };
  for (size_t i = 0; i < kept.size(); i++)
    for (int s = 0; s < 2; s++)
      if (int e = s ? kept[i].to : kept[i].from; !done[i] && e >= 0 && degree(e / 4) > 2) follow(2 * i + s, false);
  for (size_t i = 0; i < kept.size(); i++) if (!done[i]) follow(2 * i, true);
  half_at.assign(spots.size() * 4, -1);
  for (size_t i = 0; i < out.size(); i++) if (out[i].from >= 0) half_at[out[i].from] = 2 * i, half_at[out[i].to] = 2 * i + 1;
  pieces.swap(out), points.swap(drawn);
}

// Connected land of one country, if it's under 3,000 km2 and somebody lives there: islands, exclaves and small countries.
// A town's worth is spread evenly over its land, so without this an islet with a village would hardly count.
struct Patch { double area = 0; bool abroad = false, settled = false; Spot low = {WIDE, TALL}, high = {0, 0}; vector<int> edge; };
vector<int> patch_of;  // by face, or -1
vector<Patch> patches;
void find_small(const vector<int> &labels) {
  const int n = face_area.size();
  vector<int> up(n);
  iota(up.begin(), up.end(), 0);
  auto find = [&](int a) { while (up[a] != a) a = up[a] = up[up[a]]; return a; };
  auto land = [&](int f) { return label_code[labels[f]] != 0; };
  for (auto &c : pieces) if (land(c.left) && land(c.right) && country[labels[c.left]] == country[labels[c.right]]) up[find(c.left)] = find(c.right);
  vector<double> area(n);
  for (int f = 0; f < n; f++) area[find(f)] += face_area[f];
  vector<int> number(n, -1);
  patch_of.assign(n, -1);
  for (int f = 0; f < n; f++) if (int root = find(f); land(f) && area[root] < 3000) {
    if (number[root] < 0) number[root] = patches.size(), patches.emplace_back().area = area[root];
    patch_of[f] = number[root];
  }
  unordered_map<int, vector<int>> squares;
  for (size_t i = 0; i < pieces.size(); i++) {
    auto &c = pieces[i];
    int a = patch_of[c.left], b = patch_of[c.right];
    if (a == b) continue;
    bool border = land(c.left) && land(c.right);
    for (int side : {a, b}) if (side >= 0) {
      Patch &p = patches[side];
      p.edge.push_back(i), p.abroad |= border;
      for (int k = 0; k < c.count; k++) { Spot s = points[c.first + k]; p.low = {min(p.low.x, s.x), min(p.low.y, s.y)}, p.high = {max(p.high.x, s.x), max(p.high.y, s.y)}; }
    }
  }
  for (size_t i = 0; i < patches.size(); i++)
    for (int y = patches[i].low.y / 500; y <= patches[i].high.y / 500; y++)
      for (int x = patches[i].low.x / 500; x <= patches[i].high.x / 500; x++) squares[y * 1441 + x].push_back(i);
  auto peopled = load<double>(FROM + "peopled.f64");
  for (size_t i = 0; i < peopled.size(); i += 3) {
    double x = (peopled[i + 1] + 180) * 2000, y = (peopled[i] + 90) * 2000;
    auto near = squares.find(int(y / 500) * 1441 + int(x / 500));
    if (near == squares.end()) continue;
    for (int k : near->second) {
      Patch &p = patches[k];
      // An exclave may hold a village whose people nobody counted. An island like that is left alone.
      if (p.settled || (!p.abroad && peopled[i + 2] == 0) || x < p.low.x || x > p.high.x || y < p.low.y || y > p.high.y) continue;
      bool in = false;
      for (int e : p.edge) for (int j = pieces[e].first; j + 1 < pieces[e].first + pieces[e].count; j++) {
        Spot a = points[j], b = points[j + 1];
        if ((a.y > y) != (b.y > y) && x < a.x + double(b.x - a.x) * (y - a.y) / (b.y - a.y)) in = !in;
      }
      p.settled = in;
    }
  }
}

struct Writer : Net<true>::Source {
  Net<true> *net;
  vector<Priced> priced;
  Fit last;
  double coordinates = 0;
  long drawn = 0;
  u32 left(u32 h) override { return h & 1 ? pieces[h / 2].right : pieces[h / 2].left; }
  u32 right(u32 h) { return left(h ^ 1); }
  u32 twin(u32 h) override { return h ^ 1; }
  int root(int &, u32 *, u32 *, Spot &) override { return 0; }
  vector<char> met = vector<char>(spots.size());
  bool ends(u32 h, u32 *halves, int &degree) override {
    const Piece &c = pieces[h / 2];
    int end = h & 1 ? c.from : c.to;
    if (end < 0 || met[end / 4]) return false;
    met[end / 4] = 1;
    int side = end % 4, d = 0;
    for (int k = 1; k < 4; k++) if (int o = half_at[end / 4 * 4 + (side + k) % 4]; o >= 0) halves[d++] = o;
    degree = d + 1;
    return true;
  }
  void chain(u32 h, const Prob *levels, Spot from, const Spot *closes, int &level, Spot *&path, int &count) override {
    const Piece &c = pieces[h / 2];
    double a = loss(c.left, c.right) * c.left_more, b = loss(c.right, c.left) * c.right_more;
    auto p = shape(c, (a + b) / 2);
    if (h & 1) reverse(p.begin(), p.end()), swap(a, b);
    double least_cost = 1e30;
    for (int q = 0; q < 8; q++) {
      double cost = priced[h / 2].by_level[q];
      for (int k = 2, node = 1; k >= 0; k--) {
        const Prob &p = levels[node];
        double one = (double(p.fast) + p.slow) / 131072;
        int bit = q >> k & 1;
        cost -= BIT * log2(bit ? one : 1 - one), node = node << 1 | bit;
      }
      if (cost < least_cost) least_cost = cost, level = q;
    }
    last = fit(p, a, b, from, closes, level);
    path = last.path.data(), count = last.path.size();
    drawn += count - (closes != nullptr), coordinates += last.bits;
  }
  Label describe(u32 l) override { return {pair_of(l), town_of(l) ? TOWN : RURAL, 8}; }
  int country(int pair) override { return country_of_pair[pair]; }
};

int main(int argc, char **argv) {
  BIT = atof(argv[1]);
  string out = argv[2];
  auto began = chrono::steady_clock::now();
  auto lap = [&](const char *what) { fprintf(stderr, "%6.1f s  %s\n", chrono::duration<double>(chrono::steady_clock::now() - began).count(), what); };
  BETA = option("BETA", 0.2), CHAIN = option("CHAIN", 1), SEA_WORTH = option("SEA", 0.3) * BETA / LAND, NAME_BITS = option("NAME", 40), ROOT = option("ROOT", 3);
  string cell = argc > 3 ? argv[3] : "2", in = FROM + "plan" + cell + "/", graph = FROM + "graph" + cell + "_";
  label_code = load<u32>(in + "labels.u32"), mass = load<float>(in + "mass.f32"), km2 = load<float>(in + "km2.f32"), country = load<int>(in + "country.i32");
  auto labels = load<int>(in + "face_label.i32");
  face_area = load<float>(graph + "face_area.f32");
  auto raw = load<Spot>(graph + "points.i32");
  spots = load<Spot>(graph + "junctions.i32");
  auto chains = load<int>(graph + "chains.i32");
  for (size_t i = 0; i < chains.size(); i += 6) {
    Piece c = {chains[i], chains[i + 1], chains[i + 2], chains[i + 3], int(points.size()), 0};
    for (int k = 0; k < chains[i + 5]; k++) {
      points.push_back(raw[chains[i + 4] + k]);
    }
    c.count = points.size() - c.first;
    pieces.push_back(c);
  }
  vector<Spot>().swap(raw);
  find_small(labels);
  // Every region needs a label for "in no town".
  map<int, int> rural;
  int pairs = 0;
  for (size_t l = 0; l < label_code.size(); l++) { pairs = max(pairs, pair_of(l) + 1); if (l && !town_of(l)) rural[pair_of(l)] = l; }
  for (size_t l = 1, n = label_code.size(); l < n; l++) if (!rural.count(pair_of(l))) {
    rural[pair_of(l)] = label_code.size();
    label_code.push_back(pair_of(l) << 18), mass.push_back(0), km2.push_back(0), country.push_back(country[l]);
  }
  region_known.assign(pairs, 1), country_of_pair.assign(pairs, 0);
  auto known = load<int>(in + "region_known.i32");
  for (int i = 0; i < pairs; i++) region_known[i] = known[i];
  for (size_t l = 1; l < label_code.size(); l++) country_of_pair[pair_of(l)] = country[l];
  worth.assign(label_code.size(), 0);
  auto country_names = lines(in + "countries.txt");
  int antarctica = find(country_names.begin(), country_names.end(), "AQ") - country_names.begin();
  for (size_t l = 1; l < worth.size(); l++) worth[l] = (km2[l] > 0 ? mass[l] / km2[l] : 0) + BETA / LAND * (country[l] == antarctica ? 0.02 : 1);
  // People outside every town area still live in a region and a country. They count for less, as the benchmark skips them.
  auto uncovered = load<double>(in + "uncovered.f64");
  double elsewhere = option("ELSEWHERE", 0.3);
  for (size_t i = 0; i < uncovered.size(); i += 2)
    if (int l = rural[pair_of(int(uncovered[i]))]; l && km2[l] > 0) worth[l] += elsewhere * uncovered[i + 1] / km2[l];
  // A country under 1,000 km2 is worth SMALL in all, however few live there, so that the Vatican isn't given to Italy.
  auto extra = load<float>(in + "extra.f32");
  double added = option("EXTRA", 0.3), small = option("SMALL", 5e-6), island = option("ISLAND", 3e-7), exclave = option("EXCLAVE", 2e-6);
  named.assign(label_code.size(), 1);
  for (size_t l = 1; l < extra.size(); l++) if (town_of(l) && (extra[l] > 0 || mass[l] == 0)) named[l] = option("NAMED", 1);
  map<int, double> land;
  for (size_t l = 1; l < km2.size(); l++) land[country[l]] += km2[l];
  for (size_t l = 1; l < worth.size(); l++) {
    if (l < extra.size() && km2[l] > 0) worth[l] += added * extra[l] / km2[l];
    if (double all = land[country[l]]; all > 0 && all < 1000) worth[l] += small / all;
  }
  face_label = labels;
  face_more.assign(face_area.size(), 1);
  int islands = 0, abroad = 0;
  for (auto &p : patches) if (p.settled) p.abroad ? abroad++ : islands++;
  for (size_t f = 0; f < face_area.size(); f++) if (int k = patch_of[f]; k >= 0 && patches[k].settled) {
    const Patch &p = patches[k];
    face_more[f] += (p.abroad ? exclave : island) / (worth[labels[f]] * max(p.area, 0.05));
  }
  fprintf(stderr, "%d islands under 3,000 km2 with people, %d patches of a country behind a border\n", islands, abroad);
  for (auto &c : pieces) c.left_more = face_more[c.left], c.right_more = face_more[c.right];
  lap("loaded");
  merge(labels);
  lap("merged");
  rebuild(labels);
  // Pieces now carry labels instead of faces.
  fprintf(stderr, "%zu chains left\n", pieces.size());
  vector<int> self(label_code.size());
  iota(self.begin(), self.end(), 0);

  Net<true> net{};
  Writer writer;
  writer.net = &net;
  writer.priced = price(self);
  lap("priced");
  net.root_shift = ROOT;
  net.setup(1 << 19, 1 << 14, 12'000'000, pieces.size(), 1 << 22, 1 << 22);
  net.source = &writer;
  vector<int> id(label_code.size(), -1), region_id(pairs, -1), country_id(1000, -1), region_order(1 << 14);
  vector<u32> order(1 << 19);
  id[0] = 0;
  net.id_of = id.data(), net.region_id = region_id.data(), net.country_id = country_id.data(), net.label_order = order.data(), net.region_order = region_order.data();
  vector<uint8_t> bytes(40'000'000);
  net.coder.begin(bytes.data(), bytes.data() + bytes.size());

  // Connected parts, the large ones first, then in order along a curve that keeps neighbours together.
  vector<int> up(spots.size());
  iota(up.begin(), up.end(), 0);
  auto find = [&](int a) { while (up[a] != a) a = up[a] = up[up[a]]; return a; };
  for (auto &c : pieces) if (c.from >= 0) up[find(c.from / 4)] = find(c.to / 4);
  map<int, pair<int, int>> parts;  // root junction -> chains, any half-edge
  struct Part { int size; u32 half; u32 key; };
  vector<Part> all;
  for (size_t i = 0; i < pieces.size(); i++) {
    auto &c = pieces[i];
    if (c.from < 0) all.push_back({1, u32(2 * i), along(points[c.first])});
    else { auto &p = parts[find(c.from / 4)]; p.first++, p.second = 2 * i; }
  }
  for (auto &[j, p] : parts) all.push_back({p.first, u32(p.second), along(points[pieces[p.second / 2].first])});
  sort(all.begin(), all.end(), [](const Part &a, const Part &b) { return (a.size > 100) != (b.size > 100) ? a.size > 100 : a.key < b.key; });
  net.coder.raw(20, all.size());
  for (auto &part : all) {
    auto &c = pieces[part.half / 2];
    u32 halves[4], real[4];
    int degree = 0;
    Spot at = points[c.first];
    if (c.from < 0) halves[0] = part.half, halves[1] = part.half + 1, degree = 2;
    else {
      for (int s = 0; s < 4; s++) if (int h = half_at[c.from / 4 * 4 + s]; h >= 0) halves[degree++] = h;
      writer.met[c.from / 4] = 1;
    }
    int start = 0, score = -1;
    for (int i = 0; i < degree; i++) {
      u32 r = writer.right(halves[i]);
      int s = id[r] == int(net.last_outer) ? 3 : r == 0 ? 2 : id[r] >= 0 ? 1 : 0;
      if (s > score) score = s, start = i;
    }
    rotate(halves, halves + start, halves + degree);
    for (int i = 0; i < degree; i++) real[i] = writer.right(halves[i]);
    net.component(degree, real, halves, at);
  }
  net.coder.finish();
  size_t written = net.coder.bytes - bytes.data();
  int towns = 0;
  for (int l = 1; l < net.label_count; l++) towns += net.labels[l].kind == TOWN;
  lap("written");

  Net<false> read{};
  read.root_shift = net.root_shift;
  read.setup(1 << 19, 1 << 14, 12'000'000, pieces.size(), 1 << 22, 1 << 22);
  read.coder.begin(bytes.data(), bytes.data() + written);
  for (int n = read.coder.raw(20, 0); n--;) read.component(0, nullptr, nullptr, {});
  lap("read");
  if (read.points != net.points || read.chain_count != net.chain_count || read.label_count != net.label_count) { fprintf(stderr, "round trip failed\n"); return 1; }
  read.chains[read.chain_count].first = read.points;
  Map where{read.xs, read.ys, read.chains, read.chain_count};
  where.build();
  lap("indexed");
  fprintf(stderr, "%u points, %d parts, %.2f bits a point priced, %u index entries\n", read.points, int(all.size()), writer.coordinates / writer.drawn, where.starts[ACROSS * UP]);
  printf("%zu KB borders, %d towns, %d labels, %d regions, %u chains, %ld drawn points, %.2f bits a point\n", written / 1000, towns, net.label_count, net.region_count, net.chain_count, writer.drawn, written * 8.0 / writer.drawn);
  double headline = 0, option_shore = option("SHORE", 36);
  for (string set : {"people", "land", "town_border", "region_border"}) {
    auto t = load<double>(in + set + ".f64");
    double right[3] = {}, judged[3] = {};
    for (size_t i = 0; i < t.size(); i += 4) {
      int truth = t[i + 2];
      u32 got = where.at(t[i], t[i + 1], option_shore);
      u32 g = got ? order[got] : 0;
      judged[0]++, right[0] += g && country[g] == country[truth];
      if (region_known[pair_of(truth)]) judged[1]++, right[1] += g && pair_of(g) == pair_of(truth);
      if (town_of(truth)) judged[2]++, right[2] += g && town_of(g) == town_of(truth);
    }
    printf("  %-14s country %.2f  region %.2f  town %.2f\n", set.c_str(), 100 * right[0] / judged[0], 100 * right[1] / judged[1], 100 * right[2] / judged[2]);
    if (set == "people") headline = (right[0] / judged[0] + right[1] / judged[1] + right[2] / judged[2]) * 100 / 3;
  }
  printf("  headline %.2f\n", headline);

  auto names = lines(in + "names.txt"), region_names = lines(in + "regions.txt");
  auto facts = load<double>(in + "towns.f64");
  vector<int> country_order(net.country_count);
  for (int r = 0; r < net.region_count; r++) country_order[net.country_of[r]] = country_of_pair[region_order[r]];
  // Cities in no town area, and those whose centre this very map names after something smaller.
  struct City { string name; const double *facts; bool middle; };
  auto spot = [](const double *f) { return Spot{int(lround((f[1] + 180) * 2000)), int(lround((f[0] + 90) * 2000))}; };
  auto loose_names = lines(FROM + "loose.txt"), city_names = lines("work/cities.txt");
  auto loose_facts = load<double>(FROM + "loose.f64"), city_facts = load<double>("work/cities.f64"), settled = load<double>("work/settled" + cell + ".f64");
  vector<City> loose;
  set<pair<double, double>> taken;
  for (size_t i = 0; i < loose_facts.size() / 3 && loose_facts[3 * i + 2] >= option("LOOSE", 50000); i++)
    loose.push_back({loose_names[i], &loose_facts[3 * i], false}), taken.insert({loose_facts[3 * i], loose_facts[3 * i + 1]});
  Loose measure;
  measure.people_step = option("PEOPLE", 2);
  auto away = [](const double *a, const double *b) { return hypot(a[0] - b[0], (a[1] - b[1]) * cos(a[0] * M_PI / 180)) * 2000; };
  auto steps = [&](double people) { return int(lround(measure.people_step * log2(people + 1))); };
  // A district in the inner half of a larger city's middle isn't what people call the place, so it gets no circle.
  vector<pair<const double *, int>> named_so_far;  // and the region
  auto within = [&](const double *f, int region) {
    for (auto [c, in] : named_so_far) if (in == region && c[3] > 1.5 * f[3] && fabs(c[0] - f[0]) < 0.03 && away(c, f) < 0.5 * measure.core(steps(c[2]))) return true;
    return false;
  };
  const double least = option("MIDDLE", 15000), distant = option("FAR", 15000);
  int middles = 0, far = 0, bare = 0, larger = 0;
  for (size_t i = 0; i < city_facts.size() / 4; i++) {
    const double *f = &city_facts[4 * i];
    if (f[2] < least) continue;
    u32 got = where.at(f[0], f[1], option_shore);
    if (!got || taken.count({f[0], f[1]})) continue;
    int t = town_of(order[got]), region = pair_of(order[got]);
    if (t && names[t - 1] == city_names[i]) { named_so_far.push_back({f, region}); continue; }
    // The area of a larger town still gives way beyond all that is built up around that town: Laiwu is 60 km from Jinan.
    const bool smaller = t && settled[t - 1] >= f[3];
    if (smaller) {
      const double *town = &facts[3 * (t - 1)];
      if (f[2] < distant || away(town, f) < measure.reach(steps(town[2]))) { larger++; continue; }
    }
    if (within(f, region)) continue;
    loose.push_back({city_names[i], f, t > 0}), taken.insert({f[0], f[1]}), named_so_far.push_back({f, region});
    (smaller ? far : t ? middles : bare)++;
  }
  printf("  %d cities whose middle wins over an area, %d far from the larger town whose area they are in, %d more in no area, %d left to a larger town\n", middles, far, bare, larger);
  sort(loose.begin(), loose.end(), [&](auto &a, auto &b) { return along(spot(a.facts)) < along(spot(b.facts)); });
  auto town_name = [&](int l) { return (l < net.label_count ? names[town_of(order[l]) - 1] : loose[l - net.label_count].name).c_str(); };
  int people_step = option("PEOPLE", 2);
  Towns<true> towns_out{};
  static Census census;
  auto counted = [&](const char *name) { towns_out.used += strlen(name) + 1, census.add(name); };
  for (int l = 1; l < net.label_count; l++) if (net.labels[l].kind == TOWN) counted(town_name(l));
  for (size_t i = 0; i < loose.size(); i++) counted(town_name(net.label_count + i));
  for (int r = 0; r < net.region_count; r++) counted(region_names[region_order[r]].c_str());
  for (int c : country_order) counted(country_names[c].c_str());
  uint16_t alphabet[1024];
  towns_out.letter_count = census.order(alphabet), towns_out.alphabet = alphabet;
  uint8_t *after = bytes.data() + written;
  towns_out.coder.begin(after, bytes.data() + bytes.size());
  net.chains[net.chain_count].first = net.points;
  int centre_step = option("CENTRE", 30);
  vector<char> plain;
  if (option("PLAIN", 0)) {
    auto keep = [&](const char *name) { plain.insert(plain.end(), name, name + strlen(name) + 1); };
    for (int c : country_order) keep(country_names[c].c_str());
    for (int r = 0; r < net.region_count; r++) keep(region_names[region_order[r]].c_str());
    for (int l = 1; l < net.label_count + int(loose.size()); l++) if (l >= net.label_count || net.labels[l].kind == TOWN) keep(town_name(l));
    save(out + "/names.bin", plain);
  } else remove((out + "/names.bin").c_str());
  towns_out.code(net, centre_step, loose.size(), plain.empty() ? nullptr : plain.data(),
    [&](int kind, int i) { return kind == 0 ? town_name(i) : kind == 1 ? region_names[region_order[i]].c_str() : country_names[country_order[i]].c_str(); },
    [&](int l) {
      const double *f = l < net.label_count ? &facts[3 * (town_of(order[l]) - 1)] : loose[l - net.label_count].facts;
      return Town{l >= net.label_count && loose[l - net.label_count].middle, min(63, int(lround(people_step * log2(f[2] + 1)))), spot(f).x, spot(f).y};
    },
    [&](int x, int y) { return net.labels[where.beside(x, y)].region; });
  vector<u32> named;
  for (int l = 0; l < net.label_count; l++) named.push_back(l ? label_code[order[l]] : 0);
  towns_out.coder.finish();
  Head head = {u32(written), net.points, net.chain_count, u32(net.label_count), u32(net.region_count), net.slot_count, net.deepest, u32(option("SHORE", 36)), u32(people_step), u32(centre_step), u32(net.root_shift), u32(loose.size())};
  vector<uint8_t> file((uint8_t *)&head, (uint8_t *)(&head + 1));
  file.insert(file.end(), bytes.data(), towns_out.coder.bytes);
  save(out + "/map.bin", file);
  printf("  %zu KB towns, %zu KB in all\n", (towns_out.coder.bytes - after) / 1000, file.size() / 1000);
  save(out + "/labels.u32", named);
  lap("done");
}
