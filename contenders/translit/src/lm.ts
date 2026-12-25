import { letter } from "./trie.ts"

const N = 37
const code = (c: number) => (c === 32 ? 0 : letter(c))

/**
 * How much a query looks like some place name, known or not: letter 4-grams counted from the stored names.
 * A typo makes letter runs no name has, while a made-up name does not, so this tells the two apart.
 */
export function nameModel(names: string[]) {
  const counts = [new Uint32Array(N), new Uint32Array(N ** 2), new Uint32Array(N ** 3), new Uint32Array(N ** 4)]
  for (const name of names) {
    let context = 0
    for (let i = 0; i <= name.length; i++) {
      context = (context * N + (i < name.length ? code(name.charCodeAt(i)) : 0)) % N ** 4
      counts[0][context % N]++
      counts[1][context % N ** 2]++
      counts[2][context % N ** 3]++
      counts[3][context]++
    }
  }
  const totals = counts.map((c) => {
    const sums = new Uint32Array(c.length / N)
    const kinds = new Uint8Array(c.length / N)
    for (let i = 0; i < c.length; i++)
      if (c[i]) {
        sums[(i / N) | 0] += c[i]
        kinds[(i / N) | 0]++
      }
    return { sums, kinds }
  })
  return (query: string) => {
    let context = 0
    let total = 0
    let worst = 0
    for (let i = 0; i <= query.length; i++) {
      context = (context * N + (i < query.length ? code(query.charCodeAt(i)) : 0)) % N ** 4
      let p = 1 / N
      for (let order = 0; order < 4; order++) {
        const at = context % N ** (order + 1)
        const { sums, kinds } = totals[order]
        const before = (at / N) | 0
        if (sums[before]) p = (counts[order][at] + kinds[before] * p) / (sums[before] + kinds[before])
      }
      const cost = Math.log(p)
      total += cost
      if (cost < worst) worst = cost
    }
    return { total, worst }
  }
}
