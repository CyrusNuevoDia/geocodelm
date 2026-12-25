// What the reader and the builder must agree on.

/** Digits are printable characters, without the double quote and the backslash that a JavaScript string would have to escape. */
export const BASE = 91
export const digit = (text: string, at: number) => {
  const code = text.charCodeAt(at)
  return code > 92 ? code - 36 : code - 35
}

/** Three digits that stand for a region's name, however it's accented, spaced or capitalised. */
export function key(region: string) {
  let hash = 2166136261
  for (const c of region.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")) hash = Math.imul(hash ^ c.codePointAt(0)!, 16777619)
  return (hash >>> 0) % BASE ** 3
}

/** Latitudes are in hundredths of a degree. Longitudes are in steps that fit the country's width into two digits. */
export const LAT_STEP = 0.01
export const LNG_STEPS = BASE ** 2 - 1

/** A point on the unit sphere, so that distances hold at the poles and across the date line. */
export function onSphere(lat: number, lng: number): [number, number, number] {
  const up = (lat * Math.PI) / 180, round = (lng * Math.PI) / 180
  return [Math.cos(up) * Math.cos(round), Math.cos(up) * Math.sin(round), Math.sin(up)]
}
