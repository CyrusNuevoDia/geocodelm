// Which answer wins, and how sure it is.
import type { Found } from "../engine/index.ts"
import type { Route } from "../router/src/index.ts"
import { plain } from "./marks.ts"
import { ABSTENTION, NEAR, type Weights } from "./weights.ts"

/** What the package for the whole world says. */
export type World = { name: string; region?: string | null; country: string; lat: number; lng: number; confidence: number; verified?: boolean; exact?: boolean; full?: boolean; source?: number; size?: number } | null
/** One country's answers, best first, and the chance the router gives the country. */
export type Asked = { country: string; probability: number; found: Found[]; sights?: { lat: number; lng: number; views: number; covered: number; alike: number }[] }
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

function isTransposition(a: string, b: string) {
  if (a.length !== b.length || a.length < 4) return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  if (i + 1 >= a.length || a[i] !== b[i + 1] || a[i + 1] !== b[i]) return false
  for (let j = i + 2; j < a.length; j++) if (a[j] !== b[j]) return false
  return true
}
function isDoubled(a: string, b: string) {
  if (a.length !== b.length + 1 || b.length < 4) return false
  let i = 0
  while (i < b.length && a[i] === b[i]) i++
  if (i === 0 || a[i] !== a[i - 1]) return false
  for (let j = i; j < b.length; j++) if (a[j + 1] !== b[j]) return false
  return true
}
export function isOneEdit(a: string, b: string) {
  const d = a.length - b.length
  if (Math.abs(d) > 1 || Math.min(a.length, b.length) < 4) return false
  if (d === 0) {
    let diff = 0
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && ++diff > 1) return isTransposition(a, b)
    return diff === 1
  }
  const [sh, lg] = d < 0 ? [a, b] : [b, a]
  let i = 0, j = 0, skipped = false
  while (i < sh.length && j < lg.length) {
    if (sh[i] === lg[j]) { i++; j++ }
    else if (skipped) return false
    else { skipped = true; j++ }
  }
  return true
}

// Ribbon discounts uncertain standalone answers to 6% of their rank.
export function worldRank(confidence: number) {
  return confidence <= 0.0601 ? Math.min(0.999, confidence / 0.06) : confidence
}

function scoreRank(features: number[], rank: number[]) {
  if (rank.length <= features.length) return dot(features, rank)
  const F = features.length, stride = F + 2
  let s = 0
  for (let j = 0; j < F; j++) s += rank[j] * features[j]
  for (let base = F; base + stride <= rank.length; base += stride) {
    let z = rank[base]
    for (let j = 0; j < F; j++) z += rank[base + 1 + j] * features[j]
    s += Math.tanh(z) * rank[base + 1 + F]
  }
  return s
}

