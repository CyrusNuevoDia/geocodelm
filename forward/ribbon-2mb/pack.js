import { lookup, probe } from "./common.js"

// One row per 128-slot band. Eliminate from the left, then substitute
// from the right. Four machine words avoid BigInt allocation per pivot.
export function pack(keys, bits, width) {
  const n = Math.ceil(keys.size * 1.025) + 128, mask = (1 << bits) - 1
  const q = new Uint32Array(6)
  seeds: for (let seed = 1; seed <= 64; seed++) {
    const slots = new Uint32Array(n), rows = new Uint32Array(n * 4)
    for (const [k, value] of keys) {
      if (value < 0 || value >= 2 ** width) throw Error("payload overflow " + value)
      probe(k, seed, n, q)
      let i = q[0], v = (value << bits) | (q[5] & mask)
      let a = q[1], b = q[2], c = q[3], d = q[4]
      while (rows[4 * i]) {
        a ^= rows[4 * i]
        b ^= rows[4 * i + 1]
        c ^= rows[4 * i + 2]
        d ^= rows[4 * i + 3]
        v ^= slots[i]
        if (!(a | b | c | d)) continue seeds
        while (!a) {
          a = b
          b = c
          c = d
          d = 0
          i += 32
        }
        const j = 31 - Math.clz32(a & -a)
        if (j) {
          i += j
          a = (a >>> j) | (b << (32 - j))
          b = (b >>> j) | (c << (32 - j))
          c = (c >>> j) | (d << (32 - j))
          d >>>= j
        }
      }
      rows[4 * i] = a
      rows[4 * i + 1] = b
      rows[4 * i + 2] = c
      rows[4 * i + 3] = d
      slots[i] = v
    }
    for (let i = n - 1; i >= 0; i--) {
      for (let j = 0; j < 4; j++) {
        let b = rows[4 * i + j]
        if (!j) b &= ~1
        while (b) {
          slots[i] ^= slots[i + 32 * j + 31 - Math.clz32(b & -b)]
          b &= b - 1
        }
      }
    }
    const size = bits + width, data = Buffer.alloc(Math.ceil(n * size / 8) + 4)
    let p = 0
    for (const u of slots) {
      const j = p >> 3, s = p & 7
      data[j] |= u << s
      for (let a = 8 - s; a < size; a += 8) data[j + (a + s) / 8] = u >>> a
      p += size
    }
    const table = {
      n,
      seed,
      bits,
      size,
      mask,
      scratch: q,
      packed: new DataView(data.buffer, data.byteOffset, data.length),
    }
    for (const [k, v] of keys) if (lookup(table, k) !== v) throw Error("round trip " + k)
    return [{ n, seed, bits, width }, data]
  }
  throw Error("increase overhead")
}
