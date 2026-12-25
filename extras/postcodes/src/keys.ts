/** Letters that the file writes in front of every code of a country, such as LV-1010. They aren't stored. */
export const STORED_PREFIX: Record<string, string> = { AD: "AD", AI: "AI", AZ: "AZ", HT: "HT", LU: "L", LV: "LV", MD: "MD" }

const LETTERS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
/** Codes in the order they're stored: digits as a number, and codes with letters in base 37, four characters or more wide. */
export function keyNumber(key: string): number {
  if (/^\d+$/.test(key)) return +key
  let n = 0
  for (const c of key.padEnd(4)) n = n * 37 + LETTERS.indexOf(c) + 1
  return n
}

/** Dubai's codes are UTM coordinates (zone 40) without their first digits: five of the easting, five of the northing. */
export function dubai(code: string): [lat: number, lng: number] | undefined {
  const [x, y] = [+code.slice(0, 5), +code.slice(5)]
  for (const [e, n] of [[3, 27], [3, 28], [2, 27], [4, 27]]) {
    const easting = e * 1e5 + x, northing = n * 1e5 + y
    const lat = northing / 0.9996 / 110_700 
    const lng = 57 + (easting - 5e5) / 0.9996 / (111_320 * Math.cos((lat * Math.PI) / 180))
    if (lat > 24.6 && lat < 25.4 && lng > (e === 4 ? 55.95 : 54.85) && lng < (e === 4 ? 56.25 : 55.7)) return [lat, lng]
  }
}
