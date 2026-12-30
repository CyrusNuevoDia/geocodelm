// Whether a search means a sight, "Eiffel Tower, Paris", or the town or area that was found for it.
import type { Found, Pack } from "../../../models/countries/engine/index.ts"
import type { Sight } from "../../../models/landmarks/index.ts"
import { landmarkTerm, logit, nearness, type World } from "./ranking.ts"
import { kilometres } from "../../core/src/places.ts"
import { plain } from "../../core/src/spelling.ts"
import { NET } from "./sight-weights.ts"

/** What a sight is weighed against. */
type Rival = { name: string; lat: number; lng: number; confidence: number; kind?: Found["kind"] | "sight" | "country"; covered?: number; size?: number; evidence?: Found["evidence"]; worldOwn?: boolean }
export type Seen = { sight: Sight; region: string | null; country: string; score: number; wins: boolean; confidence: number }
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
    passes: number, near?: { lat: number; lng: number }, limit = 1, world?: World, namedCountries?: string[]): Seen[] {
  const out: Seen[] = []
  const whole = plain(text), letters = (text.match(/\p{L}/gu) ?? []).length
  const strongWorld = world && world.confidence >= 0.5 ? world : null
  const worldRival = !!(strongWorld && rival && kilometres(strongWorld, rival) < SAME)
  const rivalSolid = !!(rival && !rival.worldOwn && rival.evidence?.exact && (rival.covered ?? 0) >= 0.99)
  const rivalFull = !!(rival && !rival.worldOwn && (rival.covered ?? 0) >= 0.99 && (rival.evidence?.exact || (rival.evidence?.edits ?? 2) <= 1))
  for (const { probability, matches } of asked) {
    for (const { sight, country, town, close, region } of matches) {
      const is = rival && plain(rival.name) === whole ? 1 : 0
      const features = [
        sight.covered, town, 1 - sight.covered - town, sight.views / 20, Math.max(-5, Math.min(5, sight.lead)) / 5, Math.min(4, sight.words) / 4, Math.min(1, letters / 20), Math.log(Math.max(0.001, probability)) / 7, /\p{Nd}/u.test(text) ? 1 : 0, /[,،、，]/u.test(text) ? 1 : 0,
        rival ? logit(rival.confidence) / 7 : 0, rival ? 0 : 1, (rival?.size ?? 3) / 7, is, rival?.covered ?? 0, rival?.kind === "area" ? 1 : 0, rival && kilometres(rival, sight) < SAME ? 1 : 0, is * (sight.views / 20), plain(sight.name) === whole ? 1 : 0, passes, sight.short ? 1 : 0, sight.alike < 1 ? 1 : 0, sight.alike, close, sight.common ? 1 : 0, ...(["town", "area", "stop", "nature"] as const).map((k) => (sight.kind === k ? 1 : 0)),
      ]
      let { score, sure } = judge(features)
      const exactFull = sight.covered >= 0.99 && sight.alike === 1 && !sight.short && !sight.common
      const famousLandmarkVsTinyTown = exactFull && sight.kind !== "town" && sight.views >= 15 &&
        !!rival && rival.kind === "town" && (rival.size ?? 0) < 4.3 && plain(sight.name) === whole
      if (strongWorld) {
        if (kilometres(strongWorld, sight) < SAME) {
          score += 2.2
          sure += 1.0
        } else if (worldRival && !rival?.worldOwn && !famousLandmarkVsTinyTown) {
          score -= sight.kind === "town" || sight.covered < 0.85 ? 3.2 : 1.8
        }
      }
      // Partial area/town or tiny-coverage sight shouldn't hijack a full-coverage exact or 1-edit pack match.
      if (rivalFull && sight.covered < 0.85 && (sight.kind === "area" || sight.kind === "town")) score -= 4.0
      else if (rivalFull && sight.covered < 0.5 && town < 0.25) score -= 4.0
      else if (rivalSolid && sight.covered < 0.85 && town < 0.25) score -= 2.4
      // A fuzzy phonetic sight shouldn't hijack a high-coverage pack match unless world corroborates the sight.
      if (sight.alike < 1 && rival && !rival.worldOwn && (rival.covered ?? 0) >= 0.85 && !(strongWorld && kilometres(strongWorld, sight) < SAME)) score -= 3.0
      if (namedCountries?.length && !namedCountries.includes(country) && sight.covered < 0.85) score -= 2.5
      if (famousLandmarkVsTinyTown) {
        score += 2.5
        sure += 1.0
      }
      if (exactFull && sight.views >= 12 && sight.kind !== "town" && (!rival || rival.kind === "sight" || (rival.size ?? 0) < 4.5))
        score += (sight.views - 12) * 0.25
      if (exactFull && rival) {
        // An unverified 5-bit world-only echo, fuzzy pack match, or partial pack match
        // shouldn't outrank a full-coverage 28-bit exact sight match.
        if (rival.worldOwn && !world?.verified && (world?.name === text.trim() || plain(world?.name ?? "") === whole) && (sight.kind !== "town" || sight.views >= 10)) {
          score = Math.max(score + 2.4, 2.0)
          sure = Math.max(sure + 1.0, 0.5)
        } else if (rival.worldOwn && (world?.name === text.trim() || plain(world?.name ?? "") === whole) && (sight.kind !== "town" || sight.views >= 12)) {
          score += 2.4
          sure += 1.0
        } else if (!rival.worldOwn && ((rival.covered ?? 1) < 0.85 || (rival.evidence?.edits ?? 0) >= 2 || ((rival.evidence?.edits ?? 0) === 1 && !worldRival))) {
          score += 1.8
          sure += 0.9
        } else if (probability <= 0.0011 && (!rivalSolid || (rival.confidence < 0.7 && sight.kind !== "town"))) {
          // Rare-index sights get probability=0.001, which strongly penalizes features[7]; offset when exactFull.
          score += 1.2
          sure += 0.6
        }
      } else if (exactFull && !rival && probability <= 0.0011) {
        score += 1.0
        sure += 0.5
      }
      // A standalone landmark may omit the type in its stored name. With
      // address fields, the trailing town can disambiguate a namesake.
      if (!/[,،、，\p{Nd}]/u.test(text) && sight.kind !== "town" && sight.kind !== "area" && !sight.short && !sight.common &&
          sight.alike === 1 && sight.covered >= 0.45 && sight.lead > 0 &&
          landmarkTerm(plain(sight.rest)) && !rivalFull && !worldRival) {
        score += 2
        sure += 1.5
      }
      out.push({ sight, country, region, score: score + nearness(sight, near), wins: score > 0, confidence: 1 / (1 + Math.exp(-sure)) })
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, Math.max(MOST, 2 * limit))
}
