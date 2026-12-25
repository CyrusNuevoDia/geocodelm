/** Letter 4-gram model of place names, counted from the stored names at startup. It says how name-like a string is by chance alone. */
export class LetterModel {
  private counts = [new Uint32Array(1 << 5), new Uint32Array(1 << 10), new Uint32Array(1 << 15), new Uint32Array(1 << 20)]

  /** Codes must be below 32; 0 marks both ends of a name. */
  add(codes: ArrayLike<number>, length: number) {
    const [one, two, three, four] = this.counts
    let key = 0
    for (let i = 0; i <= length; i++) {
      key = ((key << 5) | (i < length ? codes[i] & 31 : 0)) & 0xfffff
      one[key & 31]++
      two[key & 1023]++
      three[key & 32767]++
      four[key]++
    }
  }

  /** Nats needed to spell the string, end included (Witten-Bell smoothing). */
  cost(codes: ArrayLike<number>) {
    let total = 0
    let key = 0
    for (let i = 0; i <= codes.length; i++) {
      key = ((key << 5) | (i < codes.length ? codes[i] & 31 : 0)) & 0xfffff
      let p = 1 / 32
      for (let order = 0; order < 4; order++) {
        const counts = this.counts[order]
        const context = key & (counts.length - 1) & ~31
        let seen = 0
        let kinds = 0
        for (let c = context; c < context + 32; c++) {
          seen += counts[c]
          kinds += +(counts[c] > 0)
        }
        if (!seen) break
        p = (counts[context | (key & 31)] + kinds * p) / (seen + kinds)
      }
      total -= Math.log(p)
    }
    return total
  }
}
