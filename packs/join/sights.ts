// Whether a search means a sight, "Eiffel Tower, Paris", or the town or area that was found for it.
import type { Found, Pack } from "../engine/index.ts"
import type { Sight } from "../sights/index.ts"
import { kilometres, logit, nearness } from "./choose.ts"
import { plain } from "./marks.ts"
import { NET } from "./sight-weights.ts"

/** What a sight is weighed against. */
type Rival = { name: string; lat: number; lng: number; confidence: number; kind?: Found["kind"] | "sight" | "country"; covered?: number; size?: number }
export type Seen = { sight: Sight; region: string | null; country: string; features: number[]; score: number; wins: boolean; confidence: number }
/** Told of every choice, for build/fit-sights.py. */
export type Watch = (text: string, sights: Seen[], rival: Rival | undefined) => void
export const NAMES = ["explained by its name", "explained by the town around it", "left over", "views", "lead", "words", "letters", "country's chance", "digits", "commas", "rival's confidence", "no rival", "rival's size", "rival is the text", "rival explains", "rival is an area", "rival is there too", "rival is the text, and views", "name is the text", "taken for a place", "three letters", "only alike", "how much alike", "near that town", "a common word", "a town", "an area", "an airport or station", "nature"] as const

const AROUND = 60 // km from a sight to a town that is named with it
const SAME = 25
const MOST = 8
let english: Intl.DisplayNames | undefined
/** A small network: what speaks for a sight, against 0 for the rival, and the logit that it's right. */
function judge(features: number[]) {
  const size = features.length, units = NET.bias.length
  let [score, sure] = NET.last
  for (let u = 0; u < units; u++) {
    let x = NET.bias[u]
    for (let i = 0; i < size; i++) x += NET.first[u * size + i] * features[i]
    x /= 1 + Math.exp(-x)
    score += x * NET.score[u]
    sure += x * NET.sure[u]
  }
  return { score, sure }
}

/** Keep the few matching rows through the rare and world passes. A Worker can evict
 * the country as soon as these features have been computed. */
export function observe(pack: Pack, sights: Sight[], limit: number) {
  const around = new Map<string, Found[]>()
  const country = pack.country
  return sights.slice(0, Math.max(3 * MOST, 2 * limit)).map((sight) => {
    const { rest } = sight
    let town = 0, close = 0, region: string | null | undefined
    if (/\p{L}/u.test(rest)) {
      const found = around.get(rest) ?? around.set(rest, pack.find(rest, 3)).get(rest)!
      for (const f of found) {
        const far = kilometres(f, sight), is = far < AROUND || (f.kind === "area" && !f.region && (f.name === (region ??= pack.regionAt(sight.lat, sight.lng)) || plain(f.name) === plain((english ??= new Intl.DisplayNames("en", { type: "region" })).of(country)!)))
        if (is) town = Math.max(town, f.covered * (1 - sight.covered))
        if (f.kind !== "area" || f.region) close = Math.max(close, f.covered * Math.exp(-far / 10))
      }
    }
    return { sight, country, town, close, region: region ?? pack.regionAt(sight.lat, sight.lng) }
  })
}

/** Only the rival and the country's probability change between passes. */
export function weigh(text: string, asked: { probability: number; matches: ReturnType<typeof observe> }[], rival: Rival | undefined,
    passes: number, near?: { lat: number; lng: number }, limit = 1): Seen[] {
  const out: Seen[] = []
  const whole = plain(text), letters = (text.match(/\p{L}/gu) ?? []).length
  for (const { probability, matches } of asked) {
    for (const { sight, country, town, close, region } of matches) {
      const is = rival && plain(rival.name) === whole ? 1 : 0
      const features = [
        sight.covered, town, 1 - sight.covered - town, sight.views / 20, Math.max(-5, Math.min(5, sight.lead)) / 5, Math.min(4, sight.words) / 4, Math.min(1, letters / 20), Math.log(Math.max(0.001, probability)) / 7, /\p{Nd}/u.test(text) ? 1 : 0, /[,،、，]/u.test(text) ? 1 : 0,
        rival ? logit(rival.confidence) / 7 : 0, rival ? 0 : 1, (rival?.size ?? 3) / 7, is, rival?.covered ?? 0, rival?.kind === "area" ? 1 : 0, rival && kilometres(rival, sight) < SAME ? 1 : 0, is * (sight.views / 20), plain(sight.name) === whole ? 1 : 0, passes, sight.short ? 1 : 0, sight.alike < 1 ? 1 : 0, sight.alike, close, sight.common ? 1 : 0, ...(["town", "area", "stop", "nature"] as const).map((k) => (sight.kind === k ? 1 : 0)),
      ]
      const { score, sure } = judge(features)
      out.push({ sight, country, region, features, score: score + nearness(sight, near), wins: score > 0, confidence: 1 / (1 + Math.exp(-sure)) })
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, Math.max(MOST, 2 * limit))
}
