// Which answer wins, and how sure it is. Pure, so that build/fit.ts can replay saved answers through it.
import type { Found } from "../engine/index.ts"
import type { Route } from "../router/src/index.ts"
import { plain } from "./marks.ts"
import { ABSTENTION, NEAR, type Weights } from "./weights.ts"

/** What the package for the whole world says. */
export type World = { name: string; region?: string | null; country: string; lat: number; lng: number; confidence: number } | null
/** One country's answers, best first, and the chance the router gives the country. */
export type Asked = { country: string; probability: number; found: Found[] }
/** Signs that the text may name no place: how many of the router's bars let it through (0 to 1), its letters and digits, and a silent world package. */
export type Doubt = { passes: number; text: string; silent: boolean }
type Choice = Omit<Found, "kind" | "covered" | "region"> & { kind?: Found["kind"]; region?: string | null }
export type Scored = { place: Choice; score: number; features: number[]; sure: number[] }

/** Open countries until the router's chances add up to this, three at most. */
export const ENOUGH = 0.8
const MOST = 3
const SAME = 25 // km

export function logit(p: number) {
  const inside = Math.max(0.001, Math.min(0.999, p))
  return Math.log(inside / (1 - inside))
}
const dot = (a: number[], b: number[]) => a.reduce((sum, x, i) => sum + x * (b[i] ?? 0), 0)

/** The countries to ask: the router's, those that the text names, and the one that the world package answers with. */
export function countriesFor(routes: Route[], world: World, enough = ENOUGH, most = MOST, named: Route[] = []): Route[] {
  const out: Route[] = [], sure = named.reduce((sum, n) => sum + n.probability, 0)
  // A text that names its country hardly needs the router.
  if (sure < enough) for (let i = 0, sum = 0; i < routes.length && i < most && (!i || sum < enough); i++) sum += (out.push(routes[i]), routes[i].probability)
  const chanceOf = (country: string) => routes.find((r) => r.country === country)?.probability ?? 0
  for (const { country, probability } of named) {
    const known = out.findIndex((r) => r.country === country)
    out.splice(known < 0 ? out.length : known, 1, { country, probability: Math.max(probability, chanceOf(country)) })
  }
  if (world && !out.some((r) => r.country === world.country)) out.push({ country: world.country, probability: Math.max(0.001, chanceOf(world.country) * (sure < enough ? 1 : 1 - sure)) })
  return out
}

/** Log odds of a pack's answers. The pack's order is better than its confidences, so none is surer than the one before it. */
export function odds(found: Found[]) {
  let least = Infinity
  return found.map((f) => (least = Math.min(least - 0.01, logit(f.confidence))))
}

type Point = { lat: number; lng: number }
/** What a place gains by lying near the caller's point. */
export const nearness = (place: Point, near?: Point) => (near ? NEAR.gain * Math.exp(-kilometres(place, near) / NEAR.km) : 0)

/** Every place found, best first. */
export function choose(asked: Asked[], world: World, doubt: Doubt, { rank, sure }: Weights, near?: Point): (Scored & { confidence: number })[] {
  const list: Scored[] = []
  const add = (place: Choice, probability: number, own: boolean, first: number, covered: number, sureness: number) => {
    const at = world && !own && kilometres(place, world) < SAME ? 1 : 0
    const agrees = world && world.country === place.country ? 1 : 0
    const w = world ? logit(world.confidence) : 0
    const features = [Math.log(Math.max(0.001, probability)), sureness, own ? 0 : covered, place.kind === "postcode" ? 1 : 0, place.kind === "area" ? 1 : 0, first, agrees, agrees * w, at, at * w, own ? 1 : 0, own ? w : 0]
    list.push({ place, score: dot(features, rank) + nearness(place, near), features, sure: [] })
  }
  for (const { probability, found } of asked) {
    const sureness = odds(found)
    found.forEach((f, i) => add(f, probability, false, i ? 0 : 1, f.covered, sureness[i]))
  }
  // The world package's own answer stands only where its country's pack has nothing there.
  if (world && !list.some((c) => kilometres(c.place, world) < SAME)) add(world, asked.find((a) => a.country === world.country)?.probability ?? 0, true, 0, 0, 0)
  list.sort((a, b) => b.score - a.score)
  const letters = (doubt.text.match(/\p{L}/gu) ?? []).length, digits = (doubt.text.match(/\p{Nd}/gu) ?? []).length
  const doubts = [doubt.passes, doubt.passes ? 0 : 1, doubt.silent ? 1 : 0, world ? logit(world.confidence) : 0, Math.min(1, letters / 20), digits ? 1 : 0, digits && !letters ? 1 : 0, /[\s,]/u.test(doubt.text.trim()) ? 0 : 1]
  const total = list.reduce((sum, c) => sum + Math.exp(c.score - list[0].score), 0)
  return list.map((c) => {
    // The chance among all candidates, counting those of the same place together.
    const same = list.reduce((sum, o) => sum + (o === c || kilometres(o.place, c.place) < SAME ? Math.exp(o.score - list[0].score) : 0), 0) / total
    c.sure = [1, logit(same), ...c.features, ...doubts]
    return { ...c, confidence: 1 / (1 + Math.exp(-dot(c.sure, sure))) }
  })
}

