typedef unsigned char u8; typedef signed char i8; typedef short i16; typedef unsigned short u16; typedef int i32; typedef unsigned u32;
typedef long long i64; typedef unsigned long long u64; typedef float f32; typedef double f64;

#ifndef H1
#define H1 32
#define H2 16
#endif
enum { ROWS = 128, LABELS = 12000 };

typedef struct {
  i32 towns, sea, rural_depth;
  const i32 *cols, *row_start; // tiles in each row of the globe
  const i32 *tile_town;        // the first town of each tile
  const i32 *town_tile;
  const u16 *cx, *cy;          // a town's centre in 1/1024 of its tile
  const f32 *pop;              // log2(1 + population)
  const u8 *depth;             // in half levels
  const i32 *region;           // background label of the town's region
} World;

typedef struct { u32 low, high, code; u8 *at, *end; } Coder;

typedef struct { // the label arrays share one block, wired up by tile_wire
  i32 id, row, col, cols, k, labels, implicit;
  i32 done; // levels decoded so far, and where the coder stopped
  Coder coder;
  i32 *global, *region, *next;
  f32 *x, *y, *pop, *shrink;
  u8 *depth, *kind;
  i32 split_at[11];
  u8 *split; // one byte per cell and level: was it divided further
  u16 *lab;  // the label at every lattice point
} Tile;
enum { PER_LABEL = 7 * 4 + 2, SPLITS = 1398101, SIDE = 2049 };

typedef int (*Truth)(Tile *, f64 fx, f64 fy, int late); // a label of the tile, or -1 when it is too late to add one
typedef struct { u8 n, target, which, level; u32 mask[8]; f32 dense[8][12]; } Record;

#ifdef __wasm__
#define LOCAL
#else
#define LOCAL _Thread_local
#endif
static inline void copy(void *to, const void *from, i64 n) { __builtin_memcpy(to, from, n); }
static inline void fill(void *to, int byte, i64 n) { __builtin_memset(to, byte, n); }
