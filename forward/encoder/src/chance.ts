/** Tokens as the letter model sees them: 1-26 are a-z, 27 a gap, 28 a digit, 29 anything else. As in train/prep.ts, 2 and 3 are the space and comma, and a-z start at 4. */
const kind = (token: number) => (token < 4 ? 27 : token < 30 ? token - 3 : token < 40 ? 28 : 29)

export const CLASSES = Uint8Array.from({ length: 1 << 16 }, (_, token) => kind(token))
/** The tables hold every run of 1 to 4 letters, five bits a letter. */
export const TABLES = [5, 10, 15, 20].map((bits) => 1 << bits)

/** Letter 4-gram model of place names, from tally() in engine.c. It says how name-like a string is by chance alone. */
export function openChance(all: Uint32Array) {
  let at = 0
  const counts = TABLES.map((size) => all.subarray(at, (at += size)))
  /** Nats needed to spell some tokens and stop (Witten-Bell smoothing). */
  return (tokens: ArrayLike<number>, from: number, to: number) => {
    let total = 0
    let key = 0
    for (let i = from; i <= to; i++) {
      key = ((key << 5) | (i < to ? kind(tokens[i]) : 0)) & 0xfffff
      let p = 1 / 32
      for (const table of counts) {
        const context = key & (table.length - 1) & ~31
        let seen = 0
        let kinds = 0
        for (let c = context; c < context + 32; c++) {
          seen += table[c]
          kinds += +(table[c] > 0)
        }
        if (!seen) break
        p = (table[context | (key & 31)] + kinds * p) / (seen + kinds)
      }
      total -= Math.log(p)
    }
    return total
  }
}