/** Every place found, best first. */
export function choose(asked: Asked[], world: World, doubt: Doubt, { rank, sure }: Weights, near?: Point): (Scored & { confidence: number })[] {
  const list: Scored[] = []
  const wConf = world?.confidence ?? 0
  const wStrong = wConf >= 0.2 ? 1 : 0
  const wRank = worldRank(wConf)
  const w = world ? logit(wConf) : 0
  const wr = world ? logit(wRank) : 0
  const wEcho = world && (world.name === doubt.text.trim() || plain(world.name) === plain(doubt.text)) ? 1 : 0
  const letters = (doubt.text.match(/\p{L}/gu) ?? []).length, digits = (doubt.text.match(/\p{Nd}/gu) ?? []).length
  const hasDigits = digits ? 1 : 0
  const nonLatin = /[^\p{Script=Latin}\P{L}]/u.test(doubt.text) ? 1 : 0
  const hasComma = /[,;،、，]/u.test(doubt.text) ? 1 : 0
  const qPlain = plain(doubt.text)
  const qCompact = qPlain.replaceAll(" ", "")
  const firstPart = hasComma ? plain(doubt.text.split(/[,;،、，]/)[0] ?? "") : ""
  let bestPackExact = 0, bestPackFullExact = 0, bestPackSure = -10, maxSightViews = 0
  const sightsByCountry = new Map<string, NonNullable<Asked["sights"]>>()
  for (const { country, found, sights } of asked) {
    if (sights?.length) sightsByCountry.set(country, sights)
    for (const f of found) {
      if (f.confidence > 0) bestPackSure = Math.max(bestPackSure, logit(f.confidence))
      if (f.evidence?.exact && !f.evidence?.codeOnly) {
        bestPackExact = 1
        if (f.covered >= 0.999) bestPackFullExact = 1
      }
      if (sights?.length) {
        for (const s of sights) {
          if (s.covered >= 0.9 && s.alike === 1 && kilometres(f, s) < SAME && s.views > maxSightViews) maxSightViews = s.views
        }
      }
    }
  }
  if (bestPackSure < -9) bestPackSure = -5
  const sightViewsOf = (place: Choice) => {
    const sights = sightsByCountry.get(place.country)
    if (!sights?.length) return 0
    let best = 0
    for (const s of sights) if (s.covered >= 0.9 && s.alike === 1 && kilometres(place, s) < SAME && s.views > best) best = s.views
    return best
  }
  const add = (place: Choice, probability: number, own: boolean, first: number, covered: number, sureness: number) => {
    const at = world && !own && kilometres(place, world) < SAME ? 1 : 0
    const agrees = world && world.country === place.country ? 1 : 0
    const isPostcode = place.kind === "postcode" ? 1 : 0
    const isArea = place.kind === "area" ? 1 : 0
    const ev = own ? undefined : place.evidence
    const edits = (ev?.edits ?? 0) / 2
    const mPlain = own ? "" : plain(place.name)
    const mCompact = mPlain.replaceAll(" ", "")
    const transp = !own && ev?.edits === 1 && isTransposition(qCompact, mCompact) ? 1 : 0
    const dbl = !own && ev?.edits === 1 && (isDoubled(qCompact, mCompact) || isDoubled(mCompact, qCompact)) ? 1 : 0
    const areaExactWhole = isArea && !own && mPlain === qPlain ? 1 : 0
    const areaInMultiPart = isArea && !own && hasComma && mPlain !== qPlain ? 1 : 0
    const firstPartExact = !own && hasComma && firstPart && mPlain === firstPart ? 1 : 0
    const laterPartExact = !own && hasComma && firstPart && mPlain !== firstPart && mPlain.length >= 3 && ` ${qPlain} `.includes(` ${mPlain} `) ? 1 : 0
    const sv = sightViewsOf(place)
    const features = [
      Math.log(Math.max(0.001, probability)) / 7, sureness / 7, own ? 0 : covered, isPostcode, isArea, first,
      agrees, (agrees * w) / 7, at, (at * w) / 7, own ? 1 : 0, own ? w / 7 : 0,
      (agrees * wr) / 7, (at * wr) / 7, own ? wr / 7 : 0, own ? wStrong : 0, at * wStrong,
      ev?.exact ? 1 : 0, edits, ev?.codeOnly ? 1 : 0, ev?.farCode || ev?.guessedCode ? 1 : 0,
      own ? hasDigits : 0, own ? nonLatin : 0, !own && mPlain === qPlain ? 1 : 0,
      isPostcode && !ev?.codeOnly ? 1 : 0, own ? 1 - bestPackExact : 0, own ? 1 - bestPackFullExact : 0,
      !own && !at ? edits * wRank : 0, !isArea ? (place.size ?? 3) / 8 : 0, own ? wEcho : 0,
      own ? bestPackSure / 7 : 0, transp, dbl, hasDigits,
      areaExactWhole, areaInMultiPart, at && !isArea ? 1 : 0, own && world?.verified ? 1 : 0,
      !own && first && ev?.exact && covered >= 0.999 ? 1 : 0, firstPartExact, laterPartExact,
      sv / 20, maxSightViews > 0 ? (sv - maxSightViews) / 10 : 0,
      at * hasDigits, agrees * hasDigits,
    ]
    list.push({ place, score: scoreRank(features, rank) + nearness(place, near), features, sure: [] })
  }
  for (const { probability, found } of asked) {
    const sureness = odds(found)
    found.forEach((f, i) => add(f, probability, false, i ? 0 : 1, f.covered, sureness[i]))
  }
  // The world package's own answer stands only where its country's pack has nothing there.
  if (world && !list.some((c) => kilometres(c.place, world) < SAME)) add(world, asked.find((a) => a.country === world.country)?.probability ?? 0, true, 0, 0, 0)
  list.sort((a, b) => b.score - a.score)
  const doubts = [doubt.passes, doubt.passes ? 0 : 1, doubt.silent ? 1 : 0, w / 7, wr / 7, wStrong, Math.min(1, letters / 20), hasDigits, digits && !letters ? 1 : 0, /[\s,]/u.test(doubt.text.trim()) ? 0 : 1]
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
  worldConfidence?: number
  worldOwn?: boolean
  worldVerified?: boolean
  worldExact?: boolean
  worldFull?: boolean
  routedPostcode?: boolean
  isGivenCountry?: boolean
}

