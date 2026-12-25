// Native only: the true map as a source of labels, and one call per tile for encoding, checking and collecting examples.
#include "areas.c"
#include <pthread.h>

enum { LEFT_OUT = 1 << 24 }; // set on the region's label where a town isn't kept
static const Layer *countries, *regions, *towns, *unnamed;
static const i32 *town_label;   // town row to label
static const u8 *county;
static const i32 *region_label; // region rows, then country rows, to label
static i32 all_labels;
static f64 dilate_km = 4;

void memos_clear(void) { fill(memos, 0, sizeof memos); }
void truth_set(const Layer *c, const Layer *r, const Layer *t, const Layer *u, const i32 *label, const u8 *is_county, i32 labels, const i32 *of_region) {
  countries = c, regions = r, towns = t, unnamed = u, town_label = label, county = is_county, all_labels = labels, region_label = of_region;
}
static inline i32 first(const Layer *l, f64 lat, f64 lng) { i32 out; layer_locate(l, &lat, &lng, 1, 1, &out); return out; }

static i32 on_land(f64 lat, f64 lng) {
  i32 town = first(towns, lat, lng);
  if ((town < 0 || county[town]) && first(unnamed, lat, lng) >= 0) town = -1;
  if (town >= 0) return town_label[town];
  i32 country = first(countries, lat, lng);
  if (country < 0) return -1;
  i32 region = first(regions, lat, lng);
  return region_label[region >= 0 ? region : regions->areas + country];
}
static i32 true_label(f64 lat, f64 lng) {
  i32 found = on_land(lat, lng);
  if (found >= 0) return found;
  f64 shrink = fmax(cos(lat * M_PI / 180), 0.05);
  for (f64 km = dilate_km / 2; km <= dilate_km; km += dilate_km / 2) // the shore belongs to the nearest land
    for (int i = 0; i < 8; i++) {
      f64 away = km / 111.2, a = i * M_PI / 4, x = lng + away * cos(a) / shrink;
      found = on_land(lat + away * sin(a), x > 180 ? x - 360 : x < -180 ? x + 360 : x);
      if (found >= 0) return found;
    }
  return world.sea;
}
void true_labels(const f64 *lat, const f64 *lng, i64 n, i32 *out) { for (i64 i = 0; i < n; i++) out[i] = true_label(lat[i], lng[i]); }

static _Thread_local i32 *local_of;
static _Thread_local i32 *known; // the true label at each lattice point looked up so far
static _Thread_local i32 *extra_list, extra_count, grew;

static int bring(Tile *t, i32 global, int late) {
  i32 at = local_of[global];
  if (at >= 0) return at;
  if (late) return -1;
  add_label(t, global, 0, 0);
  local_of[global] = t->labels - 1;
  extra_list[extra_count++] = global, grew = 1;
  return t->labels - 1;
}
static int from_map(Tile *t, f64 fx, f64 fy, int late) {
  f64 lat = -90 + (t->row + fy) * 180 / ROWS, lng = -180 + (t->col + fx) * 360 / t->cols;
  if (lat < -89.9999) lat = -89.9999;
  if (lat > 89.9999) lat = 89.9999;
  if (lng > 179.99999) lng = 179.99999;
  i32 *seen = known + (i64)(fy * (SIDE - 1)) * SIDE + (i64)(fx * (SIDE - 1)), global = *seen >= 0 ? *seen : (*seen = true_label(lat, lng));
  return global & LEFT_OUT ? -2 - (global ^ LEFT_OUT) : bring(t, global, late);
}

typedef struct {
  i32 id, k;
  i32 extras, extra[256];
  i32 bytes, points, right, used, interp_used, mismatch;
  f64 bits[12]; // by level
} Job;

