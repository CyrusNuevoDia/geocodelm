// clang++ -O3 -std=c++20 build/trace.cpp -o work/trace && work/trace <1 or 2> work/raster2 work/graph2_
//
// Turns the label raster into a planar graph: faces (connected areas of one label), junctions where three or more meet,
// and the chains of points between them. Points are midpoints of cell edges, so a diagonal border comes
// out straight instead of as stairs.
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <vector>
using namespace std;
typedef uint32_t u32;
const int SIDE = 8;
int CELL, W, H, BW;  // units of 1/2000 degree in a cell, cells across and up, blocks across
const u32 NONE = ~0u;

template <class T> vector<T> load(string path) {
  FILE *f = fopen(path.c_str(), "rb");
  if (!f) { perror(path.c_str()); exit(1); }
  uint8_t head[10];
  fread(head, 1, 10, f);
  long at = 10 + head[8] + 256 * head[9];
  fseek(f, 0, SEEK_END);
  vector<T> out((ftell(f) - at) / sizeof(T));
  fseek(f, at, SEEK_SET);
  fread(out.data(), sizeof(T), out.size(), f);
  fclose(f);
  return out;
}
template <class T> void save(string path, const vector<T> &v) {
  FILE *f = fopen(path.c_str(), "wb");
  fwrite(v.data(), sizeof(T), v.size(), f);
  fclose(f);
}

struct Run { int x; u32 id; };
vector<u32> parent, label;
vector<double> area;
u32 find(u32 a) {
  while (parent[a] != a) a = parent[a] = parent[parent[a]];
  return a;
}
// Links hold a node number, or JUNCTION | junction number.
const u32 JUNCTION = 1u << 31;
struct Node { int x, y; u32 link[2]; u32 low, high; bool across; };
struct Junction { int x, y; u32 link[4]; };  // links: east, north, west, south
vector<Node> nodes;
vector<Junction> junctions;

void attach(u32 node, u32 to) {
  Node &n = nodes[node];
  n.link[n.link[0] == NONE ? 0 : 1] = to;
}

struct Point { int x, y; };
// Tracing counts in half cells. With cells of one unit, midpoints fall between units and round towards even ones.
int unit(int half) { return CELL == 2 ? half : (half >> 1) + (half & half >> 1 & 1); }
Point units(Point p) { return {unit(p.x), unit(p.y)}; }
void simplify(const vector<Point> &p, int a, int b, double most, vector<char> &keep) {
  if (b - a < 2) return;
  double dx = p[b].x - p[a].x, dy = p[b].y - p[a].y, len = hypot(dx, dy), worst = -1;
  int at = a;
  for (int i = a + 1; i < b; i++) {
    double ex = p[i].x - p[a].x, ey = p[i].y - p[a].y;
    double d = len > 0 ? fabs(ex * dy - ey * dx) / len : hypot(ex, ey);
    if (d > worst) worst = d, at = i;
  }
  if (worst <= most) return;
  keep[at] = 1;
  simplify(p, a, at, most, keep);
  simplify(p, at, b, most, keep);
}

