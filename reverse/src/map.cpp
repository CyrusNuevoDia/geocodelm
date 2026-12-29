// The reader as one WASM module. JavaScript passes the file in, asks for labels, and reads the tables by address.
#include "file.h"

extern "C" uint8_t __heap_base;
static u32 heap = 0, marked = 0;
void *grab(u32 bytes) {
  if (!heap) heap = u32(&__heap_base);
  heap = (heap + 15) & ~15u;
  u32 at = heap;
  heap += bytes;
  u32 pages = (heap + 65535) >> 16, have = __builtin_wasm_memory_size(0);
  if (pages > have) __builtin_wasm_memory_grow(0, pages - have);
  return (void *)at;
}
static void back_to(u32 at) { __builtin_memset((void *)at, 0, heap - at), heap = at; }
void scratch(bool start) {
  if (start) marked = heap;
  else back_to(marked);
}

static Net<false> net;
static Towns<false> towns;
static Map map;
static Head head;
static Loose loose;
static int *town_of;
static uint8_t *file, *file_end;

extern "C" {
void *reserve(u32 bytes) { return grab(bytes); }

// JavaScript writes the head, gets room for the whole file, and then calls open(). The file comes after everything that
// the borders fill, so that the index can take its place.
uint8_t *room(u32 bytes) {
  net.setup(head.labels + head.loose + 1, head.regions + 1, head.points, head.chains, head.slots, head.depth);
  file = (uint8_t *)grab(bytes + 8), file_end = file + bytes;
  return file;
}
int open(const char *names) {
  uint8_t *borders = file + sizeof(Head), *after = borders + head.border_bytes, *moves = after - head.move_bytes;
  net.root_shift = head.root_shift;
  net.coder.begin(borders, moves);
  int parts = net.coder.raw(20, 0);
  if (head.move_bytes) {
    static uint16_t rows[Quick::ROWS][17];
    tables(net.coder, rows);
    net.quick.begin(rows, moves, moves + head.symbol_bytes);
  }
  while (parts--) net.component(0, nullptr, nullptr, {});
  net.chains[net.chain_count].first = net.points;
  __builtin_memmove(file, after, file_end - after);
  file_end -= after - file;
  back_to((u32(file_end) + 15) & ~15u);
  map = {net.xs, net.ys, net.chains, net.chain_count};
  map.build();
  towns.coder.begin(file, file_end);
  towns.code(net, head.centre_step, head.loose, names, [](int, int) { return nullptr; }, [](int) { return Town{}; },
             [](int x, int y) { return net.labels[map.beside(x, y)].region; });
  loose.build(towns.towns + net.label_count, net.labels + net.label_count, head.loose, head.people_step);
  int labels = net.label_count + head.loose, count = 0;
  town_of = (int *)grab(labels * 4);
  for (int l = 0; l < labels; l++) town_of[l] = net.labels[l].kind == TOWN ? count++ : -1;
  return count;
}

const void *table(int which) {
  const void *all[] = {towns.towns, net.labels, towns.text, towns.region_name, towns.country_code, net.country_of, town_of, &head};
  return all[which];
}
int count(int which) {
  int all[] = {net.label_count + int(head.loose), net.region_count, net.country_count, int(head.people_step), int(head.loose)};
  return all[which];
}

void locate(const double *lat, const double *lng, u32 count, int *town, int *region, int *country) {
  for (u32 i = 0; i < count; i++) {
    u32 l = map.at(lat[i], lng[i], head.shore);
    town[i] = town_of[l];
    if (l) {
      const double x = (lng[i] + 180) * 2000, y = (lat[i] + 90) * 2000;
      int k = loose.middle(x, y, net.labels[l].region, town[i] < 0 ? nullptr : towns.towns + l);
      if (k < 0 && town[i] < 0) k = loose.at(x, y);
      if (k >= 0) town[i] = town_of[net.label_count + k];
    }
    region[i] = net.labels[l].region, country[i] = l ? net.country_of[net.labels[l].region] : -1;
  }
}
}