// A sight search can be located by its surrounding town even when no sight wins.
// Treat geographic nouns as evidence for that interpretation, never as a bypass.
const geographic = /\b(?:airports?|railway|stations?|terminal|port|harbou?r|pier|bridges?|parks?|gardens?|square|market|street|road|avenue|plaza|beach|island|lake|mountain|volcano|river|valley|falls|national|museums?|gallery|university|college|stadium|speedway|arena|hall|tower|castle|fort|palace|temple|cathedral|church|mosque|monastery|hotel|hospital|zoo|aquarium|monument|memorial|theat(?:er|re)|brewery|factory|centre|center|county|district|province|region|city|town|village|aeroport|aeroporto|aeropuerto|flughafen|flugplatz|bahnhof|gare|stazione|estacion|estacao|puente|pont|brucke|musee|museo|muzeum|museu|cathedrale|catedral|duomo|eglise|iglesia|chiesa|kirche|schloss|teatro|staatstheater|parque|parc|platz|piazza|universite|universidad|universitat)\b|机场|機場|空港|博物[馆館]|美術館|火[车車]站|大[學学]|教堂|大聖堂|公[园園]|קתדרל|כנסי[יה]|מוזיאון/u
// Keep the feature used to train ABSTENTION stable as routing vocabulary grows.
export function landmarkTerm(text: string) {
  return geographic.test(text) || /\b(?:springs?|inlet|reservoir|parkway|cinema|planetarium|mausoleum|meczet|shrine|pagoda|synagogue|isola|parco|giardino|monumento|basilica|palais|palazzo|jardin|fortezza|statue)\b/u.test(text)
}


const numberedLabel = /^[a-z]+\d* \d+$/
const syntaxNoise = /[{}"=%#@…]|https?:|www\.|\.\.\.|^\[|\]$|\b(?:llc|inc|ltd|corp|gmbh|sarl|s\.a\.|ooo|ооо)\b/iu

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
  const wConf = answer.worldConfidence ?? 0
  const wStrong = +(wConf >= 0.2)
  const wRank = worldRank(wConf)
  const wAgrees = +!!answer.worldAgrees
  const wOwn = +!!answer.worldOwn
  const qWords = query ? query.split(" ") : []
  const mWords = match ? match.split(" ") : []
  const qCompact = query.replaceAll(" ", ""), mCompact = match.replaceAll(" ", "")
  const edits = evidence?.edits ?? 0
  const transp = +(edits === 1 && isTransposition(qCompact, mCompact))
  const dbl = +(edits === 1 && (isDoubled(qCompact, mCompact) || isDoubled(mCompact, qCompact)))
  const editRatio = edits / Math.max(qCompact.length, mCompact.length, 1)
  const sameWordCount = +(qWords.length === mWords.length)
  const sameFirstChar = +(!!qCompact && qCompact[0] === mCompact[0])
  const hasNoise = +syntaxNoise.test(text.trim())
  const shortAmbig = +(single && letters <= 3 && !digits)
  const worldEcho = +(wOwn && query === match)
  const wVerified = +!!answer.worldVerified
  return [
    1, router, passes, logit(answer.confidence) / 7, covered, +!!evidence?.exact, edits / 2,
    +!!evidence?.guessedCode, +!!evidence?.farCode, +codeOnly, +(kind === "postcode"), +sight,
    +!!answer.hasCountryMark, +!!answer.hasStateMark, +!!answer.hasCityMark, wAgrees,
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
    // World corroboration quality + structural edit and noise signals.
    wAgrees * wStrong, wAgrees * wRank, wOwn * wStrong, wOwn * wRank,
    +(wAgrees && wRank >= 0.85 && passes >= 0.6 && (edits > 0 || nonLatin || wOwn)),
    +(!!evidence?.farCode && wAgrees && wStrong),
    transp, dbl, editRatio, sameWordCount, sameFirstChar,
    hasNoise, shortAmbig, worldEcho,
    wVerified, +!!answer.worldExact, +!!answer.worldFull,
    // A complete alias in the country file corroborates translated names.
    +(full && !!evidence?.exact && (sight || area)), +(area && same),
    +(landmarkTerm(query) && !landmarkTerm(match) && (starts || ends)),
    +(worldEcho && !wVerified && !answer.worldExact),
  ]
}