int main(int argc, char **argv) {
  CELL = atoi(argv[1]), W = 720000 / CELL, H = 360000 / CELL, BW = W / SIDE;
  string in = argv[2], out = argv[3];
  auto blocks = load<int64_t>(in + "/blocks.npy"), starts = load<int64_t>(in + "/runs.npy");
  auto cells = load<u32>(in + "/cells.npy"), run_labels = load<u32>(in + "/run_labels.npy");
  parent.reserve(200'000'000), label.reserve(200'000'000), nodes.reserve(200'000'000), area.reserve(200'000'000);
  auto fresh = [&](u32 l) { parent.push_back(parent.size()), label.push_back(l), area.push_back(0); return u32(parent.size() - 1); };
  fresh(0);  // run 0 is the sea around everything
  vector<Run> below = {{0, 0}}, row;
  vector<u32> up = {}, down;  // open vertical nodes, one per boundary of the row
  vector<pair<int, u32>> below_open, row_open;
  size_t bi = 0, ri = 0;
  for (int y = 0; y <= H; y++) {
    static vector<pair<int, u32>> spans[SIDE];
    if (y < H && y % SIDE == 0) {
      for (auto &s : spans) s.clear();
      int64_t from = int64_t(y / SIDE) * BW, to = from + BW;
      while ((bi < blocks.size() && blocks[bi] < to) || (ri < starts.size() && starts[ri] < to)) {
        bool block = ri >= starts.size() || starts[ri] >= to || (bi < blocks.size() && blocks[bi] < starts[ri]);
        int x = int((block ? blocks[bi] : starts[ri]) - from) * SIDE;
        for (int s = 0; s < SIDE; s++)
          if (block) for (int i = 0; i < SIDE; i++) spans[s].push_back({x + i, cells[bi * 64 + s * SIDE + i]});
          else spans[s].push_back({x, run_labels[ri]});
        block ? bi++ : ri++;
      }
    }
    // Row y, joined to the row below wherever the labels match.
    row.clear();
    double side = 0.0555975 * CELL, km2 = side * side * cos(((y + 0.5) * CELL / 2000 - 90) * M_PI / 180);
    row.push_back({-1, 0});
    if (y < H) {
      u32 last = 0;
      for (auto [x, l] : spans[y % SIDE]) {
        if (x == 0 || l != last) {
          if (l == 0 && x == 0) { last = 0; continue; }
          row.push_back({x, fresh(l)}), last = l;
        }
      }
      if (last != 0) row.push_back({W, fresh(0)});
      size_t j = 0;
      for (size_t i = 0; i < row.size(); i++) {
        int x0 = row[i].x, x1 = i + 1 < row.size() ? row[i + 1].x : W + 1;
        area[row[i].id] += double(min(x1, W) - max(x0, 0)) * km2;
        while (j + 1 < below.size() && below[j + 1].x <= x0) j++;
        for (size_t k = j; k < below.size() && below[k].x < x1; k++)
          if (label[below[k].id] == label[row[i].id]) {
            u32 a = find(below[k].id), b = find(row[i].id);
            if (a != b) { if (a < b) swap(a, b); area[b] += area[a], parent[a] = b; }
          }
      }
    }
    // Lattice row y: walk every boundary of either row.
    row_open.clear();
    size_t a = 1, b = 1, open = 0;
    u32 sw = 0, nw = 0, west = NONE;  // the node of the horizontal edge arriving from the west
    while (a < below.size() || b < row.size()) {
      int x = min(a < below.size() ? below[a].x : INT32_MAX, b < row.size() ? row[b].x : INT32_MAX);
      u32 se = sw, ne = nw;
      if (a < below.size() && below[a].x == x) se = below[a++].id;
      if (b < row.size() && row[b].x == x) ne = row[b++].id;
      int next = min(a < below.size() ? below[a].x : INT32_MAX, b < row.size() ? row[b].x : INT32_MAX);
      u32 lsw = label[sw], lse = label[se], lnw = label[nw], lne = label[ne];
      u32 south = NONE;
      if (lsw != lse) {
        while (below_open[open].first != x) { fprintf(stderr, "lost a vertical edge at %d %d\n", x, y); exit(1); }
        south = below_open[open++].second;
      }
      bool north = lnw != lne, east = lse != lne;
      int degree = (south != NONE) + (west != NONE) + north + east;
      if (degree) {
        u32 J = NONE;
        if (degree > 2) {
          J = JUNCTION | u32(junctions.size());
          junctions.push_back({2 * x, 2 * y, {NONE, NONE, west, south}});
          if (west != NONE) attach(west, J);
          if (south != NONE) attach(south, J);
        }
        u32 before = degree == 2 ? (south != NONE ? south : west) : NONE;
        if (degree == 2 && south != NONE && west != NONE) attach(south, west), attach(west, south);
        u32 en = NONE, nn = NONE;
        if (east) {
          en = nodes.size();
          nodes.push_back({2 * x + 1, 2 * y, {NONE, NONE}, se, ne, true});
          if (J != NONE) attach(en, J), junctions[J & ~JUNCTION].link[0] = en;
          else if (before != NONE) attach(en, before), attach(before, en);
          if (next - x > 1) {
            u32 far = nodes.size();
            nodes.push_back({2 * next - 1, 2 * y, {en, NONE}, se, ne, true});
            attach(en, far);
            west = far;
          } else west = en;
        } else west = NONE;
        if (north) {
          if (degree == 2 && south != NONE) {
            Node &n = nodes[south];
            // A straight vertical stretch keeps only its first and last midpoint.
            if (n.link[0] != NONE && !(n.link[0] & JUNCTION) && !nodes[n.link[0]].across && nodes[n.link[0]].x == n.x) {
              n.y = 2 * y + 1;
              nn = south;
            }
          }
          if (nn == NONE) {
            nn = nodes.size();
            nodes.push_back({2 * x, 2 * y + 1, {NONE, NONE}, nw, ne, false});
            if (J != NONE) attach(nn, J), junctions[J & ~JUNCTION].link[1] = nn;
            else if (before != NONE) attach(nn, before), attach(before, nn);
            else if (en != NONE) attach(nn, en), attach(en, nn);
          }
          row_open.push_back({x, nn});
        }
      } else west = NONE;
      sw = se, nw = ne;
    }
    below.swap(row), below_open.swap(row_open);
    if (y % 60000 == 0) fprintf(stderr, "row %d: %zu runs, %zu nodes, %zu junctions\n", y, parent.size(), nodes.size(), junctions.size());
  }

  // Number the faces, then follow every chain once.
  vector<u32> face(parent.size(), NONE);
  vector<u32> face_label;
  vector<float> face_area;
  for (u32 i = 0; i < parent.size(); i++)
    if (parent[i] == i) face[i] = face_label.size(), face_label.push_back(label[i]), face_area.push_back(area[i]);
  auto face_of = [&](u32 run) { return face[find(run)]; };
  vector<char> done(nodes.size());
  vector<Point> points;
  vector<int32_t> chains;  // left, right, from, to (junction * 4 + side it leaves by, or -1), first point, points
  auto follow = [&](u32 from, int side, u32 first, bool loop) {
    vector<Point> p;
    int arrival = 0;
    if (!loop) p.push_back({junctions[from].x, junctions[from].y});
    u32 before = loop ? nodes[first].link[0] : JUNCTION | from, at = first, end = NONE;
    Node &f = nodes[first];
    // Direction of travel through the first edge decides which side is left. North of an eastward edge is left.
    int ahead;
    if (!loop) ahead = f.across ? f.x - junctions[from].x : f.y - junctions[from].y;
    else { Node &n = nodes[f.link[1]]; ahead = f.across ? n.x - f.x : n.y - f.y; }
    u32 left, right;
    if (f.across) left = ahead > 0 ? f.high : f.low, right = ahead > 0 ? f.low : f.high;
    else left = ahead > 0 ? f.low : f.high, right = ahead > 0 ? f.high : f.low;
    while (true) {
      Node &n = nodes[at];
      done[at] = 1;
      p.push_back({n.x, n.y});
      u32 next = n.link[0] == before ? n.link[1] : n.link[0];
      before = at;
      if (next & JUNCTION) { end = next & ~JUNCTION; while (junctions[end].link[arrival] != at) arrival++; p.push_back({junctions[end].x, junctions[end].y}); break; }
      if (loop && next == first) { p.push_back(p[0]); break; }
      at = next;
    }
    vector<char> keep(p.size());
    keep[0] = keep[p.size() - 1] = 1;
    if (loop) keep[p.size() / 2] = 1, simplify(p, 0, p.size() / 2, 1.6 / CELL, keep), simplify(p, p.size() / 2, p.size() - 1, 1.6 / CELL, keep);
    else simplify(p, 0, p.size() - 1, 1.6 / CELL, keep);
    int start = points.size();
    for (size_t i = 0; i < p.size(); i++) if (keep[i]) points.push_back(units(p[i]));
    for (int v : {int(face_of(left)), int(face_of(right)), loop ? -1 : int(from * 4 + side), loop ? -1 : int(end * 4 + arrival), start, int(points.size()) - start}) chains.push_back(v);
  };
  for (u32 j = 0; j < junctions.size(); j++)
    for (int side = 0; side < 4; side++)
      if (u32 l = junctions[j].link[side]; l != NONE && !done[l]) follow(j, side, l, false);
  for (u32 n = 0; n < nodes.size(); n++)
    if (!done[n]) follow(0, 0, n, true);
  vector<int32_t> spots;
  for (auto &j : junctions) spots.push_back(units({j.x, j.y}).x), spots.push_back(units({j.x, j.y}).y);
  save(out + "face_label.u32", face_label), save(out + "face_area.f32", face_area), save(out + "chains.i32", chains), save(out + "points.i32", points), save(out + "junctions.i32", spots);
  printf("%zu faces, %zu junctions, %zu chains, %zu points\n", face_label.size(), junctions.size(), chains.size() / 6, points.size());
}
