import { fold } from "./towns.ts"

const LETTERS = 27, ENOUGH = 4000
/** a to z as 1 to 26, and everything else as the edge of a word. */
const letter = (code: number) => (code > 96 && code < 123 ? code - 96 : code > 64 && code < 91 ? code - 64 : 0)

/** Learns how a country spells its towns from their names, three letters at a time. The result says how likely some folded words are there, in nats. */
export function learnSpelling(names: string[]) {
  const three = new Uint16Array(LETTERS ** 3), two = new Uint32Array(LETTERS ** 2), one = new Uint32Array(LETTERS)
  const step = Math.max(1, Math.floor(names.length / ENOUGH))
  let all = 0
  for (let i = 0; i < names.length; i += step) {
    const name = /^[ -~]*$/.test(names[i]) ? names[i] : fold(names[i])
    for (let k = 0, a = 0, b = 0; k <= name.length; k++) {
      const c = k < name.length ? letter(name.charCodeAt(k)) : 0
      if (!b && !c) { a = 0; continue }
      three[(a * LETTERS + b) * LETTERS + c]++
      two[b * LETTERS + c]++
      one[c]++
      all++
      a = b
      b = c
    }
  }
  const starts = new Uint32Array(LETTERS ** 2), firsts = new Uint32Array(LETTERS)
  three.forEach((n, i) => (starts[Math.floor(i / LETTERS)] += n))
  two.forEach((n, i) => (firsts[Math.floor(i / LETTERS)] += n))
  return (words: string[]) => {
    let sum = 0
    for (const word of words) for (let k = 0, a = 0, b = 0; k <= word.length; k++) {
      const c = k < word.length ? letter(word.charCodeAt(k)) : 0
      const single = (one[c] + 1) / (all + LETTERS)
      const pair = (two[b * LETTERS + c] + 5 * single) / (firsts[b] + 5)
      sum += Math.log((three[(a * LETTERS + b) * LETTERS + c] + 5 * pair) / (starts[a * LETTERS + b] + 5))
      a = b
      b = c
    }
    return sum
  }
}
