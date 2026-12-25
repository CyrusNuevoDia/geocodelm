// Marks every raster block that an outline passes through. Blocks left unmarked are uniform.
#include <math.h>
#include <stdint.h>
#include <stdlib.h>
void touch(const int32_t *xy, const int64_t *rings, int64_t count, int32_t block, int32_t width, int32_t height, uint8_t *out) {
  for (int64_t r = 0; r < count; r++)
    for (int64_t i = rings[r]; i + 1 < rings[r + 1]; i++) {
      double x = xy[2 * i] + 360000.0, y = xy[2 * i + 1] + 180000.0;
      double dx = xy[2 * i + 2] + 360000.0 - x, dy = xy[2 * i + 3] + 180000.0 - y;
      int steps = 1 + (int)(fmax(fabs(dx), fabs(dy)) / 2);
      for (int s = 0; s <= steps; s++) {
        int bx = (int)((x + dx * s / steps) / block), by = (int)((y + dy * s / steps) / block);
        if (bx >= width) bx = width - 1;
        if (by >= height) by = height - 1;
        if (bx >= 0 && by >= 0) out[(int64_t)by * width + bx] = 1;
      }
    }
}
