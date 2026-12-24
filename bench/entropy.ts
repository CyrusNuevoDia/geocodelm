/**
 * Bits an adaptive order-0..5 context-mixing coder needs for `bytes`. It learns as it decodes,
 * so nothing ships except the decoder. This is a size estimate, not a codec.
 */
export function mixedBits(bytes: Uint8Array): number {
  const ORDERS = 6
  const SIZE = 1 << 22
  const probs = Array.from({ length: ORDERS }, () => new Float32Array(SIZE).fill(0.5))
  const counts = Array.from({ length: ORDERS }, () => new Uint8Array(SIZE))
  const weights = Array.from({ length: 256 }, () => new Float64Array(ORDERS).fill(0.3))
  const stretch = new Float64Array(ORDERS)
  const slots = new Int32Array(ORDERS)
  const hashes = new Int32Array(ORDERS)
  let bits = 0

  for (let i = 0; i < bytes.length; i++) {
    let h = 0
    for (let o = 0; o < ORDERS; o++) {
      hashes[o] = h
      h = Math.imul(h + (i - o > 0 ? bytes[i - o - 1] : 0) + 1, 0x2f0b4c47) ^ (h >>> 15)
    }
    let node = 1
    for (let b = 7; b >= 0; b--) {
      const bit = (bytes[i] >> b) & 1
      const w = weights[node]
      let dot = 0
      for (let o = 0; o < ORDERS; o++) {
        let s = Math.imul(hashes[o] ^ Math.imul(node, 0x9e3779b1), 0x85ebca6b)
        s = (s ^ (s >>> 13)) & (SIZE - 1)
        slots[o] = s
        const p = probs[o][s]
        // An unseen context says nothing, so it must not vote.
        stretch[o] = counts[o][s] ? Math.log(p / (1 - p)) : 0
        dot += w[o] * stretch[o]
      }
      const p = Math.min(Math.max(1 / (1 + Math.exp(-dot)), 1e-4), 1 - 1e-4)
      bits -= Math.log2(bit ? p : 1 - p)
      const err = bit - p
      for (let o = 0; o < ORDERS; o++) {
        w[o] += 0.02 * err * stretch[o]
        const s = slots[o]
        const n = counts[o][s]
        const next = probs[o][s] + (bit - probs[o][s]) / (n + 1.6)
        probs[o][s] = Math.min(Math.max(next, 1 / 512), 511 / 512)
        if (n < 30) counts[o][s]++
      }
      node = (node << 1) | bit
    }
  }
  return bits
}
