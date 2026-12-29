// What the builder and the reader of a country's sights agree on.
//
// A sight has a position, how much it's looked at, one name as text, and its other names as prints of 28 bits: enough to recognise a name, not to show it.
export const MAGIC = 0x53494748 // "SIGH", in front of the pack: magic, length of the pack, the pack, the sights
/** Sights keep their positions in steps of this many degrees. */
export const STEP = 0.002

/** Two numbers of 32 bits for a key. The index beside the router keeps bits of the first, the country's file bits of the second. */
export function hash(key: string): [number, number] {
  let [a, b] = [0x811c9dc5, 0x9e3779b9]
  for (let i = 0; i < key.length; i++) {
    const c = key.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193)
    b = Math.imul(b ^ c, 0x85ebca6b)
    b ^= b >>> 13
  }
  a = Math.imul(a ^ (a >>> 15), 0x2c1b3c6d)
  b = Math.imul(b ^ (b >>> 16), 0xc2b2ae35)
  return [(a ^ (a >>> 13)) >>> 0, (b ^ (b >>> 14)) >>> 0]
}
/** Views as a byte: 8 steps for each doubling. */
export const packViews = (views: number) => Math.max(0, Math.min(255, Math.round(8 * Math.log2(Math.max(1, views)))))
export const INDEX_BITS = 24
/** What a sight is, as far as it changes how likely a search means it: "Pudong" is the district before it's the airport. Everything else is a "sight". */
export const KINDS = ["sight", "town", "area", "stop", "nature"] as const
export type Kind = (typeof KINDS)[number]

/** Puts a country's sights behind its pack, in one file. */
export function joined(pack: Uint8Array, sights: Uint8Array) {
  const out = new Uint8Array(8 + pack.length + sights.length)
  new DataView(out.buffer).setUint32(0, MAGIC)
  new DataView(out.buffer).setUint32(4, pack.length)
  out.set(pack, 8)
  out.set(sights, 8 + pack.length)
  return out.buffer
}
export function parted(file: ArrayBuffer): { pack: ArrayBuffer; sights?: Uint8Array } {
  const view = new DataView(file)
  if (file.byteLength < 8 || view.getUint32(0) !== MAGIC) return { pack: file }
  const end = 8 + view.getUint32(4)
  if (end > file.byteLength) throw new Error("a wrapped pack ends too early")
  // Each half can outlive the other in the cache. Copy each directly into its own buffer.
  return { pack: file.slice(8, end), sights: new Uint8Array(file, end).slice() }
}

/** The 28 bits of a name that a country's file keeps: three bytes in one stream and half a byte in another. */
export const printOf = (key: string) => hash(key)[1] & 0xfffffff

export const PR28_MAGIC = 0x38325250
// The SDK builder imports this tag by its old name to invalidate restored indexes.
export { PR28_MAGIC as PR24_MAGIC }

function mix(x: number) {
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d)
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b)
  return (x ^ (x >>> 16)) >>> 0
}

// Each bit of a country's prefix code is a parity over 64 adjacent bits.
// Independent bands keep long codes from concentrating work at one position.
export function band(print: number, depth: number, bits: number) {
  const x = mix(print + Math.imul(depth, 0x9e3779b9))
  return { at: Math.floor(x / 2 ** 32 * (bits - 63)), lo: mix(x + 1) | 1, hi: mix(x + 2) }
}

export function parity(x: number) {
  x ^= x >>> 16
  x ^= x >>> 8
  x ^= x >>> 4
  return (0x6996 >>> (x & 15)) & 1
}

export function printAt(prints: Uint8Array, halves: Uint8Array, index: number) {
  const i = 3 * index
  const high = (halves[index >> 1] >> (index & 1 ? 4 : 0)) & 15
  return prints[i] | (prints[i + 1] << 8) | (prints[i + 2] << 16) | (high << 24)
}

export function parts(bytes: Uint8Array, count: number) {
  const view = new DataView(bytes.buffer, bytes.byteOffset), head = Array.from({ length: count }, (_, i) => view.getUint32(4 * i, true))
  return { head, take: ((at) => (length: number) => bytes.subarray(at, (at += length)))(4 * count) }
}
