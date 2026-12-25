import { equation, WORDS, type Key } from "../src/ribbon.ts"

/**
 * Packs entries, best first, into `words` 32-bit words. An entry whose equations contradict earlier ones is dropped,
 * so the table can be filled to the brim. Returns the solution and which entries made it.
 */
export function solve(entries: { key: Key; bits: number[] }[], words: number) {
  const size = words * 32
  const rows = new Uint32Array(size * WORDS)
  const right = new Uint8Array(size)
  const used = new Uint8Array(size)
  const row = new Uint32Array(WORDS)

  /** Reduces `row` in place; returns [slot, right side], with slot -1 once the row is all zero. */
  const reduce = (slot: number, side: number): [number, number] => {
    for (;;) {
      if (!row[0]) {
        let w = 1
        while (w < WORDS && !row[w]) w++
        if (w === WORDS) return [-1, side]
        row.copyWithin(0, w)
        row.fill(0, WORDS - w)
        slot += 32 * w
      }
      const skip = 31 - Math.clz32(row[0] & -row[0])
      if (skip) {
        for (let w = 0; w < WORDS - 1; w++) row[w] = (row[w] >>> skip) | (row[w + 1] << (32 - skip))
        row[WORDS - 1] >>>= skip
        slot += skip
      }
      if (!used[slot]) return [slot, side]
      for (let w = 0, at = slot * WORDS; w < WORDS; w++) row[w] ^= rows[at + w]
      side ^= right[slot]
    }
  }

  const kept = entries.map(({ key, bits }) => {
    const placed: number[] = []
    for (let n = 0; n < bits.length; n++) {
      const [slot, side] = reduce(equation(key, n, size, row), bits[n])
      if (slot >= 0) {
        rows.set(row, slot * WORDS)
        right[slot] = side
        used[slot] = 1
        placed.push(slot)
      } else if (side) {
        // Undoing is safe: nothing has been reduced against these rows yet, except this entry's own later ones.
        for (const p of placed) used[p] = 0
        return false
      }
    }
    return true
  })

  const solution = new Uint32Array(words)
  for (let slot = size - 1; slot >= 0; slot--) {
    if (!used[slot]) continue
    let bits = 0
    for (let w = 0; w < WORDS; w++) {
      const at = slot + 32 * w
      const word = at >>> 5
      const shift = at & 31
      const window = shift ? (solution[word] >>> shift) | ((solution[word + 1] ?? 0) << (32 - shift)) : solution[word]
      bits ^= (window ?? 0) & rows[slot * WORDS + w]
    }
    bits ^= bits >>> 16
    bits ^= bits >>> 8
    bits ^= bits >>> 4
    if (((0x6996 >>> (bits & 15)) & 1) ^ right[slot]) solution[slot >>> 5] |= 1 << (slot & 31)
  }
  return { solution, kept }
}
