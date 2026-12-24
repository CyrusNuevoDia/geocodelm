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

/** Centre of a cell as [lat, lng]. */
export function fromCell(d: number, bits: number): [number, number] {
  const n = 2 ** bits
  let x = 0
  let y = 0
  for (let s = 1; s < n; s *= 2) {
    const quadrant = d % 4
    d = Math.floor(d / 4)
    const rx = quadrant >> 1
    const ry = (quadrant & 1) ^ rx
    if (!ry) [x, y] = rx ? [s - 1 - y, s - 1 - x] : [y, x]
    x += s * rx
    y += s * ry
  }
  return [((y + 0.5) / n) * 180 - 90, ((x + 0.5) / n) * 360 - 180]
}