const RADIANS = Math.PI / 180
export function kilometres(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const h = Math.sin(((b.lat - a.lat) * RADIANS) / 2) ** 2 + Math.cos(a.lat * RADIANS) * Math.cos(b.lat * RADIANS) * Math.sin(((b.lng - a.lng) * RADIANS) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)))
}

/** Inputs retained while ranking, before formatting and rounding. A country hint bypasses the router. */
export type GateAnswer = NonNullable<World> & {
  kind?: Found["kind"] | "sight" | "country"
  size?: number
  covered?: number
  evidence?: Found["evidence"]
  nothing?: number
  passes?: number
  hasCountryMark?: boolean
  hasStateMark?: boolean
  hasCityMark?: boolean
  worldAgrees?: boolean
  isGivenCountry?: boolean
}

// A sight search can be located by its surrounding town even when no sight wins.
// Treat geographic nouns as evidence for that interpretation, never as a bypass.
const geographic = /\b(?:airports?|railway|stations?|terminal|port|harbou?r|pier|bridges?|parks?|gardens?|square|market|street|road|avenue|plaza|beach|island|lake|mountain|volcano|river|valley|falls|national|museums?|gallery|university|college|stadium|speedway|arena|hall|tower|castle|fort|palace|temple|cathedral|church|mosque|monastery|hotel|hospital|zoo|aquarium|monument|memorial|theat(?:er|re)|brewery|factory|centre|center|county|district|province|region|city|town|village|aeroport|aeroporto|aeropuerto|flughafen|flugplatz|bahnhof|gare|stazione|estacion|estacao|puente|pont|brucke|musee|museo|muzeum|museu|cathedrale|catedral|duomo|eglise|iglesia|chiesa|kirche|schloss|teatro|staatstheater|parque|parc|platz|piazza|universite|universidad|universitat)\b|机场|機場|空港|博物[馆館]|美術館|火[车車]站|大[學学]|教堂|大聖堂|公[园園]|קתדרל|כנסי[יה]|מוזיאון/u

const numberedLabel = /^[a-z]+\d* \d+$/

