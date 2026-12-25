// Matches a query nobody stored: the place whose spelling, changed the way aliases and typos change, best explains it.
import { letterModel } from "./letters.ts"
import { channel, type Lexicon, type Rule } from "./search.ts"
import { CHANNELS, channelOf, HAN, KANJI, LATIN, symbols, TYPOS } from "./symbols.ts"
import { typoRules } from "./typo.ts"

export type Model = { rules: Rule[]; chinese: Map<string, string>; japanese: Map<string, string> }
/** Places in order of population. `spellings` may include stored aliases, from `own[rank]` on. */
export type Gazetteer = { spellings: string[][]; own: number[]; populations: ArrayLike<number>; aliases: ArrayLike<number> }
export type Guess = { rank: number; surplus: number }

export const TIERS = [1000, 4000, 12000, 40000, 100000, Infinity]
const REACH = 4 // tiers searched for aliases; smaller places have few, and looking costs time
const FAMILIAR = 0.8 // how much of a made-up name's surprise counts as evidence for a match
export const LEAST = -1 // surplus bits below which a Latin guess is not worth making
const STEPS = [30, 45, 62]

export const settings = { typo: 0, extraTypo: 6, population: 0.8, aliases: 1, familiar: FAMILIAR, least: LEAST, japanese: 1.5 }

export function matcher(module: WebAssembly.Module, model: Model, { spellings, own, populations, aliases }: Gazetteer) {
  const engine = channel(module, [...model.rules, ...typoRules(TYPOS)], CHANNELS)
  const surprise = letterModel(spellings.map((s) => s[0] ?? ""))
  const everyone = Math.log2(populations.length * 23000)
  const priors = [
    (rank: number) => Math.max(0, everyone + 1 - settings.population * (Math.log2(populations[rank] + 100) - 0) - settings.aliases * Math.log2(aliases[rank] + 0.3)),
    (rank: number, extra: boolean) => Math.max(0, everyone - Math.log2(populations[rank] + 100) + (extra ? settings.extraTypo : 0)),
  ]
  let from = 0
  const tiers: Lexicon[] = TIERS.map((end) => {
    const forms: string[] = []
    const owners: number[] = []
    const extras: boolean[] = []
    for (; from < Math.min(end, spellings.length); from++)
      spellings[from].forEach((form, i) => {
        forms.push(form)
        owners.push(from)
        extras.push(i >= own[from])
      })
    return engine.lexicon(forms, owners, priors.map((prior) => (k: number) => prior(owners[k], extras[k])))
  })
  const read = (s: string, readings: Map<string, string>) => [...s].map((c) => readings.get(c) ?? c).join("")

  /** Ways to read the query: letters, channel, prior, and bits against that reading. */
  function views(s: string): [string, number, number, number][] {
    const script = channelOf(s)
    if (script === LATIN) return [[s, LATIN, 0, 0], [s, TYPOS, 1, settings.typo]]
    if (script === HAN) return [[read(s, model.chinese), HAN, 0, 0], [read(s, model.japanese), KANJI, 0, settings.japanese]]
    return [[s, script, 0, 0]]
  }

  return {
    engine,
    views,
    /** Bits a made-up name would need to spell this, which a match has to beat. */
    par: (s: string) => (channelOf(s) === LATIN ? settings.familiar * surprise(s) : 4 * s.length + 20),

    /** Up to `keep` places, best first. `surplus` is the bits by which each beats a made-up name. */
    guess(text: string, keep: number): Guess[] {
      const s = symbols(text)
      if (!s) return []
      const latin = channelOf(s) === LATIN
      const par = this.par(s)
      for (const limit of latin ? [Math.min(STEPS[2], par - settings.least)] : STEPS) {
        engine.begin(keep, limit)
        for (const [letters, script, prior, extra] of views(s)) {
          const n = engine.prepare(letters, script, extra)
          for (const tier of prior ? tiers : tiers.slice(0, REACH)) engine.search(tier, prior, n)
        }
        const found = engine.matches()
        if (found.length) return found.map(({ place, cost }) => ({ rank: place, surplus: par - cost }))
      }
      return []
    },
  }
}
