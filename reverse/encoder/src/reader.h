// WASM only: memory, the town table, a cache of decoded tiles, and lookups in bulk.
extern u8 __heap_base;
static u8 *heap;
static u8 *grab(i64 bytes) {
  if (!heap) heap = &__heap_base;
  u8 *at = (u8 *)(((u32)heap + 15) & ~15u);
  heap = at + bytes;
  i32 pages = (i32)(((u32)heap + 65535) / 65536) - (i32)__builtin_wasm_memory_size(0);
  if (pages > 0 && __builtin_wasm_memory_grow(0, pages) == (u32)-1) __builtin_trap();
  return at;
}
u8 *alloc(i32 bytes) { return grab(bytes); }

void numbers_read(const u8 *data, i32 bytes, u32 *out, i32 n) {
  Numbers model;
  numbers_new(&model);
  Coder c = {.high = 0xffffffff, .at = (u8 *)data, .end = (u8 *)data + bytes};
  for (int i = 0; i < 4; i++) c.code = c.code << 8 | (c.at < c.end ? *c.at++ : 0);
  for (i32 i = 0; i < n; i++) out[i] = number(&c, &model, 0, 1);
}

typedef struct { i32 id, k, bytes, offset, extras, extra_at; } Entry;
typedef struct { i32 from, to, entry; } Held;
enum { HELD = 8192 };
static const Entry *entries;
static const i32 *extra;
static const u8 *streams;
static i32 *entry_of, *first_point; // by tile
static Tile **decoded;              // by entry
static u8 *ring;
static i32 ring_size, ring_at, held_from, held_to, kept; // kept: how many entries
static Held held[HELD];
static Tile scratch;

void reader_new(i32 towns, i32 sea, i32 rural_depth, i32 coast, i32 always, i32 *cols, i32 *row_start, i32 *tile_town, i32 *town_tile, u16 *cx, u16 *cy, f32 *pop, u8 *depth, i32 *region,
                const Entry *directory, i32 count, const i32 *extras, const u8 *borders, i32 cache_bytes) {
  world = (World){towns, sea, rural_depth, cols, row_start, tile_town, town_tile, cx, cy, pop, depth, region};
  COAST = coast, ALWAYS = always, entries = directory, extra = extras, streams = borders;
  i32 tiles = row_start[ROWS];
  entry_of = (i32 *)grab(tiles * 4), first_point = (i32 *)grab(tiles * 4);
  fill(entry_of, 0xff, tiles * 4), fill(first_point, 0xff, tiles * 4);
  for (i32 i = 0; i < count; i++) entry_of[directory[i].id] = i;
  kept = count, decoded = (Tile **)grab(count * 4);
  fill(decoded, 0, count * 4);
  tile_wire(&scratch, grab(LABELS * PER_LABEL), LABELS);
  ring = grab(cache_bytes), ring_size = cache_bytes;
}

i32 names_read(const u8 *data, i32 bytes, u8 *out, const u8 *group, i32 names) { // borrows the cache, and so empties it
  fill(decoded, 0, kept * 4), held_from = held_to = ring_at = 0;
  Coder c = {.high = 0xffffffff, .at = (u8 *)data, .end = (u8 *)data + bytes};
  for (int i = 0; i < 4; i++) c.code = c.code << 8 | (c.at < c.end ? *c.at++ : 0);
  return names_code(&c, out, group, names, (u32 *)ring, 1);
}

static void drop_until(i32 from, i32 to) { // forget the oldest tiles lying in [from, to)
  while (held_from != held_to && held[held_from].from < to && held[held_from].to > from) {
    decoded[held[held_from].entry] = 0;
    held_from = (held_from + 1) % HELD;
  }
}

static Tile *tile_get(i32 id) {
  i32 e = entry_of[id];
  if (e < 0) return 0;
  if (decoded[e]) {
    tile_bins(decoded[e]);
    return decoded[e];
  }
  const Entry *entry = entries + e;
  tile_open(&scratch, id, entry->k, extra + entry->extra_at, entry->extras);
  i32 side = (1 << entry->k) + 1, n = scratch.labels, room = (n + 3) & ~3;
  i32 lab = side * side * 2, splits = ((1 << (2 * entry->k)) - 1) / 3, need = (sizeof(Tile) + room * PER_LABEL + lab + splits + 31) & ~15;
  if (ring_at + need > ring_size) drop_until(ring_at, ring_size), ring_at = 0;
  drop_until(ring_at, ring_at + need);
  if ((held_to + 1) % HELD == held_from) drop_until(held[held_from].from, held[held_from].to);
  Tile *t = (Tile *)(ring + ring_at);
  *t = scratch;
  u8 *block = (u8 *)(t + 1);
  tile_wire(t, block, room);
#define KEEP(field) copy(t->field, scratch.field, n * sizeof *t->field)
  KEEP(global); KEEP(region); KEEP(next); KEEP(x); KEEP(y); KEEP(pop); KEEP(shrink); KEEP(depth); KEEP(kind);
  t->lab = (u16 *)(block + room * PER_LABEL), t->split = (u8 *)t->lab + lab;
  held[held_to] = (Held){ring_at, ring_at + need, e};
  held_to = (held_to + 1) % HELD, ring_at += need;
  tile_bins(t);
  tile_start(t, streams + entry->offset, entry->bytes);
  return decoded[e] = t;
}

// Fills out[] with the label of each point, tile by tile. next[] is scratch of the same length. sure may be null.
void locate(const f64 *lat, const f64 *lng, i32 *out, i32 *next, f32 *sure, i32 n) {
  i32 chain = -1; // tiles in use, linked through out[] of their first point
  f64 fx, fy;
#define PLACE(p)                                                                                                    \
  f64 y = (lat[p] + 90) * ROWS / 180, x = (lng[p] + 180) / 360;                                                     \
  y = !(y > 0) ? 0 : y > ROWS - 1e-9 ? ROWS - 1e-9 : y, x -= __builtin_floor(x), x = !(x > 0) ? 0 : x > 1 - 1e-12 ? 1 - 1e-12 : x; \
  i32 row = (i32)y, tile = world.row_start[row] + (i32)(x *= world.cols[row]);                                       \
  fx = x - (i32)x, fy = y - row;
  for (i32 p = 0; p < n; p++) {
    PLACE(p)
    if (first_point[tile] < 0) out[p] = chain, chain = p;
    next[p] = first_point[tile], first_point[tile] = p;
  }
  while (chain >= 0) {
    i32 after = out[chain], p = chain, tile_id;
    { PLACE(p) tile_id = tile; }
    Tile *t = tile_get(tile_id);
    for (p = first_point[tile_id]; t && p >= 0; p = next[p]) {
      PLACE(p)
      (void)tile;
      while (!settled(t, fx, fy)) tile_deepen(t);
    }
    for (p = first_point[tile_id]; p >= 0; p = next[p]) {
      PLACE(p)
      (void)tile;
      if (sure) sure[p] = 1;
      out[p] = t ? t->global[tile_label(t, fx, fy, sure ? sure + p : 0)] : world.sea;
    }
    first_point[tile_id] = -1;
    chain = after;
  }
}