export function abstentionFeatures(input: string, answer: GateAnswer) {
  const text = input.toLowerCase()
  const { nothing = 0, passes = 1, covered = 0, evidence, name, kind, size = 0 } = answer
  const letters = (text.match(/\p{L}/gu) ?? []).length
  const digits = (text.match(/\p{Nd}/gu) ?? []).length
  const query = plain(text), match = plain(name)
  const same = query === match, starts = query.startsWith(match + " "), ends = query.endsWith(" " + match)
  const sight = kind === "sight", area = kind === "area", full = covered >= 0.999
  const codeOnly = !!evidence?.codeOnly || (kind === "postcode" && !covered && letters > 0)
  const marked = answer.hasCountryMark || answer.hasStateMark || answer.hasCityMark
  const comma = /[,،、，]/.test(text)
  const nonLatin = /[^\p{Script=Latin}\P{L}]/u.test(text)
  // Folding punctuation into spaces would turn a single hyphenated name into a pair.
  const words = text.trim().split(/\s+/).length
  const single = words === 1, pair = words === 2 && !comma && !digits
  const unmarked = !comma && !marked && !digits
  const partial = unmarked && !same && !sight && !single
  const label = numberedLabel.test(query)
  const router = Math.log(Math.max(1e-8, nothing) / Math.max(1e-8, 1 - nothing)) / 10
  return [
    1, router, passes, logit(answer.confidence) / 7, covered, +!!evidence?.exact, (evidence?.edits ?? 0) / 2,
    +!!evidence?.guessedCode, +!!evidence?.farCode, +codeOnly, +(kind === "postcode"), +sight,
    +!!answer.hasCountryMark, +!!answer.hasStateMark, +!!answer.hasCityMark, +!!answer.worldAgrees,
    digits / Math.max(1, digits + letters), Math.min(1, letters / 20), size / 8, +!!answer.isGivenCountry,
    +(unmarked && !evidence), +(unmarked && full && !same && pair), +(single && letters <= 3),
    +(sight && size < 5), +(geographic.test(match) && !geographic.test(query)),
    +same, +starts, +ends, +!!digits, +!!letters, +comma,
    +(kind === "country"), +area, +!!answer.region, +!!evidence, +!!evidence?.postcode,
    +/^\d{6}$/.test(query), +/^\d{5}(?: \d{4})?$/.test(query),
    match.length / Math.max(query.length, match.length, 1),
    +nonLatin, +single, +pair, +(words >= 3), +(pair && !same && unmarked), +(pair && !same && (starts || ends)),
    +(size > 0 && same),
    // For sights, size is log10 annual views. Keep popularity separate from town population.
    +(sight && full), sight ? size / 6 : 0, +(area && full),
    +(!evidence && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)),
    +(query.slice(0, 2) === match.slice(0, 2)), +/^\s*(?:=|<[^>]+>\s*$)/.test(text),
    +(partial && pair), +(partial && !nonLatin), +(single && !!answer.worldAgrees),
    +(single && size >= 4), +(single && query.includes(" ")), +geographic.test(query),
    +(partial && pair && query.includes(match)), +(partial && words > 2 && !full), +(partial && !full && !query.includes(match)),
    +(!single && sight && match.length < query.length / 2), +(single && !size),
    // Distinguish postal evidence from dates, product labels and measurements.
    +/^\p{L}+ \d{4,6}$/u.test(query), +/^\d{2}(?:0[1-9]|1[012])(?:0[1-9]|[12]\d|3[01])$/.test(query),
    +/\(\d+\)/.test(text), +(label && !marked && !starts), +/^\d+ [a-z]{1,3}( |$)/.test(query),
    +(area && /^\d+$/.test(query)), +/^\d+\s*(?:[kmgpt]i?b|[kmg]hz|[ckm]m|kg|oz|lb|mg|ml|kw|mph|gbps)\b/i.test(text),
    +/^[a-z]{1,4}\d+\s+[a-z]{2,}$/i.test(text), +(label && !evidence?.exact),
  ]
}

/** Preserve the pack's uncertainty even when the text is almost certainly a place. */
export function calibrate(text: string, answer: GateAnswer, weights = ABSTENTION) {
  // Asian packs may infer an area from a prefix of a valid postcode. With a country hint,
  // trust their confidence when the entire input is the code, even for that prefix lookup.
  const code = answer.evidence?.postcode
  if (answer.isGivenCountry && code && plain(text).replaceAll(" ", "") === plain(code).replaceAll(" ", "")) return answer.confidence
  // Full coverage alone can combine a personal name with an unrelated region.
  // Require the whole folded name, or a corroborating postcode, as well.
  if (answer.evidence?.exact && answer.covered === 1 && answer.confidence >= 0.9 && (code || plain(text) === plain(answer.name))) return answer.confidence
  const x = abstentionFeatures(text, answer)
  let score = 0
  for (let base = 0; base < weights.length; base += x.length + 1) {
    let z = 0
    for (let j = 0; j < x.length; j++) z += weights[base + j] * x[j]
    score += Math.tanh(z) * weights[base + x.length]
  }
  // The weighted classifier's even odds correspond to the automatic shipping cutoff (0.2).
  // Keep the separate country-given calibration, which has no router evidence.
  // A country hint does not corroborate a product-like label whose number
  // matched no postcode and whose word only partially matched a town.
  const unsupported = !code && !answer.evidence?.exact && numberedLabel.test(plain(text))
  const place = 1 / (1 + (answer.isGivenCountry && !unsupported ? 1 : 4) * Math.exp(-score))
  // A country hint skips the router. If only a postcode supports a mixed query,
  // discount the pack by the chance the unexplained words belong to an address.
  if (answer.isGivenCountry && answer.evidence?.codeOnly) return answer.confidence * place
  return Math.min(answer.confidence, place)
}
