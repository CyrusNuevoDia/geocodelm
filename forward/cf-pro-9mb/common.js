export function fold(text) {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/ı/g, "i")
    .replace(/ł/g, "l")
    .replace(/[đð]/g, "d")
    .replace(/ø/g, "o")
    .replace(/æ/g, "ae")
    .replace(/œ/g, "oe")
    .replace(/ß/g, "ss")
    .replace(/þ/g, "th")
    .replace(/[^\p{L}]/gu, "")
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
  const x = hash(key, seed),
    y = hash(key, seed + 123456789)
  out[0] = Math.floor((x / 4294967296) * (n - 127))
  out[1] = y | 1
  out[2] = mix(x + y)
  out[3] = mix(x - y)
  out[4] = mix(y + 12345)
  out[5] = mix(y - x + 333)
}
export function lookup(table, key) {
  const { n, at, slots, seed, mask, bits, scratch: q } = table
  probe(key, seed, n, q)
  let v = 0
  for (let j = 1; j <= 4; j++) {
    let b = q[j],
      pos = q[0] + 32 * j - 1
    if (slots) {
      while (b) {
        v ^= slots[pos - Math.clz32(b & -b)]
        b &= b - 1
      }
    } else
      while (b) {
        v ^= at(pos - Math.clz32(b & -b))
        b &= b - 1
      }
  }
  return ((v ^ q[5]) & mask) === 0 ? v >>> bits : -1
}

// A bit per observed continuation, including a boundary symbol. This
// excludes impossible spellings before the more expensive dictionary probe.
export const contexts = 27 ** 3
