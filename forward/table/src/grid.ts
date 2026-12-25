/** Hilbert-curve cells: nearby places get nearby numbers, so sorted gaps between them compress well. */
export function toCell(lat: number, lng: number, bits: number): number {
  const n = 2 ** bits
  let x = Math.min(n - 1, Math.floor(((lng + 180) / 360) * n))
  let y = Math.min(n - 1, Math.floor(((lat + 90) / 180) * n))
  let d = 0
  for (let s = n / 2; s >= 1; s /= 2) {
    const rx = x & s ? 1 : 0
    const ry = y & s ? 1 : 0
    d += s * s * ((3 * rx) ^ ry)
    x &= s - 1
    y &= s - 1
    if (!ry) [x, y] = rx ? [s - 1 - y, s - 1 - x] : [y, x]
  }
  return d
}

/** Centre of a cell as [lat, lng]. Whole-number arithmetic, so `bits` can be at most 15. */
export function fromCell(d: number, bits: number): [number, number] {
  const n = 1 << bits
  let x = 0
  let y = 0
  for (let s = 1; s < n; s <<= 1, d >>= 2) {
    const rx = (d >> 1) & 1
    const ry = (d & 1) ^ rx
    if (!ry) {
      const swap = rx ? s - 1 - x : x
      x = rx ? s - 1 - y : y
      y = swap
    }
    x += s * rx
    y += s * ry
  }
  return [((y + 0.5) / n) * 180 - 90, ((x + 0.5) / n) * 360 - 180]
}

// Populations are bytes on a log scale: `step` to the octave up to 2^16, then always 8, because St. Louis in Missouri and in Senegal are close.
const BIG = 16
export function packSize(population: number, step: number) {
  const octaves = Math.log2(population + 1)
  return Math.round(octaves < BIG ? octaves * step : BIG * step + (octaves - BIG) * 8)
}
export const sizeOf = (byte: number, step: number) => 2 ** (byte <= BIG * step ? byte / step : BIG + (byte - BIG * step) / 8)
