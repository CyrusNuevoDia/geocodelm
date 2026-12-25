// Prefix code for a place's population rank: which doubling it falls in, then the offset inside it.
const FIRST = 3

/** Bits that spell `rank`, given the code word of each doubling. */
export function encodeRank(rank: number, codes: string[]): string {
  const doubling = 31 - Math.clz32(rank + (1 << FIRST))
  return codes[doubling - FIRST] + (rank + (1 << FIRST) - (1 << doubling)).toString(2).padStart(doubling, "0").slice(-doubling)
}

export const doublingOf = (rank: number) => 31 - Math.clz32(rank + (1 << FIRST)) - FIRST

export function decodeRank(next: () => number, codes: string[]): number {
  let word = ""
  let doubling = -1
  while (doubling < 0) {
    word += next()
    doubling = codes.indexOf(word)
  }
  doubling += FIRST
  let offset = 0
  for (let i = 0; i < doubling; i++) offset = offset * 2 + next()
  return offset + (1 << doubling) - (1 << FIRST)
}

export function huffman(counts: number[]): string[] {
  const codes = counts.map(() => "")
  let nodes = counts.map((count, i) => ({ count, members: [i] }))
  while (nodes.length > 1) {
    nodes.sort((a, b) => b.count - a.count)
    const [one, zero] = [nodes.pop()!, nodes.pop()!]
    for (const i of one.members) codes[i] = "1" + codes[i]
    for (const i of zero.members) codes[i] = "0" + codes[i]
    nodes.push({ count: one.count + zero.count, members: [...one.members, ...zero.members] })
  }
  return codes
}
