// Place names, compressed by mixing seven adaptive guesses of the next bit. The name's country is part of the context.
enum { GUESSES = 8, SLOT_BITS = 20, NAMES_ROOM = GUESSES * 4 << SLOT_BITS };

static i16 stretched[4096], squashes[4096];
static inline int squashed(int x) { // 0 to 4095 for x in 1/256 nats
  if (x > 2047) return 4095;
  if (x < -2047) return 0;
  f32 p = 1.0f / (1.0f + exp2_fast((f32)-x * (1.442695f / 256.0f)));
  return (int)(p * 4095.0f + 0.5f);
}
static void stretch_new(void) {
  int at = 0;
  for (int x = -2047; x <= 2047; x++) for (int p = squashed(x); at <= p; at++) stretched[at] = x;
  for (; at < 4096; at++) stretched[at] = 2047;
  for (int x = 0; x < 4096; x++) squashes[x] = squashed(x - 2048);
}

// group[i]: a number below 256 shared by names of the same country. room: NAMES_ROOM bytes. Writes or reads newline-ended names.
static i32 names_code(Coder *r, u8 *text, const u8 *group, i32 names, u32 *room, int reading) {
  static const u16 share[16] = {32768, 21845, 16384, 13107, 10922, 9362, 8192, 7281, 6553, 5957, 5461, 5041, 4681}; // 1 / (n + 2)
  static i32 weight[256][3][GUESSES];
  static u16 last[2][1 << 16];
  if (!stretched[4095]) stretch_new();
  for (int i = 0; i < GUESSES << SLOT_BITS; i++) room[i] = 1u << 31;
  for (int i = 0; i < 256; i++) for (int j = 0; j < 3; j++) for (int g = 0; g < GUESSES; g++) weight[i][j][g] = 14000;
  for (int i = 0; i < 1 << 16; i++) last[0][i] = last[1][i] = (u16)(squashed((i & 63) * 64 - 2048 + 32) * 16);
  i32 at = 0;
  u32 place = 0;
  for (i32 name = 0, start = 0; name < names;) {
    u32 c1 = at > start ? text[at - 1] : 10, c2 = at > start + 1 ? text[at - 2] : 0, c3 = at > start + 2 ? text[at - 3] : 0, c4 = at > start + 3 ? text[at - 4] : 0, c5 = at > start + 4 ? text[at - 5] : 0;
    u32 land = group[name] + 1, spot = at - start < 15 ? at - start : 15;
    if (at == start || c1 == ' ' || c1 == '-') place = 0;
    else place = (place + c1) * 0x2F0B4C47u;
    u32 near[GUESSES] = {land << 8, c1 << 8 | land << 16, (c1 | c2 << 8) << 8, (c1 | c2 << 8 | land << 16) * 0x9E3779B1u, (c1 | c2 << 8 | c3 << 16) * 0x85EBCA77u,
                         (c1 | c2 << 8 | c3 << 16 | c4 << 24) * 0xC2B2AE3Du, (place + land * 0x27D4EB2Fu) * 0x165667B1u, ((c1 | c2 << 8 | c3 << 16 | c4 << 24) * 0x9E3779B1u + c5) * 0x85EBCA77u};
    for (int g = 0; g < GUESSES; g++) near[g] = (near[g] + g * 0x3C6EF372u) * 0x2545F491u;
    int node = 1;
    u32 *line[GUESSES]; // sixteen slots a nibble, so that four guesses share a cache line
    for (int bit = 7; bit >= 0; bit--) {
      if (bit == 7 || bit == 3)
        for (int g = 0; g < GUESSES; g++) line[g] = room + ((u32)g << SLOT_BITS) + (((near[g] ^ (u32)(bit == 3 ? node : 0) * 0x9E3779B1u) * 0x85EBCA77u) >> (36 - SLOT_BITS) << 4);
      int inner = bit > 3 ? node : (node & ((1 << (3 - bit)) - 1)) | 1 << (3 - bit);
      u32 *slot[GUESSES];
      int in[GUESSES], sum = 0;
      i32 *w = weight[node][at == start ? 0 : spot < 4 ? 1 : 2];
      for (int g = 0; g < GUESSES; g++) {
        slot[g] = line[g] + inner;
        in[g] = stretched[*slot[g] >> 20];
        in[g] = *slot[g] & 15 ? in[g] * 2 : 0; // an unseen context says nothing
        sum += (in[g] * w[g]) >> 8;
      }
      int x = sum >> 8;
      x = x > 2047 ? 2047 : x < -2047 ? -2047 : x;
      int mixed = squashes[x + 2048];
      u32 p = (u32)(mixed * 16 + 8);
      p = p < 64 ? 64 : p > 65472 ? 65472 : p;
      int b = reading ? get_bit(r, p) : text[at] >> bit & 1;
      if (!reading) put_bit(r, b, p);
      int error = ((b << 12) - mixed) * 2;
      for (int g = 0; g < GUESSES; g++) {
        w[g] += (in[g] * error + 0x2000) >> 14;
        u32 s = *slot[g], n = s & 15, q = s >> 4;
        i32 gap = (i32)((-(u32)b & 0xFFFFFFFu) - q);
        q += (i32)((i64)gap * share[n] >> 16);
        *slot[g] = q << 4 | (n < 12 ? n + 1 : n);
      }
      node = node << 1 | b;
    }
    if (reading) text[at] = node & 255;
    if (text[at++] == '\n') name++, start = at, place = 0;
  }
  return at;
}
