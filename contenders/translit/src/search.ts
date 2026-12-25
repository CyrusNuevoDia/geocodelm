import { beamSearch } from "./beam.ts"
import { fold, keyOf } from "./fold.ts"
import { network, spell, type Weights } from "./net.ts"
import { LETTERS, type Trie } from "./trie.ts"
import { typoSearch } from "./typos.ts"

export type Candidate = { place: number; entry: number; sound: number; edits: number }

const FLOOR = 0.02 // share of every frame spread over all letters, which is what pays for a letter the network missed
const NO_SOUND = -40
export const NO_EDITS = 4

/** Finds places a query might mean, by sound (the network) and by spelling (edits). Scoring them is left to the ranker. */
export function searcher(trie: Trie, owner: ArrayLike<number>, logPrior: Float32Array, weights: Weights, readings: Map<string, string>, width = 200) {
  const net = network(weights)
  const beam = beamSearch(trie, width)
  const typos = typoSearch(trie)

  return (query: string) => {
    const folded = fold(query)
    const spelled = spell(folded, readings)
    const key = keyOf(folded)
    // The typo search only makes sense when nothing was lost in making the key.
    const latin = !/[^\x00-\u024f]/.test(folded)
    const byPlace = new Map<number, Candidate>()
    const at = (entry: number) => {
      const place = owner[entry]
      let c = byPlace.get(place)
      if (!c) byPlace.set(place, (c = { place, entry, sound: NO_SOUND, edits: NO_EDITS }))
      return c
    }

    const { emit, frames } = net(spelled)
    let kept = 0
    let free = 0 // log probability of the likeliest reading, whether or not it is a place
    for (let f = 0; f < frames; f++) {
      let top = 0
      for (let i = f * LETTERS; i < f * LETTERS + LETTERS; i++) if (emit[i] > top) top = emit[i]
      free += Math.log(top)
      if (emit[f * LETTERS] > 0.97) continue
      for (let i = 0; i < LETTERS; i++) emit[kept * LETTERS + i] = emit[f * LETTERS + i] * (1 - FLOOR) + FLOOR / LETTERS
      kept++
    }
    for (const { node, score } of beam(emit, kept, 1e-7))
      for (let e = trie.entry[node]; e >= 0; e = trie.chain[e]) {
        const c = at(e)
        const [high, low] = score > c.sound ? [score, c.sound] : [c.sound, score]
        if (score > c.sound) c.entry = e
        c.sound = high + Math.log1p(Math.exp(low - high))
      }
    if (latin && key)
      typos(key, key.length < 4 ? 1 : 2, (node, edits) => {
        for (let e = trie.entry[node]; e >= 0; e = trie.chain[e]) {
          const c = at(e)
          if (edits < c.edits) {
            c.edits = edits
            c.entry = e
          }
        }
      })
    const quick = (c: Candidate) => Math.max(c.sound, -3 * c.edits - 1) + logPrior[c.entry]
    const candidates = [...byPlace.values()].map((c) => [quick(c), c] as const).sort((a, b) => b[0] - a[0]).slice(0, 30).map(([, c]) => c)
    return { candidates, key, free, latin, words: folded ? folded.split(" ").length : 0 }
  }
}
