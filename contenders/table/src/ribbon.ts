// A static function over GF(2). Every stored bit is one linear equation over a 256-bit window of the solution, so a
// table of n bits takes about n bits, holds no keys, and answers noise for keys it was never given.
export const WORDS = 8
export const WIDTH = 32 * WORDS

export type Key = [number, number]

/** Two independent 32-bit hashes of a string. */
export function hashKey(s: string): Key {
  let a = 0x9e3779b1
  let b = 0x85ebca6b
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193)
    a ^= a >>> 15
    b = Math.imul(b + c, 0xcc9e2d51)
    b ^= b >>> 13
  }
  return [mix(a), mix(b ^ s.length)]
}

function mix(h: number): number {
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b)
  return (h ^ (h >>> 16)) >>> 0
}

/** Fills `row` with the window for bit `n` of a key and returns where the window starts. */
export function equation([a, b]: Key, n: number, size: number, row: Uint32Array): number {
  let h = mix(a + Math.imul(n + 1, 0x9e3779b9))
  const start = Math.floor((h / 2 ** 32) * (size - WIDTH))
  h ^= b
  for (let w = 0; w < WORDS; w++) row[w] = h = mix(h + 0x6d2b79f5)
  row[0] |= 1
  return start
}

export function ribbon(solution: Uint32Array) {
  const row = new Uint32Array(WORDS)
  const size = solution.length * 32
  return (key: Key, n: number): number => {
    const start = equation(key, n, size, row)
    const word = start >>> 5
    const shift = start & 31
    let bits = 0
    for (let w = 0; w < WORDS; w++) {
      const window = shift ? (solution[word + w] >>> shift) | (solution[word + w + 1] << (32 - shift)) : solution[word + w]
      bits ^= window & row[w]
    }
    bits ^= bits >>> 16
    bits ^= bits >>> 8
    bits ^= bits >>> 4
    return (0x6996 >>> (bits & 15)) & 1
  }
}