/** Preserve the pack's uncertainty even when the text is almost certainly a place. */
export function calibrate(text: string, answer: GateAnswer, weights = ABSTENTION) {
  // Asian packs may infer an area from a prefix of a valid postcode. With a country hint,
  // trust their confidence when the entire input is the code, even for that prefix lookup.
  const code = answer.evidence?.postcode
  if (answer.isGivenCountry && code && plain(text).replaceAll(" ", "") === plain(code).replaceAll(" ", "")) return answer.confidence
  if (answer.routedPostcode) return answer.confidence
  // A short code is meaningful only when the world model independently
  // puts the entire, uncorrected code at the town named by the country pack.
  const agreedCode = answer.kind === "town" && /^[A-Z]{3}$/.test(text) &&
    answer.worldAgrees && answer.worldExact && answer.worldFull
  if (answer.evidence?.exact && answer.covered === 1 && answer.confidence >= 0.9 &&
      (code || agreedCode || (answer.hasStateMark && answer.worldAgrees) || plain(text) === plain(answer.name))) return answer.confidence
  // A full sight alias is checked against the country file, independently
  // of the shorter routing fingerprint. Retain its own confidence.
  const query = plain(text), name = plain(answer.name)
  if (answer.evidence?.exact && answer.covered === 1) {
    // The literal spelling of an exonym often shares no letters with
    // the canonical name. Require a complete alias and a clear route.
    if ((answer.kind === "town" || answer.kind === "area") && answer.confidence >= 0.7 &&
        (answer.nothing ?? 1) < 0.05 && (answer.passes ?? 0) >= 0.8 &&
        /[^\p{Script=Latin}\P{L}]/u.test(text) && !/\d/.test(text)) return answer.confidence
    if (answer.kind === "sight" && answer.confidence >= 0.65 && query.length >= 6 &&
        (query === name || landmarkTerm(query))) return answer.confidence
    if (answer.kind === "area" && query.includes(name) && landmarkTerm(query)) return answer.confidence
  }
  // When the only evidence is an unverified world-model echo of a multiword
  // landmark, it cannot locate that sight reliably without a matching pack.
  if (answer.worldOwn && !answer.worldVerified && query.includes(" ") &&
      landmarkTerm(query) &&
      !/[,،、，\d]/.test(text) && !answer.hasCountryMark) return Math.min(answer.confidence, answer.worldConfidence ?? 0, 0.1)
  if (answer.evidence?.exact && (answer.size ?? 0) >= 5 && (answer.kind === "town" || answer.kind === "area") &&
      landmarkTerm(query) && !landmarkTerm(name) && name.length >= 4 && query.split(" ").includes(name) &&
      (answer.worldAgrees || query.startsWith(name + " "))) return Math.max(answer.confidence, 0.25)
  // A locality spanning multiple words is stronger than an isolated
  // given name when both models put the landmark in that town.
  if (answer.kind === "town" && answer.evidence?.exact && answer.worldAgrees && name.includes(" ") &&
      query.startsWith(name + " ") && landmarkTerm(query)) return Math.max(answer.confidence, 0.25)
  // Independent, complete agreement can confirm a transliteration or typo.
  if ((answer.kind === "town" || answer.kind === "area") && answer.worldFull && answer.worldAgrees &&
      (answer.passes ?? 0) >= 0.6 && (answer.worldVerified || answer.covered === 1) &&
      query.length >= 5 && /^[\p{L}\p{M} '-]+$/u.test(text)) {
    const world = answer.worldConfidence ?? 0
    if (world >= 0.9 && answer.evidence?.exact) return Math.max(answer.confidence, 0.25)
    if (worldRank(world) >= 0.9 && (answer.worldVerified || answer.evidence?.exact || query.length >= 7))
      return answer.confidence
  }
  const x = abstentionFeatures(text, answer)
  let score = 0
  for (let base = 0; base < weights.length; base += x.length + 1) {
    let z = 0
    for (let j = 0; j < x.length; j++) z += weights[base + j] * x[j]
    score += Math.tanh(z) * weights[base + x.length]
  }
  // Even odds normally correspond to the automatic cutoff (0.2). A bare
  // phrase with unexplained words can be a person or product, and editing
  // one letter of an acronym changes its meaning. Require stronger odds
  // unless a postal, geographic or administrative marker corroborates it.
  // A country hint does not corroborate a product-like label whose number
  // matched no postcode and whose word only partially matched a town.
  const unsupported = !code && !answer.evidence?.exact && numberedLabel.test(plain(text))
  const uncertainCode = /^[A-Z]{3,4}$/.test(text) && answer.worldOwn && !answer.worldExact
  const barePhrase = !answer.worldAgrees && !code && !answer.hasCountryMark && !answer.hasStateMark && !answer.hasCityMark &&
    !/[,،、，\d]/.test(text) && !landmarkTerm(query) && query.includes(" ") && query !== name &&
    (answer.kind === "sight" || query.startsWith(name + " ") || query.endsWith(" " + name) || !answer.evidence?.exact)
  const odds = answer.isGivenCountry && !unsupported ? 1 : uncertainCode || barePhrase ? 8 : 4
  const place = 1 / (1 + odds * Math.exp(-score))
  // A country hint skips the router. If only a postcode supports a mixed query,
  // discount the pack by the chance the unexplained words belong to an address.
  if (answer.isGivenCountry && answer.evidence?.codeOnly) return answer.confidence * place
  return Math.min(answer.confidence, place)
}
