export const contexts = 27 ** 3

export function fold(text) {
  if (/^[a-zA-Z]+$/.test(text)) return text.toLowerCase()
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/ı/g, "i").replace(/ł/g, "l").replace(/[đð]/g, "d").replace(/ø/g, "o")
    .replace(/æ/g, "ae").replace(/œ/g, "oe").replace(/ß/g, "ss").replace(/þ/g, "th")
    .replace(/[^\p{L}]/gu, "")
}
// A false city alias can outrank both a short code and an airport's host town.
export function needsAliasCheck(key) {
  return /^[a-z]{2,5}$/.test(key) || key.endsWith("airport")
}
export function hash(s, seed = 0) {
  let h = 0x811c9dc5 ^ seed
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return mix(h)
}
function mix(x) {
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d)
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b)
  return (x ^ (x >>> 16)) >>> 0
}
// A key selects one short band in a binary linear system. Solving once at
// build time stores the value and membership check without storing the key.
export function probe(key, seed, n, out) {
  const x = hash(key, seed), y = hash(key, seed + 123456789)
  band(x, y, n, out)
}
function band(x, y, n, out) {
  out[0] = Math.floor(x / 4294967296 * (n - 127))
  out[1] = y | 1
  out[2] = mix(x + y)
  out[3] = mix(x - y)
  out[4] = mix(y + 12345)
  out[5] = mix(y - x + 333)
}
export function lookup(table, key) {
  const { n, seed, scratch: q } = table
  probe(key, seed, n, q)
  return solve(table)
}
function solve({ packed, size, mask, bits, scratch: q }) {
  let v = 0
  for (let j = 1; j <= 4; j++) {
    let b = q[j], pos = q[0] + 32 * j - 1
    while (b) {
      const i = (pos - Math.clz32(b & -b)) * size, shift = i & 7, byte = i >>> 3
      v ^= packed.getUint32(byte, true) >>> shift
      if (shift + size > 32) v ^= packed.getUint8(byte + 4) << (32 - shift)
      b &= b - 1
    }
  }
  return ((v ^ q[5]) & mask) === 0 ? (v >>> bits) & ((1 << (size - bits)) - 1) : -1
}

// For edits the prefix is already hashed. Materialize the new spelling
// only if the ribbon fingerprint matched.
export function suffixHit(t, x, y, s, offset) {
  for (let i = offset; i < s.length; i++) {
    const c = s.charCodeAt(i)
    x = Math.imul(x ^ c, 16777619)
    y = Math.imul(y ^ c, 16777619)
  }
  const q = t.scratch
  band(mix(x), mix(y), t.n, q)
  let v = q[5]
  for (let j = 1; j <= 4; j++) {
    let b = q[j], pos = q[0] + 32 * j - 1
    while (b) {
      v ^= t.tags[pos - Math.clz32(b & -b)]
      b &= b - 1
    }
  }
  return (v & t.mask) === 0
}