static Tile *tile_new(void) {
  Tile *t = malloc(sizeof *t + (i64)LABELS * PER_LABEL + SPLITS + SIDE * SIDE * 2);
  u8 *rest = (u8 *)(t + 1);
  tile_wire(t, rest, LABELS);
  t->lab = (u16 *)(rest + (i64)LABELS * PER_LABEL), t->split = (u8 *)(t->lab + SIDE * SIDE);
  return t;
}
// The shortest tail that still lands between low and high when read with zeros after it.
static void finish(Coder *c, u8 *start) {
  for (int bytes = 0; bytes <= 4; bytes++) {
    u64 step = 1ull << (32 - 8 * bytes), up = ((u64)c->low + step - 1) / step * step;
    if (up > c->high) continue;
    for (int i = 0; i < bytes; i++) *c->at++ = (u32)up >> (24 - 8 * i);
    break;
  }
  while (c->at > start && !c->at[-1]) c->at--;
}
i32 names_write(const u8 *text, const u8 *group, i32 names, u8 *out, i32 room) {
  u32 *scratch = malloc(NAMES_ROOM);
  Coder c = {.high = 0xffffffff, .at = out, .end = out + room};
  names_code(&c, (u8 *)text, group, names, scratch, 0);
  finish(&c, out);
  free(scratch);
  return (i32)(c.at - out);
}
i64 numbers_write(const u32 *values, i64 n, u8 *out, i64 room) {
  Numbers model;
  numbers_new(&model);
  Coder c = {.high = 0xffffffff, .at = out, .end = out + room};
  for (i64 i = 0; i < n; i++) number(&c, &model, values[i], 0);
  finish(&c, out);
  return c.at - out;
}

// mode 0: encode, then judge the points. mode 1: collect examples from the true map instead.
int tile_work(Job *j, int mode, u8 *out, i32 room, const f64 *fx, const f64 *fy, const i32 *truth, i32 *answer, Record *records, i32 record_room, u32 rate, Record *between_records) {
  Tile *t = tile_new();
  if (!local_of) { local_of = malloc(4 * (i64)all_labels); fill(local_of, 0xff, 4 * (i64)all_labels); }
  if (!known) known = malloc(4ll * SIDE * SIDE);
  fill(known, 0xff, 4ll * SIDE * SIDE);
  extra_list = j->extra, extra_count = j->extras;
  Run r = {.t = t, .truth = from_map, .bring = bring, .records = records, .room = record_room, .rate = rate, .seed = j->id * 7919u + 13};
  Coder c;
  // Walk the true map until no new label turns up and no level goes unused, then encode with the full list.
  for (int last = 0; !last || (mode == 0 && r.mode != WRITE);) {
    tile_open(t, j->id, j->k, j->extra, extra_count);
    for (int i = 0; i < t->labels; i++) local_of[t->global[i]] = i;
    c = (Coder){.high = 0xffffffff, .at = out, .end = out + room};
    grew = 0, r.used = 0, r.coder = &c, r.mode = last ? WRITE : COLLECT;
    run(&r);
    for (int i = 0; i < t->labels; i++) local_of[t->global[i]] = -1;
    last = !grew;
    for (int spare = 1; r.mode == COLLECT && j->k > ALWAYS && spare;) {
      for (int i = t->split_at[j->k - 1], to = i + (1 << (2 * (j->k - 1))); i < to && spare; i++) spare = !t->split[i];
      if (spare) j->k--, last = 0;
    }
  }
  j->extras = extra_count, j->used = r.used;
  copy(j->bits, r.bits, sizeof j->bits);
  if (!mode) { // the shortest tail that still lands between low and high, read with zeros after it
    finish(&c, out);
    j->bytes = (i32)(c.at - out);
    Tile *back = tile_new();
    tile_open(back, j->id, j->k, j->extra, j->extras);
    tile_start(back, out, j->bytes);
    while (back->done < back->k) tile_deepen(back);
    i64 w = (1 << j->k) + 1;
    j->mismatch = memcmp(back->lab, t->lab, w * w * 2) != 0;
    free(back);
  }
  j->right = j->interp_used = 0;
  for (int i = 0; i < j->points; i++) {
    if (between_records) {
      Choice c;
      if (!between(t, fx[i], fy[i], &c)) continue;
      Record *o = between_records + j->interp_used;
      int target = 0;
      while (target < c.n && t->global[c.label[target]] != truth[i]) target++;
      if (target == c.n) continue;
      o->n = c.n, o->target = target, o->which = 2, o->level = 0;
      copy(o->mask, c.mask, sizeof o->mask), copy(o->dense, c.dense, sizeof o->dense);
      j->interp_used++;
    } else {
      answer[i] = t->global[tile_label(t, fx[i], fy[i], 0)];
      j->right += answer[i] == truth[i];
    }
  }
  free(t);
  return 0;
}
