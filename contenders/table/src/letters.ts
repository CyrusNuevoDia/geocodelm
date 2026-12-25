// How surprising a string is as a place name: an order-3 letter model counted from the stored names themselves.
const SIDE = 28 // space and edges, a-z
const codeOf = (s: string, i: number) => {
  const c = s.charCodeAt(i) - 96
  return c > 0 && c < 27 ? c : 0
}

export function letterModel(names: Iterable<string>) {
  const counts = new Uint32Array(SIDE ** 4)
  const totals = new Uint32Array(SIDE ** 3)
  const walk = (s: string, visit: (context: number, letter: number) => void) => {
    let context = 27 * SIDE * SIDE + 27 * SIDE + 27
    for (let i = 0; i <= s.length; i++) {
      const letter = i < s.length ? codeOf(s, i) : 27
      visit(context, letter)
      context = (context % (SIDE * SIDE)) * SIDE + letter
    }
  }
  for (const name of names) walk(name, (context, letter) => { counts[context * SIDE + letter]++; totals[context]++ })

  /** Bits the model needs to spell `s`. */
  return (s: string): number => {
    let bits = 0
    walk(s, (context, letter) => { bits -= Math.log2((counts[context * SIDE + letter] + 0.02) / (totals[context] + 0.56)) })
    return bits
  }
}
