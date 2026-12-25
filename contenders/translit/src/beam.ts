import { LETTERS, type Trie } from "./trie.ts"

export type Match = { node: number; score: number }

/**
 * CTC prefix search held to the keys in the trie. `emit` is frames x 37 probabilities with "nothing" at 0;
 * every entry must be above zero, because that floor is what pays for typos.
 */
export function beamSearch(trie: Trie, width: number) {
  const { child, next, char, best, entry } = trie
  const slotOf = new Int32Array(trie.size)
  const CAP = width * LETTERS + LETTERS
  let nodes = new Int32Array(CAP)
  let blank = new Float64Array(CAP)
  let letter = new Float64Array(CAP)
  let nodes2 = new Int32Array(CAP)
  let blank2 = new Float64Array(CAP)
  let letter2 = new Float64Array(CAP)
  const rank = new Float32Array(CAP)
  const histogram = new Int32Array(256)

  return (emit: Float32Array, frames: number, floor: number): Match[] => {
    let count = 1
    nodes[0] = 0
    blank[0] = 1
    letter[0] = 0
    let logScale = 0
    for (let f = 0; f < frames; f++) {
      const row = f * LETTERS
      const pBlank = emit[row]
      let made = 0
      const touch = (node: number) => {
        let s = slotOf[node]
        if (s < made && nodes2[s] === node) return s
        s = made++
        slotOf[node] = s
        nodes2[s] = node
        blank2[s] = letter2[s] = 0
        return s
      }
      for (let i = 0; i < count; i++) {
        const node = nodes[i]
        const total = blank[i] + letter[i]
        const s = touch(node)
        blank2[s] += total * pBlank
        const own = char[node]
        if (own) letter2[s] += letter[i] * emit[row + own]
        for (let c = child[node]; c; c = next[c]) {
          const p = emit[row + char[c]] * (char[c] === own ? blank[i] : total)
          if (p > floor) letter2[touch(c)] += p
        }
      }
      // Keep the `width` most promising prefixes, counting the best place still reachable from each.
      let top = 0
      for (let i = 0; i < made; i++) {
        rank[i] = (blank2[i] + letter2[i]) * best[nodes2[i]]
        if (rank[i] > top) top = rank[i]
      }
      let cut = 0
      if (made > width) {
        histogram.fill(0)
        const base = Math.log2(top)
        for (let i = 0; i < made; i++) histogram[Math.min(255, ((base - Math.log2(rank[i])) * 8) | 0)]++
        let kept = 0
        let b = 0
        while (b < 255 && kept + histogram[b] <= width) kept += histogram[b++]
        cut = 2 ** (base - b / 8)
      }
      count = 0
      const scale = 1 / top
      logScale += Math.log(top)
      for (let i = 0; i < made; i++)
        if (rank[i] >= cut && rank[i] > 0) {
          nodes2[count] = nodes2[i]
          blank2[count] = blank2[i] * scale
          letter2[count++] = letter2[i] * scale
        }
      ;[nodes, nodes2, blank, blank2, letter, letter2] = [nodes2, nodes, blank2, blank, letter2, letter]
    }
    const matches: Match[] = []
    for (let i = 0; i < count; i++) if (entry[nodes[i]] >= 0) matches.push({ node: nodes[i], score: Math.log(blank[i] + letter[i]) + logScale })
    return matches
  }
}
