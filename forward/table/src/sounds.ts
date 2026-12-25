import { channel, type Lexicon, type Rule, UNIT } from "./channel.ts"
import type { Pool } from "./forms.ts"
import type { Kernel } from "./kernel.ts"
import { CHANNELS, channelOf, HAN, KANJI, symbols } from "./symbols.ts"

export const parseReadings = (text: string) =>
  new Map(text.split("\n").flatMap((line) => [...line.slice(line.indexOf(" ") + 1)].map((han) => [han, line.slice(0, line.indexOf(" "))] as const)))

function parseRules(text: string): Rule[] {
  return text.split("\n\n").flatMap((block) => {
    const [channel, ...lines] = block.split("\n")
    return lines.flatMap((line) => {
      const [query, ...rules] = line.split("\t")
      return rules.map((rule): Rule => [+channel, query, rule.slice(0, -1), (rule.charCodeAt(rule.length - 1) - 48) / 4])
    })
  })
}

/** In bits. Totals have to fit in a byte of quarter bits. */
const LIMIT = 62
const TIERS = [1000, 4000, 12000, 40000, 100000, Infinity]
/**
 * Finds names that a query could be a rendering of, in any language or script. The costs of writing one chunk of letters for another
 * were learned from the training aliases by expectation maximisation (lab/em.ts).
 */
export function openSounds(kernel: Kernel, text: string, chinese: Map<string, string>, japanese: Map<string, string>, names: Pool, populations: Float32Array, prior: number) {
  const engine = channel(kernel, parseRules(text), CHANNELS)
  const everyone = Math.log2(populations.length * 23000)
  const costs = new Uint8Array(populations.length)
  for (let i = 0; i < costs.length; i++) costs[i] = Math.min(255, Math.max(0, Math.round(UNIT * prior * (everyone - Math.log2(populations[i] + 100)))))
  const cheapest = Uint8Array.from(costs).sort()
  const { codes, starts, places, count } = names
  const stored = { codes: kernel.store(codes.subarray(0, starts[count])), starts: kernel.store(starts.subarray(0, count + 1)), places: kernel.store(places.subarray(0, count)) }
  let above = -1
  // Big places first: matches among them tighten the limit for the rest.
  const tiers: Lexicon[] = TIERS.map((rank) => {
    const ceiling = cheapest[Math.min(rank, cheapest.length) - 1]
    const ids = new Uint32Array(count)
    let n = 0
    for (let id = 0; id < count; id++) if (costs[places[id]] > above && costs[places[id]] <= ceiling) ids[n++] = id
    above = ceiling
    return engine.lexicon(stored, ids.subarray(0, n), costs)
  })
  const read = (s: string, readings: Map<string, string>) => [...s].map((c) => readings.get(c) ?? c).join("")

  function views(s: string): [letters: string, channel: number, extra: number][] {
    const script = channelOf(s)
    if (script === HAN) return [[read(s, chinese), HAN, 0], [read(s, japanese), KANJI, 1.5]]
    return [[s, script, 0]]
  }

  /** The likeliest places with their costs in bits, prior included. Those that cost more than `par` aren't worth finding. */
  return (query: string, par: number) => {
    const s = symbols(query)
    if (!s) return []
    engine.begin(8, Math.min(LIMIT, par))
    for (const [letters, script, extra] of views(s)) {
      const n = engine.prepare(letters, script, extra)
      for (const tier of tiers) engine.search(tier, n)
    }
    return engine.matches()
  }
}
