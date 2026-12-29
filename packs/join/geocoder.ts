// The router, one pack a country with its sights and the package for the whole world, joined into geocode(). Files come from whoever calls connect().
import { openPack, type Found, type Pack } from "../engine/index.ts"
import { withRegions } from "../names/asia.ts"
import { openRouter, passesFromNothing, type Router, type Route } from "../router/src/index.ts"
import { calibrate, landmarkTerm, type GateAnswer, choose, countriesFor, isOneEdit, kilometres, nearness, odds, worldRank, type Asked, type World } from "./choose.ts"
import { MAGIC, parted } from "../sights/format.ts"
import { openIndex, openSights, openWords, type Index, type Reader, type Sights, type Span } from "../sights/index.ts"
import { observe, weigh, type Seen } from "./sights.ts"
import { marked, openCities, plain, matchesFilters as matchesScope, suggestionScore } from "./marks.ts"
import {
  applyContextFilter, dedupeSuggestions, foldSuggest, guessCountryFromEnvironment, matchesRegion, openSuggestIndex, parseSuggestQuery, suggestKinds,
  highlightMatch, querySuggestIndex, type SuggestCandidate, type SuggestIndex,
} from "./suggest-engine.ts"
import { BOTH } from "./weights.ts"
import { connectReverse } from "./reverse.ts"
import { timezoneOf } from "./timezone.ts"
import type { BatchQuery, CandidateOptions, QueryInput, Geocoder, GeocoderConfig, MatchCode, Options, Place, StructuredQuery, Suggestion, SuggestOptions } from "./types.d.ts"
export type { Options, Place, MatchCode, MatchStatus, QueryInput, StructuredQuery } from "./types.d.ts"

type ReverseMap = Awaited<ReturnType<Parameters<typeof connectReverse>[0]>>
type WorldPackage = { forward(text: string): World; inspect?(text: string): World; romanize?(text: string, limit?: number): string[]; variants?(text: string, limit?: number): string[] }
type WorldRequest = ["inspect", string] | ["romanize" | "variants", string, number]
type WorldLookup = (request: WorldRequest) => Promise<World | string[]>

function queryWorld(model: WorldPackage, [method, text, limit]: WorldRequest) {
  if (method === "inspect") return model.inspect ? model.inspect(text) : model.forward(text)
  return model[method]?.(text, limit) ?? []
}

export type Files = ({ world: () => Promise<WorldPackage>; worldLookup?: WorldLookup } |
  { world?: undefined; worldLookup: WorldLookup }) & {
  router: () => Promise<ArrayBuffer>
  /** undefined for a country that has no pack. */
  pack: (country: string) => Promise<ArrayBuffer> | undefined
  /** The countries of large cities, from build/cities.ts. */
  cities: () => Promise<ArrayBuffer>
  /** From packs/sights: how names of sights are read, and which countries have them. */
  words: () => Promise<ArrayBuffer>
  /** Famous names, and the rest. */
  index: () => Promise<ArrayBuffer>
  rare: () => Promise<ArrayBuffer>
  /** Sights that aren't in the country's pack file, or undefined if they are. */
  apart: (country: string) => Promise<ArrayBuffer> | undefined
  suggest: () => Promise<ArrayBuffer>
  reverse: () => Promise<ReverseMap>
  clear?: () => Promise<void>
  sizes?: Record<string, number>
  countries: string[]
}
type Answer = GateAnswer & { namedCountry?: boolean; localityQuery?: string; sightConfidence?: number }
type Country = Pack & { sights?: Sights }
type Routes = { router: Router; cities: ReturnType<typeof openCities>; index: Index }
type Part = Country | WorldPackage | Routes | Reader | Index | Sights | ReverseMap | SuggestIndex
type Search<T> = Generator<string | WorldRequest, T, Part | World | string[]>
/** Below this the packs aren't sure enough, and the world package is asked too. */
export const UNSURE = 0.9
/** An answer less likely than this is none. */
export const LEAST = 0.2
/** The same when the caller names the country. Some packs' confidences are too low, and a cut at 0.2 would cost 0.7 points of the towns. */
const LEAST_GIVEN = 0.05
/** Bytes held for each byte of a pack's file. Chinese, Japanese and Korean packs start with "ASIA". */
const HELD = 6, HELD_ASIA = 16, HELD_WORLD = 15e6
const LONGEST = 300 // letters. Nobody writes an address longer than this, and the time grows with the length.
/** Searches in a country that are also asked of the packs GeoNames keeps apart from it, and how likely the place is there. */
const PARTS: Record<string, [string, number][]> = { US: [["PR", 0.01]] }

/** Below this a search is asked again without its first part, then without two, and so on, so that "Kamituga General Hospital, Kamituga" is still found. */
const DOUBTFUL = 0.7
/** A shorter search has to be this sure, and its confidence is worth this much of a whole one's. */
const LEAST_SHORTER = 0.3, SHORTER = 0.8, MOST_CUTS = 6

/** A country whose sights fit the search has to explain this much of it to be opened, and this many of them are. */
const LEAST_COVERED = 0.45, MOST_SIGHTED = 2
const isDate = (y: number, m: number, d: number) => y >= 1900 && y < 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31
/** Typed positions, phone numbers, dates and times written as numbers alone. Without a country, no postcode has these forms, or too few to matter. */
function isOnlyNumber(text: string) {
  if (/^[\s\d.,;+°-]*\d\.\d{2,}[\s\d.,;+°-]*$/.test(text)) return true
  if (!/^[\p{Nd}\s()+./:-]+$/u.test(text)) return false
  const digits = text.replace(/\D/g, "")
  if (digits.length > 9 || /^\s*[+(]/.test(text) || /^\s*\d{3}-\d{4}\s*$/.test(text) && digits.slice(3, 5) === "01") return true
  const [, y, m, d] = /^\s*(\d{4})[-./]?(\d\d)[-./]?(\d\d)\s*$/.exec(text) ?? []
  return !!y && isDate(+y, +m, +d)
}

/**
 * A search that is exactly a state's name means the state. The packs prefer towns, so "Rio Grande do Sul" gave Rio Grande and "Sachsen" gave
 * Sachsen bei Ansbach. A town of the same name keeps its place, because it is often the capital, except in the USA: there it is Wyoming, Michigan.
 */
function regionFirst(asked: string, found: Found[]) {
  const [first] = found
  if (!first || (first.kind === "area" && !first.region)) return found
  const name = plain(first.name), inside = plain(first.region ?? "") === asked, isLonger = name !== asked && ` ${name} `.includes(` ${asked} `)
  if (name === asked ? first.country !== "US" || inside || asked === "washington" : inside && isLonger) return found
  const state = found.find((f) => f.kind === "area" && !f.region && (plain(f.name) === asked || (isLonger && f.covered > 0.999)))
  return state ? [{ ...state, confidence: first.confidence }, ...found.filter((f) => f !== state && f !== first)] : found
}

function inCountry(asked: Asked[], near: Options["near"]): Answer[] {
  const list = asked.flatMap(({ probability, found }) => {
    const sureness = odds(found)
    return found.map((f, i) => ({ f, score: sureness[i] + Math.log(probability) + nearness(f, near) }))
  })
  return list.sort((a, b) => b.score - a.score).map(({ f }) => f)
}

function localityName(text: string) {
  return text.replace(/^\((.+)\)$/, "$1").replace(/^(?:downtown|greater|city of|town of|village of|metro) +/i, "")
    .replace(/ +(?:(?:metropolitan|metro) area|city cent(?:re|er)|city|area|town|region|district)$/i, "")
}

// Yield at the point an asset is needed. Async callers resume after a download and synchronous
// scorers supply a resident part. Neither path reruns the router or consults unrelated warm packs.
function* search(text: string, options: CandidateOptions, world: boolean): Search<Answer[]> {
  if (!text.trim() || text.length > LONGEST) return []
  const whole = yield* searchWhole(text, options, world)
  const top = whole[0]
  if (top?.routedPostcode) return whole
  if (!options.country && !options.countries && !options.kinds) {
    // A street number can obscure a complete postal locality at the end.
    if (/\d/.test(text) && (!top?.evidence?.exact || top.evidence.codeOnly || top.confidence < LEAST)) {
      const address = plain(text)
      const tail = /(?:^| )(\d{4,6} \p{L}{2,}(?: \p{L}{2,}){0,3})$/u.exec(address)
      if (tail && /\d/.test(address.slice(0, tail.index))) {
        const postal = yield* searchWhole(tail[1], options, world)
        const hit = postal[0]
        if (hit?.evidence?.exact && !hit.evidence.codeOnly && hit.covered === 1 && hit.confidence >= LEAST_SHORTER)
          return [...postal, ...whole]
      }
    }
    if (!/\d/.test(text)) {
      const [city, region, extra] = text.split(",").map(plain)
      if (region && city !== region && top?.kind === "area" && plain(top.name) === region && (!extra || extra === plain(displayName(top.country)))) {
        const town = whole.find(h => h.kind === "town" && plain(h.name) === city && plain(h.region ?? "") === region)
        if (town) return [town, ...whole.filter(h => h !== town)]
      }
      // City qualifiers describe the search area. Retry only when the
      // literal name failed, so a real "Greater London" keeps precedence.
      const core = localityName(text)
      if (core !== text && core.length >= 3 && (!top || top.confidence < DOUBTFUL)) {
        const [local] = yield* searchWhole(core, options, world)
        if (local && (local.kind === "town" || local.kind === "area") && local.confidence >= LEAST_SHORTER)
          return [{ ...local, localityQuery: core }, ...whole]
      }
    }
  }
  if (top?.confidence >= DOUBTFUL) return whole
  const parts = text.split(/[,;،、，；]/).filter((p) => p.trim())
  for (let cut = 1; cut < Math.min(parts.length, MOST_CUTS + 1); cut++) {
    const shorter = yield* searchWhole(parts.slice(cut).join(","), options, world)
    const first = shorter[0]
    if (first?.region && first.confidence >= LEAST_SHORTER && first.confidence * SHORTER > (whole[0]?.confidence ?? 0))
      return [...shorter.map((a) => ({ ...a, confidence: a.confidence * SHORTER })), ...whole]
  }
  return whole
}

// The category dictionary can fold proper names into a common key.
// Compare original words here, before any translation of those names.
function disambiguateSight(text: string, list: Answer[]) {
  const query = plain(text), first = list[0]
  const complete = list.filter(a => a.evidence?.exact && a.covered === 1)
  const literal = complete.find(a => plain(a.name) === query && a.confidence >= DOUBTFUL)
  if (literal) return literal === first ? list : [literal, ...list.filter(a => a !== literal)]
  const anchors = query.split(" ").filter(t => t.length >= 4 && !landmarkTerm(t))
  const preserves = (a: Answer) => anchors.some(t => plain(a.name).split(" ").includes(t))
  if (!anchors.length || preserves(first)) return list
  const better = complete.find(a => a.kind === "sight" && a.country === first.country &&
    preserves(a) && confidenceFor(text, a) >= LEAST)
  return better ? [better, ...list.filter(a => a !== better)] : list
}

// A region can win outright when the city was misspelled. A second
// interpretation of the city alone must agree with the rest of the input.
function* contextualTown(text: string, options: CandidateOptions, world: boolean, first: Answer): Search<Answer | undefined> {
  const [city, region, country, extra] = text.split(/[,/]+/).map(t => t.trim())
  if (!region || extra || city.length < 4 || plain(city) === plain(first.name)) return
  const land = plain(displayName(first.country))
  if (country && plain(country) !== land) return
  const countryOnly = !country && plain(region) === land
  const matchedSuffix = plain(first.name) === plain(region)
  if (!matchedSuffix && first.kind !== "area" && !(first.kind === "sight" && !first.evidence?.exact)) return
  const [local] = yield* search(localityName(city), options, world)
  if (local?.kind !== "town" || local.country !== first.country || !local.evidence || local.covered !== 1) return
  if (countryOnly ? !matchedSuffix : !local.region || !(local.region === first.region || sameRegion(local.country, local.region, region))) return
  if (confidenceFor(city, local) < (countryOnly ? DOUBTFUL : LEAST_SHORTER)) return
  return { ...local, localityQuery: city, hasCountryMark: first.hasCountryMark, hasStateMark: !countryOnly }
}

// Run retries after calibrating the first answer. The ranker and abstention
// fitter see the original candidates, before any decision made by that gate.
function* resolveSearch(text: string, options: CandidateOptions, world: boolean): Search<Answer[]> {
  const list = yield* search(text, options, world)
  const first = list[0]
  if (direct(options) || options.kinds || text.length < 3 || text.length > LONGEST ||
      first?.localityQuery || first?.routedPostcode || first?.kind === "country") return list
  if (first && /[,/]/.test(text) && !/\d/.test(text)) {
    const local = yield* contextualTown(text, options, world, first)
    if (local) return [local, ...list]
  }
  if (first?.hasCountryMark) return list
  const confidence = first ? confidenceFor(text, first) : 0
  if (first?.evidence?.exact && first.covered === 1 && confidence >= LEAST)
    return first.kind === "sight" && list.length > 1 && /\s/u.test(text) && !options.near ? disambiguateSight(text, list) : list
  // Even a confident street match can be a namesake. Let the complete
  // postal locality win when the original match left the code unexplained.
  if (/\d/.test(text)) {
    if (first?.evidence?.postcode || options.countries) return list
    const address = plain(text)
    const tail = /(?:^| )(\d{3,6} \p{L}{2,}(?: \p{L}+){0,4})$/u.exec(address)
    if (!tail || !/\d/.test(address.slice(0, tail.index))) return list
    const [hit] = yield* searchWhole(tail[1], options, world)
    if (hit?.evidence?.exact && !hit.evidence.codeOnly && hit.covered === 1 && hit.kind === "town" &&
        confidenceFor(tail[1], hit) >= LEAST_SHORTER && plain(hit.name) === tail[1].replace(/^\d+ /, ""))
      return [{ ...hit, localityQuery: tail[1] }, ...list]
    return list
  }
  if (/[,،、，;]/.test(text)) return list
  // A pack can be certain about a partial name that the gate rejects.
  // Retry without settlement qualifiers only after that rejection.
  if (confidence < LEAST) {
    const locality = localityName(text).replace(/(?:島|岛|區|区|縣|县|郡|州|省|市|機場|机场|駅|站| +प्रांत| +지구)$/u, "")
    if (locality !== text && locality.length >= 2) {
      const [hit] = yield* searchWhole(locality, options, world)
      if (hit?.evidence?.exact && hit.covered === 1 && confidenceFor(locality, hit) >= LEAST_SHORTER)
        return [{ ...hit, localityQuery: locality, confidence: hit.confidence * SHORTER }, ...list]
    }
  }
  // A rejected spelling correction should not hide an unedited name.
  if (confidence < LEAST && !first?.evidence?.exact) {
    const literal = list.find(a => a.evidence?.exact && a.covered === 1 && a.kind === "town" &&
      plain(a.name) === plain(text) && confidenceFor(text, a) >= LEAST)
    if (literal) return [literal, ...list.filter(a => a !== literal)]
  }
  // A complete, independently indexed sight may have lost to a spelling
  // correction. Compare its own confidence before the runner-up cap.
  const exact = list.find(a => a.kind === "sight" && a.evidence?.exact && a.covered === 1 && a.sightConfidence)
  // A short alias can also be an ordinary word. A lower-case fragment
  // alone is insufficient evidence to promote it as a transport code.
  if (exact?.sightConfidence && !/^[a-z]{3}$/.test(text) && (confidence < LEAST || first.worldOwn || !first.evidence?.exact)) {
    const candidate = { ...exact, confidence: exact.sightConfidence }
    if (confidenceFor(text, candidate) >= LEAST_SHORTER)
      return [candidate, ...list.filter(a => a !== exact)]
  }
  if (confidence >= DOUBTFUL && !first.worldOwn) return list
  // Reuse autocomplete's script folding for names written with traditional
  // characters. Require a complete match, never an edit of the converted text.
  if (/\p{Script=Han}/u.test(text)) {
    const simplified = foldSuggest(text)
    if (simplified !== plain(text)) {
      const [hit] = yield* searchWhole(simplified, options, world)
      if (hit?.evidence?.exact && hit.covered === 1 && confidenceFor(simplified, hit) >= LEAST_SHORTER)
        return [{ ...hit, localityQuery: simplified }, ...list]
    }
  }
  if (!/\s/u.test(text)) return list
  return yield* locateLandmark(text, options, world, list, confidence)
}

function* locateLandmark(text: string, options: CandidateOptions, world: boolean, list: Answer[], confidence: number): Search<Answer[]> {
  const words = (yield "words") as Reader
  const tokens = plain(text).split(" ")
  // Translations can be plural, or attached to another word in scripts
  // that do not separate the type of a building from its name.
  const type = (word: string) => {
    const meaning = words.meaning(word)
    return landmarkTerm(word) || landmarkTerm(meaning) ||
      (typeof meaning === "string" && meaning.endsWith("s") && landmarkTerm(meaning.slice(0, -1))) ||
      (/[\p{Script=Han}\p{Script=Hangul}\p{Script=Katakana}]/u.test(word) && words.keyOf(word).split(" ").some(landmarkTerm))
  }
  if (!tokens.some(type) && !words.keyOf(text).split(" ").some(landmarkTerm)) return list
  // An explicit locative clause names the surrounding settlement.
  // Retain the settlement's kind and discount a partial answer.
  const clause = / (?:at|in|near|bei|dans|din|en|em|presso|vicino a|a|de|di|del|della|du|von) ([\p{L}]{4,}(?: [\p{L}]{3,})?)$/u.exec(plain(text))
  if (clause && confidence < LEAST) {
    const [town] = yield* searchWhole(clause[1], options, world)
    if (town?.kind === "town" && town.evidence?.exact && town.covered === 1 && (town.size ?? 0) >= 4 &&
        confidenceFor(clause[1], town) >= DOUBTFUL)
      return [{ ...town, localityQuery: clause[1], confidence: town.confidence * SHORTER }, ...list]
  }
  // A translated category can be absent from the stored name. Ask once
  // for the remaining name and require corroboration for a town or region.
  const core = tokens.filter(t => t.length > 2 && !type(t) && !/^(?:the|and|del|della|des|der|las|los|les)$/.test(t)).join(" ")
  if (core.length >= 4 && core !== plain(text)) {
    const [hit] = yield* searchWhole(core, options, world)
    // Romanization can be recorded as an edit. Require full agreement on
    // both the extracted locality and the original surrounding place.
    const verified = hit?.worldFull && hit.worldAgrees && list[0]?.worldVerified &&
      hit.country === list[0].country && hit.name === list[0].name
    if ((hit?.evidence?.exact || verified) && hit.covered === 1 && confidenceFor(core, hit) >= DOUBTFUL) {
      const nearby = list.some(a => a.evidence?.exact && a.country === hit.country && kilometres(a, hit) < 25)
      const localTown = hit.kind === "town" && (hit.size ?? 0) >= 4 && hit.country === list[0]?.country
      if (hit.kind === "sight" || nearby || localTown || verified)
        return [{ ...hit, localityQuery: core, confidence: hit.confidence * SHORTER }, ...list]
    }
  }
  // A venue's title can start or end with its city. Keep a city-level
  // result only for a known locality, never a similarly spelled substitute.
  if (confidence >= LEAST || tokens.length < 3) return list
  const last = tokens[tokens.length - 1]
  const edge = [last, tokens[0]].find(t => t.length >= 4 && t !== core && !landmarkTerm(t) &&
    list.some(a => a.evidence?.exact && plain(a.name) === t && (a.kind === "town" || a.kind === "area")))
  const city = edge ?? (last.length >= 5 && !type(last) ? last : undefined)
  // The name of the locality must not supply the only geographic noun
  // ("market" can itself be the name of a town in another language).
  if (!city || city === core || !tokens.some(t => t !== city && type(t))) return list
  const [place] = yield* searchWhole(city, options, world)
  if (!place?.evidence?.exact || place.covered !== 1 || plain(place.name) !== city ||
      confidenceFor(city, place) < DOUBTFUL || (place.kind !== "town" && place.kind !== "area")) return list
  if (!edge && (place.size ?? 0) < 5) return list
  return [{ ...place, localityQuery: city, confidence: place.confidence * SHORTER }, ...list]
}

function direct({ country, countries }: Options): Route[] | undefined {
  if (country) {
    const parts = [{ country, probability: 1 }, ...(PARTS[country] ?? []).map(([country, probability]) => ({ country, probability }))]
    return parts.filter((p) => !countries || countries.includes(p.country))
  }
  if (countries && countries.length <= 3) return countries.map((country) => ({ country, probability: 1 / countries.length }))
}

const noCities = new Map<string, string[]>()
function* searchWhole(input: string, options: CandidateOptions, useWorld: boolean, rank = choose): Search<Answer[]> {
  const { countries, near, limit = 1, kinds } = options
  const given = direct(options)
  if (given ? !given.length : isOnlyNumber(input)) return []
  const allowed = (route: Route) => !countries || countries.includes(route.country)
  const router = given ? null : (yield "router") as Routes
  const { named, text: said, stateOf, isCountry, hasCityMark, hasCountryMark, hasStateMark } = marked(input, router?.cities ?? noCities)
  const text = isCountry ? said : input
  const inspection = router?.router.inspect(text, 252, { near })
  const nothing = inspection?.nothing
  const passes = inspection ? passesFromNothing(inspection.nothing, inspection.routes.length > 0) : 1
  const routes = inspection?.routes.filter(allowed) ?? []
  const state = stateOf && allowed({ country: stateOf, probability: 1 }) ? stateOf : undefined
  const words = isCountry || state || (given && kinds && !kinds.includes("sight")) ? null : (yield "words") as Reader
  const spans = words?.spans(text) ?? []
  // Japanese state names are indexed with 州. Prefer an indexed native alias
  // to spelling corrections on an already approximate romanization.
  if (words && router && /^\p{Script=Katakana}[\p{Script=Katakana}ー]+$/u.test(text) && !router.index.countries(spans).length)
    spans.push(...words.spans(text + "州"))
  // A bare major city name already identifies its country. A namesake landmark abroad
  // shouldn't displace it or trigger two extra downloads. Keep alternatives on explicit requests.
  const city = hasCityMark && !near && !options.bbox && !kinds && named.length === 1 && allowed(named[0]) ? named[0].country : undefined
  const landmark = !!words && !given && !/[,،、，\d]/.test(text) &&
    (landmarkTerm(plain(text)) || plain(text).split(" ").some(word => landmarkTerm(words.meaning(word))))
  const homesIn = (index: Index) => index.countries(spans)
    .filter((c) => c.covered >= (landmark ? 0.3 : LEAST_COVERED) && (!city || c.country === city) && (!countries || countries.includes(c.country)))
    .map(({ country, covered }) => ({ country, covered, probability: routes.find((r) => r.country === country)?.probability ?? 0.001 }))
  const homes = router && spans.length ? homesIn(router.index) : []
  const mergeHomes = (extra: ReturnType<typeof homesIn>) => {
    for (const h of extra) {
      const prev = homes.find((x) => x.country === h.country)
      if (!prev) homes.push(h)
      else if (h.covered > prev.covered) prev.covered = h.covered
    }
    homes.sort((a, b) => b.covered - a.covered || b.probability - a.probability)
  }
  const plan = (hit: World, maxSighted = MOST_SIGHTED) => {
    const open = countriesFor(routes, hit, undefined, undefined, named.filter(allowed))
    return [...open, ...homes.filter((h) => !open.some((o) => o.country === h.country)).slice(0, maxSighted)]
  }
  const found = new Map<string, Found[] | null>()
  const observations = new Map<string, ReturnType<typeof observe>>()
  const requested = given ? text : said
  const key = plain(requested)
  const depth = options.bbox || kinds ? 40 : Math.max(5, limit * 2)
  const namedCountries = named.filter(allowed).map((r) => r.country)
  const hasDigits = /\p{Nd}/u.test(text)
  // Require a multi-word street with a house number or an explicit street type.
  const streetCode = hasDigits && inspection && inspection.nothing < 0.25 &&
    /^(?:\d+\p{L}? \p{L}+|rue|avenue|boulevard|place|route|chemin|quai|impasse)(?: \p{L}+)+ (\d{5})$/u.exec(plain(text))?.[1]
  const CJK_PACKS = new Set(["CN", "JP", "KR", "TW"])
  let world: World = null
  let checkedWorld: World = null
  function verifyWorldWith(pk: Country | null) {
    if (!world || world === checkedWorld || !pk || pk.country !== world.country) return
    checkedWorld = world
    const existing = found.get(world.country)
    if (existing?.some((f) => kilometres(f, world!) < 25)) return
    const pw = plain(world.name), pq = plain(text)
    if (pw === pq || world.name === text.trim() || (pw.length >= 4 && pq.includes(pw)) || /\p{Nd}/u.test(world.name)) return
    const hits = pk.find(world.name, 5, true)
    const nearHit = hits.find((h) => kilometres(h, world!) < 25)
    if (nearHit) {
      world = { ...world, name: nearHit.name, region: nearHit.region ?? world.region, size: nearHit.size, verified: true }
      checkedWorld = world
      if (existing && (isOneEdit(pq.replaceAll(" ", ""), plain(nearHit.name).replaceAll(" ", "")) ||
          (!homes.length && world.exact && world.full && world.confidence >= 0.85 && (!existing.length || !existing[0].evidence?.exact)))) {
        found.set(world.country, [{ ...nearHit, covered: 1, evidence: { exact: false, edits: 1 } }, ...existing])
      }
      return
    }
    if (hits.some((h) => h.evidence?.exact && plain(h.name) === pw)) return
    if (pw === plain(displayName(world.country)) || (world.region && pw === plain(world.region))) return
    if (CJK_PACKS.has(world.country) && world.confidence >= 0.5) return
    if (pk.sights) {
      const ws = observations.get(world.country)
      if (ws?.some((o) => kilometres(o.sight, world!) < 25)) {
        world = { ...world, verified: true }
        checkedWorld = world
        return
      }
    }
    // Unverified mutated name not present in its own country pack is a Ribbon edit collision.
    if (world.confidence < 0.5 || (world.name.length >= 12 && !world.name.includes(" ") && text.trim().includes(" "))) {
      world = null
      checkedWorld = null
    }
  }
  function* answer(open: Route[], second: string[], combined = false): Search<Answer[]> {
    const asked: Asked[] = []
    let hasStrongExact = false
    for (const route of open) {
      const code = route.country
      if (!found.has(code)) {
        const pack = (yield code) as Country | null
        const exactOnly = !given && !near && hasStrongExact
        const matches = pack && regionFirst(key, pack.find(requested, depth, exactOnly))
        found.set(code, matches)
        if (spans.length && pack?.sights && !observations.has(code)) observations.set(code, observe(pack, pack.sights.find(spans), limit))
        if (combined && world && world.country === code) verifyWorldWith(pack)
      } else if (combined && world && world !== checkedWorld && world.country === code) {
        verifyWorldWith((yield code) as Country | null)
      }
      if (!given && !hasDigits && open.length > 1 && spans.length && found.get(code) && !observations.has(code) && second.includes(code)) {
        const apart = (yield code + "-sights") as Sights | null
        const hits = apart?.find(spans)
        const pk = hits?.length ? (yield code) as Country | null : null
        observations.set(code, pk ? observe(pk, hits!, limit) : [])
      }
      const list = found.get(code) ?? []
      if (!hasStrongExact && list[0]?.evidence?.exact && list[0].covered >= 0.999 && list[0].confidence >= 0.85) hasStrongExact = true
      asked.push({ ...route, found: list, sights: observations.get(code)?.map((o) => o.sight) })
    }
    // A uniquely named state already identifies its pack. Preserve that pack's
    // ordering and confidence instead of estimating a cross-country competition.
    const towns: Answer[] = given || (state && !combined) ? inCountry(asked, near) :
      rank(asked, world, { passes, text, silent: combined && !world }, BOTH, near)
        .map(({ place, confidence }, i, ranked) => {
          // The ranker estimates which town wins. For a list of exact namesakes in
          // that country, retain the pack's confidence, capped by the winning town.
          const first = ranked[0].place
          if (i && limit > 1 && place.kind === "town" && first.kind === "town" &&
              place.evidence?.exact && first.evidence?.exact && place.country === first.country &&
              place.name === first.name && plain(place.name) === key)
            confidence = Math.min(place.confidence, ranked[0].confidence)
          return { ...place, confidence, worldOwn: !!world && !place.evidence, worldVerified: !!(world?.verified && !place.evidence) }
        })
    if (streetCode) {
      // A shared code by itself cannot overrule the country inferred from the street.
      // Where the router is unsure, require independent pack and world agreement.
      const route = routes[0]
      const strong = passes === 1 && route?.probability >= 0.5
      const worldCode = world?.exact && world.name === streetCode && world.confidence >= 0.9
      const country = strong ? route.country : worldCode && world?.country
      const postal = country && found.get(country)?.find(f => f.kind === "postcode" &&
        f.evidence?.exact && f.evidence.postcode === streetCode &&
        (strong || (world && kilometres(f, world) < 25)))
      if (postal) {
        const pack = postal.confidence < DOUBTFUL ? (yield postal.country) as Country | null : null
        const exact = pack?.find(streetCode, 1, true)[0]
        const confidence = exact?.evidence?.postcode === streetCode ? exact.confidence : postal.confidence
        return [{ ...postal, confidence, routedPostcode: true }, ...towns.filter(t => t.country !== country || t.kind !== "postcode")]
      }
    }
    if (isCountry || !spans.length) return towns
    const first = towns[0]
    const complete = first?.confidence >= UNSURE && first.covered === 1 &&
      (first.kind !== "area" || plain(first.name) === plain(text))
    const confirmedTown = !kinds?.includes("sight") && !!first && !first.worldOwn &&
      first.kind === "town" && !!first.evidence?.exact && (first.covered ?? 0) >= 0.999 &&
      (!!first.evidence.postcode || (!!world && world.confidence >= 0.7 && kilometres(world, first) < 25))
    // Ask for separate sights according to this query alone. Never inspect which other packs are warm.
    const sources = []
    for (const { country, probability } of open) {
      if (!found.get(country)) continue
      const want = given ? !complete || kinds?.includes("sight") : second.includes(country) && !confirmedTown
      if (want && !observations.has(country)) {
        const apart = (yield country + "-sights") as Sights | null
        const hits = apart?.find(spans)
        const pk = hits?.length ? (yield country) as Country | null : null
        observations.set(country, pk ? observe(pk, hits!, limit) : [])
      }
      const matches = observations.get(country)
      if (matches?.length) sources.push({ probability, matches })
    }
    const seen = weigh(text, sources, first, passes, near, limit, world, namedCountries)
    return sighted(text, towns, seen, world)
  }
  const worldQuery = (q: string) => q.replace(/(?<!\p{L})\p{Lu}{4,}(?!\p{L})/gu, (w) => w.toLowerCase())
  if (!given && !state && !isCountry && useWorld) {
    const hit = (yield ["inspect", worldQuery(text)]) as World
    if (hit && (!countries || countries.includes(hit.country))) world = hit
  }
  const combined = !given && !state && !isCountry && useWorld
  let open: Route[], best: Answer[]
  const canFast = combined && !!world && !hasDigits && !near && !options.bbox && (!kinds || !kinds.includes("sight")) &&
    !homes.some((h) => h.country !== world!.country) && !named.some((n) => allowed(n) && n.country !== world!.country) &&
    (!routes[0] || routes[0].country === world.country || routes[0].probability < 0.25) &&
    (world.confidence >= 0.5 || worldRank(world.confidence) >= 0.7 || routes[0]?.country === world.country || !routes.length)
  // The compact table predicts a country group even for absent names. Never
  // let an unrelated town from that country enter the ranking on a miss.
  function* checkRare(): Search<void> {
    if (hasDigits && !landmarkTerm(plain(text))) return
    const predicted = homesIn((yield "rare") as Index)
    for (const route of predicted.sort((a, b) => b.probability - a.probability)) {
      const code = route.country
      if (observations.has(code)) {
        if (observations.get(code)!.some(o => o.sight.covered === 1 && o.sight.alike === 1)) return
        continue
      }
      const pack = (yield code) as Country | null
      if (!pack) continue
      const reader = pack.sights ?? (yield code + "-sights") as Sights | null
      const exact = reader?.find([spans[0]], limit, true)
      if (!exact?.length) continue
      observations.set(code, observe(pack, exact, limit))
      mergeHomes([route])
      return
    }
  }
  let rareChecked = false
  if (canFast) {
    open = [{ country: world!.country, probability: routes.find((r) => r.country === world!.country)?.probability ?? 0.001 }]
    best = yield* answer(open, homes.slice(0, MOST_SIGHTED).map((h) => h.country), true)
    const top = best[0]
    if (world && top && found.get(world.country) && !top.worldOwn && top.country === world.country && kilometres(world, top) < 25 &&
        top.confidence >= 0.35 && (top.covered ?? 0) >= 0.99) {
      if (!landmark && top.evidence?.exact && !top.evidence?.edits && (!spans.length || (top.size ?? 0) >= 5.0)) return finish()
      if ((top.evidence?.edits ?? 0) <= 1 && spans.length) {
        rareChecked = true
        yield* checkRare()
        if (!homes.some((h) => h.country !== world!.country)) return finish()
      } else if ((top.evidence?.edits ?? 0) <= 1 && !spans.length) {
        return finish()
      }
    }
  }
  open = given ?? (state ? [{ country: state, probability: 1 }] : plan(world))
  best = yield* answer(open, homes.slice(0, MOST_SIGHTED).map((h) => h.country), combined)
  function finish() {
    return best.map((a) => ({
      ...a, kind: isCountry && named[0]?.country === a.country && a.kind === "area" && !a.region ? "country" as const : a.kind ?? "town" as const,
      nothing, passes, hasCountryMark, hasCityMark, hasStateMark, isGivenCountry: !!given,
      namedCountry: hasCountryMark && named.some(r => r.country === a.country),
      worldAgrees: !!world && world.country === a.country && kilometres(world, a) < 25,
      worldConfidence: world?.confidence,
      worldOwn: !!world && !a.evidence && a.kind !== "sight",
      worldVerified: !!(world?.verified && !a.evidence && a.kind !== "sight"),
      worldExact: !!world?.exact,
      worldFull: !!world?.full,
    }))
  }
  if (given) {
    // A supplementary territory can answer even when the requested pack failed.
    // An empty array means the pack loaded and found nothing, null means it failed.
    const primary = options.country
    const missing = primary && found.has(primary) ? found.get(primary) === null : given.every(r => found.get(r.country) === null)
    if (useWorld && missing) {
      const hit = (yield ["inspect", `${text}, ${displayName(given[0].country)}`]) as World
      world = hit && given.some(r => r.country === hit.country) ? hit : null
      // The appended country is context. Measure coverage against the original query.
      best = !world ? [] : world.exact && plain(world.name) === plain(text)
        ? [{ ...world, covered: 1, evidence: { exact: true, edits: 0 } }]
        : [world]
    }
    return finish()
  }
  const cleanHit = (a?: Answer) => !!a && !a.worldOwn && !a.evidence?.codeOnly && !a.evidence?.farCode && !a.evidence?.guessedCode
  const sure = () => open.every((r) => found.get(r.country)) && cleanHit(best[0]) && (best[0]?.confidence >= UNSURE ||
    (best[0]?.kind === "area" && !best[0].region && plain(best[0].name) === plain(said)))
  if (sure() && (!landmark || best[0].kind === "sight") && (best[0].kind !== "sight" || homes.length) && (!kinds?.includes("sight") || best[0].kind === "sight")) return finish()
  if (spans.length && !rareChecked) {
    yield* checkRare()
    open = plan(world, MOST_SIGHTED + 2)
    best = yield* answer(open, open.map((r) => r.country), combined)
    if (sure()) return finish()
  }
  if (useWorld && !combined) {
    const hit = (yield ["inspect", worldQuery(text)]) as World
    if (hit && (!countries || countries.includes(hit.country))) world = hit
    open = plan(world)
    best = yield* answer(open, open.map((r) => r.country), true)
  }
  // Cross-script EM romanization and Latin spelling/router recovery when no confirmed pack match exists.
  const top = best[0]
  const nonLatin = /[^\p{Script=Latin}\P{L}]/u.test(said)
  const needRecovery = !top || top.confidence < 0.55 ||
    (top.worldOwn && ((world?.confidence ?? 0) < 0.5 || !world?.verified)) ||
    (!top.evidence?.exact && !(world && kilometres(world, top) < 25))
  if (needRecovery && !hasDigits && !isCountry && !state && (nothing ?? 0) < (nonLatin ? 0.85 : 0.4) && router) {
    let changed = false
    // Fast exactOnly probe across deeper router countries (ranks 0..8) for both Latin and non-Latin queries.
    if (!top || top.worldOwn || !top.evidence?.exact || (top.covered ?? 0) < 0.99) {
      const cap = (nothing ?? 0) < 0.25 ? 9 : 6
      const minProb = (nothing ?? 0) < 0.25 ? 0.008 : 0.015
      for (const r of routes.slice(0, cap)) {
        if (r.probability < minProb || open.some((o) => o.country === r.country)) continue
        const pack = (yield r.country) as Country | null
        if (!pack) continue
        const m = regionFirst(key, pack.find(requested, depth, true))
        if (m[0]?.evidence?.exact && m[0].covered >= 0.99) {
          found.set(r.country, m)
          if (spans.length && pack.sights) observations.set(r.country, observe(pack, pack.sights.find(spans), limit))
          open.push(r)
          changed = true
          if (m[0].confidence >= 0.8) break
        }
      }
    }
    if (nonLatin && !changed) {
      const forms = useWorld ? (yield ["romanize", said, 12]) as string[] : []
      if (forms.length) {
        if (useWorld && (!world || (world.confidence < 0.2 && !world.verified))) {
          for (const f of forms.slice(0, 6)) {
            const hit = (yield ["inspect", f]) as World
            if (hit?.exact && hit.confidence >= 0.5 && hit.confidence > (world?.confidence ?? 0) && (!countries || countries.includes(hit.country))) {
              world = hit
              checkedWorld = null
              changed = true
              break
            }
          }
        }
        const extra = new Map<string, number>()
        for (const f of forms.slice(0, 3)) {
          for (const r of router.router.inspect(f, 252, { near }).routes.filter(allowed).slice(0, 3)) {
            if (!extra.has(r.country)) extra.set(r.country, r.probability)
          }
        }
        if (world && !extra.has(world.country)) extra.set(world.country, routes.find((r) => r.country === world!.country)?.probability ?? 0.05)
        for (const [code, prob] of [...extra].slice(0, 4)) {
          const pack = (yield code) as Country | null
          if (!pack) continue
          const prev = found.get(code) ?? []
          let bestFound: Found[] = []
          for (const f of forms.slice(0, 10)) {
            const m = regionFirst(plain(f), pack.find(f, 3, true))
            if (m[0]?.evidence?.exact && m[0].covered >= 0.99 && (!bestFound[0] || m[0].confidence > bestFound[0].confidence)) {
              bestFound = m.map((x) => ({ ...x, evidence: { ...x.evidence, exact: false, edits: 1 } }))
              break
            }
          }
          if (!bestFound.length && (!world || !world.verified) && forms[0].length >= 5) {
            const m = regionFirst(plain(forms[0]), pack.find(forms[0], 3, false))
            if (m[0] && (m[0].evidence?.edits ?? 2) <= 1 && m[0].covered >= 0.99 && m[0].confidence >= 0.4) {
              bestFound = m.map((x) => ({ ...x, evidence: { ...x.evidence, exact: false, edits: 1 } }))
            }
          }
          if (bestFound.length && (!prev[0] || !prev[0].evidence?.exact)) {
            found.set(code, bestFound)
            if (!open.some((r) => r.country === code)) open.push({ country: code, probability: Math.max(prob, 0.05) })
            changed = true
          }
        }
      }
    } else if (!nonLatin && !changed) {
      // Fuzzy check on deeper router ranks 3..4 when neither world nor packs found a clean match.
      if ((!top || (top.worldOwn && !world?.verified) || (top.evidence?.edits ?? 0) >= 2) && (nothing ?? 0) < 0.25) {
        for (const r of routes.slice(3, 5)) {
          if (r.probability < 0.02 || open.some((o) => o.country === r.country)) continue
          const pack = (yield r.country) as Country | null
          if (!pack) continue
          const m = regionFirst(key, pack.find(requested, depth, false))
          if (m[0] && m[0].covered >= 0.99 && (m[0].evidence?.edits ?? 2) <= 1 && m[0].confidence >= 0.4) {
            found.set(r.country, m)
            open.push(r)
            changed = true
            break
          }
        }
      }
      const vars = useWorld ? (yield ["variants", said, 24]) as string[] : []
      if (vars.length) {
        for (const r of open.slice(0, 3)) {
          const prev = found.get(r.country) ?? []
          if (prev[0]?.evidence?.exact && prev[0].covered >= 0.99) continue
          const pack = (yield r.country) as Country | null
          if (!pack) continue
          for (const v of vars) {
            const m = regionFirst(plain(v), pack.find(v, 3, true))
            if (m[0]?.evidence?.exact && m[0].covered >= 0.99) {
              found.set(r.country, m.map((x) => ({ ...x, evidence: { ...x.evidence, exact: false, edits: 1 } })))
              changed = true
              break
            }
          }
        }
        if (!changed && useWorld && (!world || (world.confidence < 0.2 && !world.verified))) {
          for (const v of vars.slice(0, 10)) {
            const hit = (yield ["inspect", v]) as World
            if (hit?.exact && hit.confidence >= 0.5 && hit.confidence > (world?.confidence ?? 0) && (!countries || countries.includes(hit.country))) {
              world = hit
              checkedWorld = null
              if (!open.some((o) => o.country === hit.country)) open.push({ country: hit.country, probability: routes.find((r) => r.country === hit.country)?.probability ?? 0.03 })
              changed = true
              break
            }
          }
        }
      }
    }
    if (changed) {
      if (world && !open.some((r) => r.country === world!.country)) open.push({ country: world.country, probability: 0.05 })
      best = yield* answer(open, open.map((r) => r.country), useWorld)
    }
  }
  // A translated attraction name may contain a major city in its original
  // spelling. The router sees the language of the description instead.
  if (landmark && router && (!best[0] || best[0].confidence < DOUBTFUL || best[0].worldOwn)) {
    const extra = new Set<string>()
    for (const word of plain(text).split(" ")) {
      if (word.length < 4 || landmarkTerm(word)) continue
      for (const code of router.cities.get(word) ?? []) {
        if (!found.has(code) && allowed({ country: code, probability: 1 })) extra.add(code)
      }
    }
    for (const country of [...extra].slice(0, 2)) open.push({ country, probability: 0.1 })
    if (extra.size) best = yield* answer(open, open.map(r => r.country), combined)
  }
  return finish()
}

function sighted(text: string, towns: Answer[], seen: Seen[], world?: World): Answer[] {
  if (!seen.length) return towns
  const sights = seen.map(({ sight, country, confidence, region }): Answer => ({
    name: sight.name, region, country, lat: sight.lat, lng: sight.lng, kind: sightKind(sight.kind), confidence,
    covered: sight.covered, size: sight.views * Math.log10(2), evidence: { exact: sight.alike === 1, edits: 0 },
  }))
  const [first] = seen, [town] = towns
  if (first.wins && town) {
    if (duplicate(town, sights[0])) return [{ ...town, confidence: Math.max(town.confidence, first.confidence) }, ...towns.slice(1), ...sights.slice(1)]
    const worldPrefersSight = !!world && world.confidence >= 0.5 && kilometres(world, sights[0]) < 25 && kilometres(world, town) >= 25
    const worldPrefersTown = !!world && world.confidence >= 0.7 && !town.worldOwn && kilometres(world, town) < 25 && kilometres(world, sights[0]) >= 25
    if (worldPrefersTown && (first.sight.kind === "town" || first.sight.covered < 0.85)) return [...towns, ...sights]
    if (!worldPrefersSight && !town.worldOwn && town.evidence?.exact && (town.covered ?? 0) >= 0.99 && first.sight.covered < 0.85) return [...towns, ...sights]
    const namesake = !worldPrefersSight && town.kind === "town" && plain(town.name) === plain(text) && plain(first.sight.name) === plain(town.name)
    if (namesake && (first.sight.kind === "town" || (first.sight.kind === "area" && first.country === town.country))) return [...towns, ...sights]
    if (first.confidence < LEAST && town.confidence >= LEAST) return [...towns, ...sights]
  }
  if (first.wins) return [...sights, ...towns.map((t) => ({ ...t, confidence: Math.min(t.confidence, sights[0].confidence) }))]
  return [...towns, ...sights.map((s) => ({ ...s, sightConfidence: s.confidence, confidence: Math.min(s.confidence, towns[0]?.confidence ?? 1) }))]
}

const sightKind = (kind: string) => kind === "town" || kind === "area" ? kind : "sight"
type Entity = Omit<Answer, "confidence"> & { postcode?: string }
function duplicate(a: Entity, b: Entity) {
  if (a.country !== b.country || a.kind !== b.kind) return false
  if (a.kind === "postcode") return (a.postcode ?? a.evidence?.postcode) === (b.postcode ?? b.evidence?.postcode)
  const km = kilometres(a, b)
  return km <= 0.25 || (km <= 2 && plain(a.name) === plain(b.name))
}

const round = (n: number, scale = 1e4) => Math.round(n * scale) / scale
const locales = new Map<string, Intl.DisplayNames | null>()
function displayName(code: string, language = "en") {
  // ICU versions disagree on the English name of PS. Preserve the SDK's spelling.
  if (code === "PS" && /^en(?:-|$)/i.test(language)) return "Palestinian Territories"
  try {
    if (!locales.has(language)) {
      if (locales.size >= 32) locales.clear()
      locales.set(language, Intl.DisplayNames?.supportedLocalesOf(language).length ? new Intl.DisplayNames(language, { type: "region", fallback: "none" }) : null)
    }
    return locales.get(language)?.of(code) ?? code
  } catch {
    return code
  }
}

function describe({ name, region, country, lat, lng, kind = "town", size = 4, postcode }: Entity, { near, language }: Options): Omit<Place, "confidence" | "matchCode"> {
  const clamp = (n: number, max: number) => round(Math.max(-max, Math.min(max, n)))
  const radius = kind === "country" ? 500 : kind === "area" ? 80 : kind === "postcode" ? 5 : kind === "sight" ?
    Math.max(1, Math.min(5, size - 3)) : Math.max(1, Math.min(60, 3.5 * (10 ** size / 100_000) ** 0.45))
  const dy = radius / 111.2, dx = dy / Math.max(0.01, Math.cos(lat * Math.PI / 180))
  const land = displayName(country, language)
  return {
    id: `${country}:${kind}:${plain(postcode ?? name).replaceAll(" ", "-")}:${lat.toFixed(2)},${lng.toFixed(2)}`,
    name, region: region || null, country, kind, lat: round(lat), lng: round(lng),
    timezone: timezoneOf(country, lat, lng, region),
    formatted: kind === "country" ? land : [name, region !== name && region, land].filter(Boolean).join(", "),
    viewport: [clamp(lng - dx, 180), clamp(lat - dy, 85), clamp(lng + dx, 180), clamp(lat + dy, 85)],
    ...(postcode && { postcode }),
    ...(near && { distanceKm: round(kilometres({ lat, lng }, near), 100) }),
  }
}

function threshold(options: Options, config: GeocoderConfig) {
  return options.minConfidence ?? config.minConfidence ?? (options.country ? LEAST_GIVEN : LEAST)
}

// Keep the pack's own uncertainty when we can account for the whole name.
// Coverage alone can match a person's first and last names to two places.
export function confidenceFor(text: string, answer: GateAnswer, weights?: number[]) {
  const { kind, evidence, confidence, covered, isGivenCountry } = answer
  if (isGivenCountry && evidence?.codeOnly && evidence.exact && evidence.postcode) {
    // A formatted leading postal code is stronger evidence than an arbitrary
    // number after a label like "Client". Require the actual stored code.
    const leading = /^(\d+[- ]\d+)\s+\p{L}/u.exec(text.trim())
    if (leading && leading[1].replace(/[- ]/, "") === evidence.postcode) return confidence
  }
  if (covered === 1 && evidence?.edits === 0 && (kind === "area" || kind === "town")) {
    const query = plain(text), name = plain(answer.name)
    if (kind === "area") {
      if (evidence.exact && query === name) return confidence
      // Packs expand municipal names (e.g. Township). Extending this to towns
      // would let product numbers beginning with "model" match Model Town.
      const municipality = isGivenCountry && confidence >= UNSURE && /^(.+) \d{4,6}$/.exec(query)
      if (municipality && name.startsWith(municipality[1] + " ")) return confidence
    }
    // Transport suffixes may have been stripped from the settlement name.
    if (evidence.exact && query.startsWith(name + " ") && /^(?:international airport|airport|airfield|airpark|heliport|station|hauptbahnhof)$/.test(query.slice(name.length + 1)))
      return confidence
  }
  return calibrate(text, answer, weights)
}

const softC = /s(?=[iey])/i

function matchCode(text: string, a: Entity, options: Options): MatchCode {
  const { kind, region, country } = a
  // The US pack includes phonetic spellings as aliases. Count the substitution
  // only when it restores the entire canonical town name.
  const city = text.slice(0, a.name.length)
  const phonetic = country === "US" && kind === "town" && softC.test(city) &&
    city.replace(softC, "c").toLowerCase() === a.name.toLowerCase() &&
    (text.length === a.name.length || /[\s,]/.test(text[a.name.length]))
  const evidence = phonetic
    ? { ...a.evidence, exact: false, edits: 1 as const } : a.evidence
  // Some packs return an area for a bare postal code, even for an inferred prefix.
  const postalOnly = kind === "postcode" || evidence?.codeOnly || (evidence?.postcode && postalKey(text) === postalKey(evidence.postcode))
  const name = postalOnly || !evidence ? "inferred" : evidence.exact ? "exact" : "fuzzy"
  const state = kind === "area" && (!region || plain(a.name) === plain(region))
  // State marks describe the query. A runner-up can be in a different state.
  const explicitRegion = region && (a.hasStateMark || /[,،，、]/.test(text)) &&
    text.split(/[,،，、]/).some(part => {
      const key = plain(part.replace(/\s+\d[\d-]*\s*$/, ""))
      if (key === plain(a.name) && kind !== "postcode") return false
      return matchesRegion(country, region, key) || (a.hasStateMark && key.endsWith(" " + plain(region)))
    })
  return {
    country: a.namedCountry || options.country === country ? "exact" : "inferred",
    region: state ? name : !region ? "not_applicable" : explicitRegion ? "exact" : "inferred",
    locality: state || kind === "country" ? "not_applicable" : name,
    postcode: evidence?.guessedCode ? "fuzzy" : evidence?.postcode ? "exact" : a.postcode ? "inferred" : "not_applicable",
    edits: evidence?.edits ?? 0,
  }
}

function matchesFilters(hit: Pick<Place, "country" | "kind" | "lat" | "lng">, options: Options) {
  const { near, radiusKm } = options
  return matchesScope(hit, options) && (!near || radiusKm == null || kilometres(hit, near) <= radiusKm)
}

function select(text: string, list: Answer[], options: CandidateOptions, config: GeocoderConfig) {
  const kept: Place[] = []
  const cutoff = threshold(options, config)
  const filters = options.country === "US" ? { ...options, country: undefined } : options
  for (const a of list) {
    if (!matchesFilters({ ...a, kind: a.kind ?? "town" }, filters)) continue
    // A country alone is weak evidence for a CRM label with no recorded population (Remote, US).
    if (!a.size && !a.hasStateMark && ambiguousTowns.has(text.toLowerCase())) continue
    const confidence = confidenceFor(a.localityQuery ?? text, a)
    // Abstention is a decision about the query. A weak runner-up shouldn't reverse it.
    if (confidence < cutoff) {
      if (!kept.length) break
      continue
    }
    if (kept.some((k) => duplicate(k, a))) continue
    kept.push({ ...describe({ ...a, postcode: a.evidence?.postcode }, options), matchCode: matchCode(text, a, options), confidence: Math.max(cutoff, round(confidence, 100)) })
    if (kept.length === (options.limit ?? 1)) break
  }
  return kept
}

function countryCode(value: string) {
  if (typeof value !== "string" || !/^[a-z]{2}$/i.test(value)) throw new TypeError("Expected a two-letter country code")
  const code = value.toUpperCase()
  return code === "UK" ? "GB" : code
}
// GeoNames countryInfo.txt, alpha-2 followed by alpha-3, excluding the two retired packs.
const countryCodes = new Map<string, string>()
for (const pair of `ADAND AEARE AFAFG AGATG AIAIA ALALB AMARM AOAGO AQATA ARARG ASASM ATAUT AUAUS AWABW AXALA AZAZE BABIH BBBRB
BDBGD BEBEL BFBFA BGBGR BHBHR BIBDI BJBEN BLBLM BMBMU BNBRN BOBOL BQBES BRBRA BSBHS BTBTN BVBVT BWBWA BYBLR
BZBLZ CACAN CCCCK CDCOD CFCAF CGCOG CHCHE CICIV CKCOK CLCHL CMCMR CNCHN COCOL CRCRI CUCUB CVCPV CWCUW CXCXR
CYCYP CZCZE DEDEU DJDJI DKDNK DMDMA DODOM DZDZA ECECU EEEST EGEGY EHESH ERERI ESESP ETETH FIFIN FJFJI FKFLK
FMFSM FOFRO FRFRA GAGAB GBGBR GDGRD GEGEO GFGUF GGGGY GHGHA GIGIB GLGRL GMGMB GNGIN GPGLP GQGNQ GRGRC GSSGS
GTGTM GUGUM GWGNB GYGUY HKHKG HMHMD HNHND HRHRV HTHTI HUHUN IDIDN IEIRL ILISR IMIMN ININD IOIOT IQIRQ IRIRN
ISISL ITITA JEJEY JMJAM JOJOR JPJPN KEKEN KGKGZ KHKHM KIKIR KMCOM KNKNA KPPRK KRKOR XKXKX KWKWT KYCYM KZKAZ
LALAO LBLBN LCLCA LILIE LKLKA LRLBR LSLSO LTLTU LULUX LVLVA LYLBY MAMAR MCMCO MDMDA MEMNE MFMAF MGMDG MHMHL
MKMKD MLMLI MMMMR MNMNG MOMAC MPMNP MQMTQ MRMRT MSMSR MTMLT MUMUS MVMDV MWMWI MXMEX MYMYS MZMOZ NANAM NCNCL
NENER NFNFK NGNGA NINIC NLNLD NONOR NPNPL NRNRU NUNIU NZNZL OMOMN PAPAN PEPER PFPYF PGPNG PHPHL PKPAK PLPOL
PMSPM PNPCN PRPRI PSPSE PTPRT PWPLW PYPRY QAQAT REREU ROROU RSSRB RURUS RWRWA SASAU SBSLB SCSYC SDSDN SSSSD
SESWE SGSGP SHSHN SISVN SJSJM SKSVK SLSLE SMSMR SNSEN SOSOM SRSUR STSTP SVSLV SXSXM SYSYR SZSWZ TCTCA TDTCD
TFATF TGTGO THTHA TJTJK TKTKL TLTLS TMTKM TNTUN TOTON TRTUR TTTTO TVTUV TWTWN TZTZA UAUKR UGUGA UMUMI USUSA
UYURY UZUZB VAVAT VCVCT VEVEN VGVGB VIVIR VNVNM VUVUT WFWLF WSWSM YEYEM YTMYT ZAZAF ZMZMB ZWZWE`.split(/\s+/)) {
  countryCodes.set(pair.slice(0, 2), pair.slice(0, 2))
  countryCodes.set(pair.slice(2), pair.slice(0, 2))
}
const countryAliases = new Map([
  ["uk", "GB"], ["great britain", "GB"], ["united states of america", "US"], ["america", "US"],
  ["republic of korea", "KR"], ["south korea", "KR"], ["holland", "NL"], ["turkey", "TR"],
  ["turkiye", "TR"], ["uae", "AE"], ["czech republic", "CZ"], ["vietnam", "VN"],
  // GeoNames spellings and endonyms outside the router's language set.
  ["antigua and barbuda", "AG"], ["bonaire saint eustatius and saba", "BQ"], ["cocos islands", "CC"],
  ["democratic republic of the congo", "CD"], ["republic of the congo", "CG"], ["ivory coast", "CI"],
  ["south georgia and the south sandwich islands", "GS"], ["hong kong", "HK"], ["heard island and mcdonald islands", "HM"],
  ["saint kitts and nevis", "KN"], ["macao", "MO"], ["macau", "MO"], ["the netherlands", "NL"],
  ["saint pierre and miquelon", "PM"], ["palestinian territory", "PS"], ["svalbard and jan mayen", "SJ"],
  ["sao tome and principe", "ST"], ["turks and caicos islands", "TC"], ["trinidad and tobago", "TT"],
  ["united states minor outlying islands", "UM"], ["vatican", "VA"], ["saint vincent and the grenadines", "VC"],
  ["st vincent the grenadines", "VC"], ["wallis and futuna", "WF"], ["føroyar", "FO"], ["kalaallit nunaat", "GL"], ["letzebuerg", "LU"],
  ["u rwanda", "RW"], ["soomaaliya", "SO"], ["тоҷикистон", "TJ"], ["iningizimu afrika", "ZA"],
  [plain("འབྲུག"), "BT"], [plain("조선민주주의인민공화국"), "KP"],
])
export function structuredCountry(land: string) {
  const value = land.trim()
  const short = value.replaceAll(".", "")
  const code = countryCodes.get(short.toUpperCase()) ?? countryAliases.get(plain(short))
  if (code) return code
  // Reuse the router's lazy Intl.DisplayNames tables for English and native names.
  const { isCountry, named } = marked(value, noCities)
  return isCountry ? named[0]?.country : undefined
}

const ambiguousTowns = new Set(["earth", "remote", "none", "other", "hybrid"])
const placeholders = new Set([
  "fully remote", "work from home", "wfh", "worldwide", "global", "international",
  "anywhere", "everywhere", "n/a", "na", "null", "nil", "unknown", "unspecified",
  "tbd", "tba", "virtual", "online", "distributed", "-", "--", "?", "unassigned", "not provided",
  "emea", "apac", "latam", "dach",
])
// Apply these to whole fields only. A company or department before a delivery
// address is useful context, and two-letter suffixes can also be state codes.
const business = /[\s,](?:ll[cp]|inc(?:orporated)?|ltd|limited|gmbh|sarl|srl|sas|bv|nv|ag|sa|ab|oy|aps|asa?|sp z oo|corp(?:oration)?|plc|kk|sdn bhd|holdings|partners|capital|ventures|advisors)$/i
const saasLabel = /\bsaas\b|[\s,](?:saas|software)\s+(?:company|solutions|platform|agency|studios?|group|services)$|,\s*(?:saas|software)\b/i
const geographicSuffix = /,\s*(?:ag|as)$/i
function nonAddress(text: string) {
  if (/^(?:https?:\/\/|www\.|\S+@\S+\.\S+$|\{\{.*\}\}$)/i.test(text)) return true
  if (/^(?:inv(?:oice)?|order|ticket|sku|acct|po|receipt)[ #:-]+\d[\w-]*$/i.test(text)) return true
  if (/^(?:remote|hybrid|distributed|work from home|wfh)(?:\s*[-–—(]| only$)|^(?:sales|support|marketing) team\b/i.test(text)) return true
  if (/^(?:junior|senior|lead|principal|staff) [a-z ]+ (?:analyst|architect|engineer|executive|manager|designer)$/i.test(text)) return true
  // Administrative labels also occur at the end of complete addresses.
  if (/\d{3}|\b(?:municipal corporation|(?:distrito|regi[oó]n|provincia) capital)$/i.test(text)) return false
  if (saasLabel.test(text) && !/\b\d+\s+\p{L}/u.test(text) && !/^saas\b/i.test(text.trim())) return true
  if (!business.test(text.replaceAll(".", ""))) return false
  // AB, SA and NV are also common address suffixes. Check them against
  // the actual region after lookup, unless punctuation spells out initials.
  return !/[ ,](?:ab|sa|nv)$/i.test(text) && !geographicSuffix.test(text)
}
function isPlaceholder(value: string, corroborated = false) {
  const key = value.toLowerCase()
  return placeholders.has(key) || (!corroborated && ambiguousTowns.has(key))
}
const compact = (text: string) => query(text).trim().replace(/\s+/g, " ")
const zipPlus4 = /(?<![^\s,])(\d{5})-\d{4}(?=\s*(?:$|,?\s*(?:U\.?S\.?(?:A\.?)?|United States(?: of America)?)$))/i

// GeoNames uses English region labels in the global index and local ones in some packs.
const regionNames = new Map([
  ["CH:ag", "aargau"],
  ["NL:noord holland", "North Holland"], ["NL:zuid holland", "South Holland"],
  ["IT:lombardia", "Lombardy"], ["ES:catalunya", "Catalonia"], ["PT:lisboa", "Lisbon"],
  ["CY:paphos", "Pafos"], ["CY:famagusta", "Ammochostos"], ["BH:capital", "Manama"],
  ["CL:metropolitana", "Santiago Metropolitan"], ["VE:distrito capital", "Distrito Federal"],
])
// GeoNames numeric admin1 codes and Japanese ISO 3166-2 prefecture numbers.
const adminCodes: Record<string, string[]> = {
  DE: "BW BY HB HH HE NI NW RP SL SH BB MV SN ST TH BE".split(" "),
  AU: "ACT NSW NT QLD SA TAS VIC WA".split(" "),
  BR: "AC AL AP AM BA CE DF ES - - MS - MA MT MG PA PB PR - PI RJ RN RS RO RR SC SP SE GO PE TO".split(" "),
  JP: ("Hokkaido Aomori Iwate Miyagi Akita Yamagata Fukushima Ibaraki Tochigi Gunma Saitama Chiba Tokyo Kanagawa Niigata " +
    "Toyama Ishikawa Fukui Yamanashi Nagano Gifu Shizuoka Aichi Mie Shiga Kyoto Osaka Hyogo Nara Wakayama Tottori Shimane " +
    "Okayama Hiroshima Yamaguchi Tokushima Kagawa Ehime Kochi Fukuoka Saga Nagasaki Kumamoto Oita Miyazaki Kagoshima Okinawa").split(" "),
}
function regionKey(country: string, name: string) {
  if (/^\d\d$/.test(name)) return adminCodes[country]?.[+name - 1] ?? name
  const key = plain(name).replace(/^st /, "saint ")
    .replace(/^(?:state of|emirate of|provincie|comunidad de|kanton|region de|provincia de|region|muhafazat|commune de|municipality of|gouvernorat de|castello di|raionul|wilaya de) /, "")
    .replace(/ (?:county|province|region|district|state|oblast|governorate|department|division|parish|(?:autonomous )?republic|megye|fylke|municipality|dzongkhag|citta)$/, "")
    .replace(/sky kraj$/, "")
  return regionNames.get(country + ":" + key) ?? key
}
function sameRegion(country: string, name: string, region: string) {
  return matchesRegion(country, name, region) || matchesRegion(country, regionKey(country, name), regionKey(country, region))
}

// A municipality named for its seat can have a declined or translated
// name. Suggestions are prefix matches, so first verify the full seat name.
function seatOfRegion(pack: Pack, hit: Found, city: string, state: string) {
  if (!hit.region || hit.kind !== "town") return false
  const key = regionKey(pack.country, state)
  if (key.length < 4) return false
  if (key !== plain(city) && key !== plain(hit.name).replace(/ city$/, "")) {
    const [seat] = pack.find(state, 1, true)
    if (!seat?.evidence?.exact || seat.covered !== 1 || seat.lat !== hit.lat || seat.lng !== hit.lng ||
        !sameRegion(pack.country, hit.region, hit.name)) return false
  }
  const areas = pack.suggest(key, 10, { kinds: ["area"] }).filter(p => !p.region)
  return areas.length === 1 && areas[0].name === hit.region
}

// Both the canonical and alias lists are sorted. Require a complete key, never a prefix or edit.
function* exactEntries(index: SuggestIndex, city: string) {
  const key = foldSuggest(city)
  for (const list of index.lists) {
    let lo = 0, hi = list.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (list.key(mid) < key) lo = mid + 1
      else hi = mid
    }
    for (let i = lo; i < list.length && list.key(i) === key; i++) {
      const id = list.id(i), rank = index.ranks[id]
      const kind = suggestKinds[rank >>> 6]
      const home = index.homes[index.home[id]]
      yield { name: index.name(id), country: home.slice(0, 2), region: home.slice(2) || null,
        lat: index.lat[id], lng: index.lng[id], kind, size: (rank & 63) / 4 }
    }
  }
}

// Some labels are also towns (Nola, Italy) or airports. Only expand a whole city field in context.
const metros = new Map<string, [city: string, state: string]>([
  ["nyc", ["New York", "NY"]], ["sf", ["San Francisco", "CA"]], ["la", ["Los Angeles", "CA"]],
  ["dc", ["Washington", "DC"]], ["washington dc", ["Washington", "DC"]],
  ["philly", ["Philadelphia", "PA"]], ["vegas", ["Las Vegas", "NV"]], ["nola", ["New Orleans", "LA"]],
  ["atl", ["Atlanta", "GA"]], ["htx", ["Houston", "TX"]], ["atx", ["Austin", "TX"]],
])
function metro(city: string, region: string, country?: string) {
  const key = city.toLowerCase().replaceAll(".", "")
  if (key === "cdmx" && (!country || country === "MX")) return { city: "Mexico City", country: "MX" }
  if (key === "ldn" && country === "GB") return { city: "London", country }
  const entry = metros.get(key)
  if (!entry || (country && country !== "US")) return
  const [name, state] = entry
  if (region && !matchesRegion("US", state, region)) return
  if (!country && !region && !["nyc", "dc", "washington dc"].includes(key)) return
  return { city: name, country: "US" }
}

const postalKey = (text: string) => text.toUpperCase().replace(/[\s-]/g, "")

// New York ZIPs can name a neighborhood instead of its borough or parent city.
const boroughs: Record<string, string> = {
  "100": "Manhattan", "101": "Manhattan", "102": "Manhattan", "103": "Staten Island", "104": "The Bronx",
  "111": "Queens", "112": "Brooklyn", "113": "Queens", "114": "Queens", "116": "Queens",
}

function postalLocality(pack: Pack, place: Place, postal: Pick<Place, "name" | "region" | "lat" | "lng">, city: string, key: string) {
  const name = plain(place.name), label = plain(postal.name)
  if (label === name || label === plain(city)) return true
  // French arrondissement labels carry the last two digits of the postal code.
  if (place.country === "FR" && label === name + " " + key.slice(-2)) return true
  if (place.country === "JP" && label === name + " ku") return true
  if (place.country === "PH" && name === label + " city") return true
  // Andorran postal codes identify parishes, not individual villages.
  if (place.country === "AD" && place.region && sameRegion("AD", place.region, postal.name)) return true
  // The East Asian packs store the administrative hierarchy. A ward can
  // share a name with another city's ward, so verify its actual coordinates.
  if (/^(?:JP|KR|CN)$/.test(place.country) && / (?:ku|gu|eup|myeon|dong|district)$/.test(label)) {
    const [ward] = pack.find(postal.name + ", " + city, 1, true)
    if (ward?.kind === "area" && ward.covered === 1 && ward.evidence?.exact && ward.name === postal.name &&
        ward.lat === postal.lat && ward.lng === postal.lng) return true
  }
  if (place.country === "US" && place.region === "New York") {
    const borough = boroughs[key.slice(0, 3)]
    if (borough && (place.name === borough || name === "new york" || name === "new york city")) return true
  }
  // The global and country indexes can use different canonical names for one town.
  return pack.find(city, 20, true).some(p => p.kind === "town" && p.evidence?.exact && p.covered === 1 &&
    p.name === postal.name && p.region === postal.region && kilometres(p, place) < 5)
}

// Some packs index only the delivery district. Validate the entire format
// before reducing a full code to the key used by that directory.
function postalDistrict(country: string, key: string) {
  switch (country) {
    case "GB": if (/^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/.test(key)) return key.slice(0, -3); break
    case "CA": if (/^[A-Z]\d[A-Z]\d[A-Z]\d$/.test(key)) return key.slice(0, 3); break
    case "IE": if (/^[A-Z]\d[\dW][A-Z\d]{4}$/.test(key)) return key.slice(0, 3); break
    case "MT": if (/^[A-Z]{3}\d{4}$/.test(key)) return key.slice(0, 3); break
    case "NL": if (/^\d{4}[A-Z]{2}$/.test(key)) return key.slice(0, 4); break
    case "AR": if (/^[A-Z]\d{4}[A-Z]{3}$/.test(key)) return key.slice(1, 5); break
    case "LU": if (/^L\d{4}$/.test(key)) return key.slice(1); break
  }
  return key
}

// GeoNames countryInfo formats for countries without a postcode directory.
// A correctly formed code can accompany a verified city and region but cannot
// identify a city, settle a conflict or supply coordinates on its own.
function validUnindexedCode(country: string, key: string) {
  if (/^0+$/.test(key)) return false
  if (/^\d{5}$/.test(key)) return /^(BA|BL|BT|DJ|EG|EH|GR|IL|IQ|JO|XK|KW|LA|ME|MF|MM|MU|MV|NA|NI|NP|SA|SD|SN|TF|TL|TZ|UG|ZM|BB)$/.test(country)
  if (/^\d{6}$/.test(key)) return /^(KG|KH|KP|KZ|NG|TJ|TM|TT|UZ)$/.test(country)
  if (/^\d{4}$/.test(key)) return /^(BH|CV|ET|GE|GW|LB|LR|MZ|NE|SV|TN|VE)$/.test(country)
  if (/^\d{3}$/.test(key)) return /^(BH|GN|LS|MG|OM|PG)$/.test(country)
  return /^(?:BB:BB\d{5}|(?:BN|KI):[A-Z]{2}\d{4}|(?:CD|GY|IL):\d{7}|KY:KY\d{5}|LB:\d{8}|PS:P(?:\d{3}|\d{7})|SV:CP\d{4})$/.test(country + ":" + key)
}

function checkConfidence(value?: number) {
  if (value !== undefined && !(typeof value === "number" && value >= 0 && value <= 1)) throw new TypeError("minConfidence must be between 0 and 1")
}
function clean<T extends CandidateOptions>(options: T): T {
  if (!options || typeof options !== "object" || Array.isArray(options)) throw new TypeError("Expected an options object")
  const { country, countries, kinds, bbox, near, radiusKm, limit, signal } = options
  if (countries !== undefined && (!Array.isArray(countries) || !countries.length)) throw new TypeError("countries must be a nonempty array")
  if (kinds !== undefined && (!Array.isArray(kinds) || !kinds.length || ![...kinds].every((k) => ["area", "country", "town", "postcode", "sight"].includes(k)))) throw new TypeError("Expected an array of place kinds")
  if (bbox !== undefined && (!Array.isArray(bbox) || bbox.length !== 4 || ![...bbox].every((x, i) => Number.isFinite(x) && Math.abs(x) <= (i % 2 ? 90 : 180)) || bbox[1] > bbox[3])) throw new TypeError("Expected [west, south, east, north] in degrees")
  if (near !== undefined && !(near && Number.isFinite(near.lat) && Number.isFinite(near.lng) && Math.abs(near.lat) <= 90 && Math.abs(near.lng) <= 180)) throw new TypeError("Expected near.lat and near.lng in degrees")
  if (radiusKm !== undefined && (!Number.isFinite(radiusKm) || radiusKm <= 0)) throw new TypeError("radiusKm must be finite and positive")
  if (limit !== undefined && !(Number.isInteger(limit) && limit >= 1 && limit <= 20)) throw new TypeError("limit must be an integer from 1 to 20")
  checkConfidence(options.minConfidence)
  signal?.throwIfAborted()
  return { ...options, country: country === undefined ? undefined : countryCode(country), countries: countries && [...new Set(Array.from(countries, countryCode))] }
}
function isBatchWrapper(row: BatchQuery): row is Exclude<BatchQuery, QueryInput> {
  return typeof row === "object" && row !== null && ("query" in row || "text" in row || "options" in row)
}

function query(text: string) {
  if (typeof text !== "string") throw new TypeError("Expected a string")
  return text.toWellFormed()
}

function normalizeInput(input: QueryInput, options: Options): QueryInput | null {
  if (typeof input === "string") return compact(input)
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("Expected an address object")
  const field = (value = "") => compact(value)
  const land = field(input.country), region = field(input.region)
  let country = land ? structuredCountry(land) : options.country
  if (land && (!country || (options.country && options.country !== country))) return null
  let postcode = field(input.postcode)
  if ((!country || country === "US") && /^\d{5}-\d{4}$/.test(postcode)) {
    country = "US"
    postcode = postcode.slice(0, 5)
  }
  const street = field(input.street)
  const cities = [field(input.city), field(input.locality)].filter(Boolean)
  if (cities.some(city => isPlaceholder(city, !!(region || postcode || country)) || nonAddress(city))) return null
  if (!cities.length && !postcode && !region && !street && !land) return null
  const [city, locality] = cities.map(name => metro(name, region, country)?.city ?? name)
  return { street, city, locality, region, postcode, country }
}

function batchKey(input: QueryInput, opts: Options, signalId?: number) {
  const { country, countries, kinds, bbox, near, radiusKm, language, minConfidence } = opts
  // Keep ZIP+4 distinct from an unscoped five-digit number while ignoring delivery routes.
  const zip = typeof input === "string" && (!country || country === "US") && zipPlus4.test(input)
  const fields = typeof input === "string"
    ? [zip ? input.replace(zipPlus4, "$1") : input]
    : [input.street, input.city, input.locality, input.region, input.postcode, input.country]
  // Both the model (e.g. airport codes) and a caller's fallback can distinguish case.
  return JSON.stringify([fields, zip, country, countries, kinds, bbox, near?.lat, near?.lng, radiusKm, language, minConfidence, signalId])
}

type Decoded = { part: Part | null; bytes: number }
async function decode(files: Files, name: string, words?: Reader): Promise<Decoded> {
  if (name === "world") {
    if (!files.world) throw new Error("A resident world model is required for synchronous scoring")
    return { part: await files.world(), bytes: HELD_WORLD }
  }
  if (name === "reverse") return { part: await files.reverse(), bytes: 60e6 }
  if (name === "router") {
    const [router, cities, index] = await Promise.all([files.router(), files.cities(), files.index()])
    const bytes = router.byteLength * 2 + cities.byteLength * 24 + index.byteLength * 4
    const part = { router: openRouter(router), cities: openCities(cities), index: openIndex(index) }
    cities.transfer?.(0)
    return { part, bytes }
  }
  if (name === "suggest") {
    const part = openSuggestIndex(await files.suggest())
    return { part, bytes: part.bytes }
  }
  if (name === "words" || name === "rare") {
    const bytes = await files[name]()
    if (name === "rare") return { part: openIndex(bytes), bytes: bytes.byteLength * 4 }
    const entry = { part: openWords(bytes), bytes: bytes.byteLength * 9 }
    bytes.transfer?.(0)
    return entry
  }
  // A landmark lookup only needs the sight tail. In small caches, decoding the rest
  // of a large country alongside the reverse map can exhaust the isolate.
  if (name.endsWith("-nearby")) {
    const bytes = await files.pack(name.slice(0, 2))
    if (!bytes || bytes.byteLength < 8 || new DataView(bytes).getUint32(0) !== MAGIC) return { part: null, bytes: 0 }
    const start = 8 + new DataView(bytes).getUint32(4)
    const sights = new Uint8Array(bytes, start).slice()
    bytes.transfer?.(0)
    return { part: openSights(sights, words!.keyOf), bytes: 9 * sights.byteLength }
  }
  const apart = name.endsWith("-sights")
  const bytes = await (apart ? files.apart(name.slice(0, 2)) : files.pack(name))
  if (!bytes) return { part: null, bytes: 0 }
  if (apart) return { part: openSights(new Uint8Array(bytes), words!.keyOf), bytes: bytes.byteLength * 8 }
  const { pack, sights } = parted(bytes)
  // parted copied both halves. Release the download before allocating the decoded indexes.
  if (pack !== bytes) bytes.transfer?.(0)
  const asian = new DataView(pack).getUint32(0) === 0x41534941
  const held = pack.byteLength * (asian ? HELD_ASIA : HELD) + 8 * (sights?.length ?? 0)
  const part: Country = withRegions(pack, openPack(pack))
  pack.transfer?.(0)
  // Repeated keystrokes and rescoring tend to resolve the same few landmarks.
  const locate = part.regionAt
  const regions = new Map<number, string | null>()
  part.regionAt = (lat, lng) => {
    const key = Math.round(lat * 1e4) * 4e6 + Math.round(lng * 1e4)
    const known = regions.get(key)
    if (known !== undefined) return known
    if (regions.size === 256) regions.clear()
    const region = locate(lat, lng)
    regions.set(key, region)
    return region
  }
  if (sights) part.sights = openSights(sights, words!.keyOf)
  return { part, bytes: held }
}

/** For the local tuning tools. A scorer can afford to keep all decoded packs resident. */
async function scorer(files: Files, countries: string[], config: GeocoderConfig) {
  const parts = new Map<string, Part | null>()
  for (const name of ["words", "router", "rare", "world", ...countries, ...countries.map((c) => c + "-sights")])
    parts.set(name, (await decode(files, name, parts.get("words") as Reader)).part)
  function run(work: Search<Answer[]>) {
    let step = work.next()
    while (!step.done) {
      const request = step.value
      if (typeof request === "string") step = work.next(parts.get(request) ?? null)
      else step = work.next(queryWorld(parts.get("world") as WorldPackage, request))
    }
    return step.value
  }
  return {
    inspect(text: string, options: CandidateOptions = {}, rank?: typeof choose) {
      return run(rank ? searchWhole(query(text), clean(options), true, rank) : search(query(text), clean(options), true))
    },
    forward(text: string, options: Options = {}) {
      const opts = clean(options)
      return select(text, run(resolveSearch(query(text), opts, true)), opts, config)[0] ?? null
    },
    candidates: (text: string, options: CandidateOptions = {}) => {
      const opts = clean({ limit: 5, ...options })
      return select(text, run(resolveSearch(query(text), opts, true)), opts, config)
    },
  }
}

/** Shared work never receives a caller's signal. The caller can stop waiting at any point. */
function wait<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"))
    signal.addEventListener("abort", abort, { once: true })
    if (signal.aborted) abort()
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort))
  })
}

type Load = (name: string) => Promise<Part | null>

function cache(files: Files, room: number) {
  const held = new Map<string, Decoded>()
  type Loan = { work: Promise<Part | null>; borrows: number; disposable?: Country }
  const pending = new Map<string, Loan>()
  let total = 0
  // A Worker may revisit a country before V8 has collected its evicted buffers.
  // Reuse that allocation on explicit loads only. A weak reference never counts as a warm pack.
  const evicted = new Map<string, { ref: WeakRef<Part>; bytes: number }>()
  let queue = Promise.resolve()
  function reserve(bytes: number) {
    for (const [name, entry] of held) {
      if (total + bytes <= room) break
      // Sights keep the key reader alive. Retain its single shared copy while any packs remain.
      if (name === "words" && room >= entry.bytes) continue
      total -= entry.bytes
      if (room > 0 && room <= 60e6 && entry.part) evicted.set(name, { ref: new WeakRef(entry.part), bytes: entry.bytes })
      held.delete(name)
    }
  }
  function peek(name: string) {
    const entry = held.get(name)
    if (!entry) return
    held.delete(name)
    held.set(name, entry)
    return entry.part
  }
  function estimate(name: string) {
    const sizes = files.sizes
    if (name === "reverse") return 65e6
    if (name === "world") return HELD_WORLD
    if (name === "router") return 10e6
    if (name === "words" || name === "rare") return 2e6
    if (name === "suggest") return 10e6
    if (name.endsWith("-sights")) return (sizes?.[name] ?? 0) * 10
    if (name.endsWith("-nearby")) return (sizes?.[name.slice(0, 2)] ?? 2e6) * 3
    return (sizes?.[name] ?? 2e6) * (/^(CN|JP|KR|HK|MO|TW)$/.test(name) ? HELD_ASIA : 8)
  }
  // Count borrowers before awaiting a shared decode. An aborted caller can release
  // its loan before the pack exists, in which case the decoder does the cleanup.
  async function withParts<T>(use: (load: Load) => Promise<T>, singlePack = false): Promise<T> {
    const mine = new Map<string, Loan>()
    function load(name: string): Promise<Part | null> {
      const known = mine.get(name)
      if (known) return known.work
      // Under a Worker memory cap, release previously decoded uncached country packs before opening
      // another so multi-country forward queries never hold multiple large packs resident at once.
      if (singlePack && room <= 60e6 && /^[A-Z]{2}$/.test(name)) {
        for (const [other, old] of mine) {
          if (other !== name && /^[A-Z]{2}$/.test(other)) {
            mine.delete(other)
            if (--old.borrows === 0) old.disposable?.dispose?.()
          }
        }
      }
      const loan = shared(name, load)
      // These readers return plain values. Let the LRU evict them between requests
      // instead of pinning them alongside every subsequent country decode.
      if (room <= 60e6 && (name === "rare" || (singlePack && (name === "world" || name.endsWith("-sights"))))) return loan.work
      loan.borrows++
      mine.set(name, loan)
      return loan.work
    }
    try {
      return await use(load)
    } finally {
      for (const loan of mine.values()) {
        if (--loan.borrows === 0) loan.disposable?.dispose?.()
      }
    }
  }
  function retain(name: string, entry: Decoded) {
    // Sight readers share the same dictionary. Reuse it until GC without
    // keeping a strong reference or making any country pack reusable.
    if (!room && files.worldLookup && name === "words" && entry.part)
      evicted.set(name, { ref: new WeakRef(entry.part), bytes: entry.bytes })
    if (!room || entry.bytes > room) return
    // Sight readers close over the words dictionary. If it couldn't fit, don't
    // keep an unaccounted copy alive through a smaller pack.
    if (entry.part && ("sights" in entry.part || "nearby" in entry.part) && !held.has("words")) return
    reserve(entry.bytes)
    // The shared key reader may still occupy space after all other evictions.
    if (total + entry.bytes > room) return
    held.set(name, entry)
    total += entry.bytes
  }
  function ready(part: Part | null): Loan {
    return { work: Promise.resolve(part), borrows: 0 }
  }
  function shared(name: string, load: Load): Loan {
    const known = peek(name)
    if (known !== undefined) return ready(known)
    const old = evicted.get(name)
    if (old) {
      evicted.delete(name)
      const part = old.ref.deref()
      if (part) {
        retain(name, { part, bytes: old.bytes })
        return ready(part)
      }
    }
    if (name.endsWith("-sights") && files.sizes && !files.sizes[name]) return ready(null)
    const current = pending.get(name)
    if (current) return current
    const country = /^[A-Z]{2}(-(sights|nearby))?$/.test(name)
    const keys = country ? load("words") : undefined
    async function run() {
      try {
        const words = await keys as Reader | undefined
        reserve(estimate(name))
        const entry = await decode(files, name, words)
        if (pending.get(name) === loan) retain(name, entry)
        // Only a fresh pack that never entered the LRU can be disposed. Evicted
        // packs can still be promoted through a WeakRef or used by a warm caller.
        if (country && name.length === 2 && entry.part && held.get(name) !== entry)
          loan.disposable = entry.part as Country
        return entry.part
      } finally {
        if (pending.get(name) === loan) pending.delete(name)
        if (!loan.borrows) loan.disposable?.dispose?.()
      }
    }
    // Queue the fetch too, so no decompressed buffers pile up behind the decoder.
    const work = room <= 60e6 ? queue.then(run) : run()
    if (room <= 60e6) queue = work.then(() => {}, () => {})
    const loan: Loan = { work, borrows: 0 }
    pending.set(name, loan)
    return loan
  }
  function loadedSights() {
    // Loading the map can evict forward packs. Take only the sight readers the caller was
    // promised, without retaining the country decoders during a reverse batch.
    const readers = new Map<string, Sights>()
    for (const [name, { part }] of held) {
      if (!part) continue
      if (name.endsWith("-sights") || name.endsWith("-nearby")) readers.set(name.slice(0, 2), part as Sights)
      else if ("sights" in part && part.sights) readers.set(name, part.sights)
    }
    return readers
  }
  return { withParts, peek, loadedSights, clear() { held.clear(); pending.clear(); evicted.clear(); total = 0 } }
}

type Ranked = SuggestCandidate & { matchedBy: Suggestion["matchedBy"]; evidence?: Entity["evidence"] }

function suggestIn(prefix: string, options: SuggestOptions, depth: number, pack: Country, sights: Sights | undefined, span: Span | undefined, hits: Ranked[]) {
  const { near, kinds } = options
  const wanted = kinds?.filter((k) => k !== "sight")
  if (!wanted || wanted.length) {
    for (const hit of pack.suggest(prefix, depth, { near, kinds: wanted })) {
      if (!matchesFilters(hit, options)) continue
      const size = hit.size ?? (hit.kind === "postcode" ? 5 : 3)
      const score = suggestionScore(prefix, hit.postcode ?? hit.name, size, hit.kind, near && kilometres(hit, near))
      hits.push({ ...hit, size, score, matchedBy: "pack" })
    }
  }
  const types = kinds?.flatMap((k) => k === "sight" ? ["sight", "nature", "stop"] as const : k === "area" || k === "town" ? [k] : [])
  if (!sights || (types && !types.length)) return
  // Translated names are stored as fingerprints. Only a complete key can match one.
  const matches = sights.suggest(prefix, depth, { near, kinds: types })
  const aliases = span ? sights.find([span]).filter((hit) => hit.alike === 1) : []
  const key = plain(prefix)
  for (const hit of [...matches, ...aliases]) {
    const { lat, lng, name } = hit
    const kind = sightKind(hit.kind), country = pack.country
    if (!matchesFilters({ lat, lng, kind, country }, options)) continue
    const size = hit.views * Math.log10(2)
    const spelling = kind === "sight" && plain(name) === key ? "canonical" : "alike" in hit ? "alias" : undefined
    const score = suggestionScore(prefix, "alike" in hit ? prefix : name, size, kind, near && kilometres(hit, near))
    hits.push({ country, lat, lng, name, spelling, region: null, locate: () => pack.regionAt(lat, lng), kind, size, score, matchedBy: "sight" })
  }
}

async function globalSuggestions(input: string, options: SuggestOptions, load: () => Promise<SuggestIndex>) {
  const raw = query(input)
  const opts = clean(options)
  if (raw.length > LONGEST) return
  const parsed = parseSuggestQuery(raw)
  const prefix = parsed.placeRaw
  if (!parsed.placePrefix) return
  const { country, countries, limit = 5, signal, kinds, bbox, near } = opts
  if (country && countries && !countries.includes(country)) return
  const pool = parsed.contextPrefix ? Math.max(60, limit * 10) : limit * 2
  const global = await wait(load(), signal)
  const filters = {
    limit: Math.max(20, pool),
    countries: country ? new Set([country]) : countries && new Set(countries),
    kinds: kinds && new Set(kinds), bbox, near, radiusKm: opts.radiusKm,
  }
  const hits: Ranked[] = querySuggestIndex(global, parsed, filters).map(hit => {
    // The index can recover both errors itself. Preserve the same evidence
    // as the retry below when a soft C and a dropped letter explain the name.
    const typed = parsed.placePrefix
    const corrected = hit.kind === "town" && hit.spelling !== "alias" && typed.length >= 8 && softC.test(typed) &&
      foldSuggest(hit.name).length === typed.length + 1 && isOneEdit(typed.replace(softC, "c"), foldSuggest(hit.name))
    return { ...hit, matchedBy: "global", evidence: corrected ? { exact: false, edits: 2 } : undefined }
  })
  // A soft C written as S can coincide with a dropped letter. Retry only on
  // long misses so short prefixes never gain a second edit.
  if (!hits.length && parsed.placePrefix.length >= 8 && softC.test(parsed.placePrefix)) {
    const placePrefix = parsed.placePrefix.replace(softC, "c")
    for (const hit of querySuggestIndex(global, { ...parsed, placePrefix }, filters)) {
      const target = foldSuggest(hit.name)
      if (hit.kind !== "town" || hit.spelling === "alias" || target.length !== placePrefix.length + 1 || !isOneEdit(placePrefix, target)) continue
      hits.push({ ...hit, matchedBy: "global", highlights: [], evidence: { exact: false, edits: 2 } })
    }
  }
  return { raw, opts, prefix, parsed, pool, hits, limit }
}

function finishSuggestions({ raw, opts, hits, parsed, limit }: NonNullable<Awaited<ReturnType<typeof globalSuggestions>>>) {
  const kept = dedupeSuggestions(applyContextFilter(hits, parsed.contextPrefix), limit)
  return kept.map(hit => {
    if (hit.locate) hit.region = hit.locate()
    const highlights = hit.highlights ?? highlightMatch(hit.name, parsed.placeRaw)
    return { ...describe(hit, opts), matchCode: matchCode(raw, hit, opts), highlights, score: hit.score, matchedBy: hit.matchedBy }
  })
}

// The standalone picker owns one index, with no router or country-pack dependencies.
export function connectAutocomplete(read: () => Promise<ArrayBuffer>, clear: () => Promise<void>) {
  let loading: Promise<SuggestIndex> | undefined
  function load() {
    if (loading) return loading
    const work = read().then(openSuggestIndex).catch(error => {
      if (loading === work) loading = undefined
      throw error
    })
    return loading = work
  }
  return {
    async suggest(input: string, options: SuggestOptions = {}) {
      const result = await globalSuggestions(input, options, load)
      return result ? finishSuggestions(result) : []
    },
    async preload({ signal }: Pick<Options, "signal"> = {}) {
      signal?.throwIfAborted()
      await wait(load(), signal)
    },
    clearCache() {
      loading = undefined
      return clear()
    },
  }
}

export function connect(files: Files, room = 250e6, config: GeocoderConfig = {}) {
  checkConfidence(config.minConfidence)
  if (!Number.isFinite(room) || room < 0) throw new TypeError("cacheBytes must be nonnegative")
  const { withParts, peek, loadedSights, clear } = cache(files, room)
  async function lookup(load: Load, text: string, options: CandidateOptions) {
    const useWorld = !config.fallback || config.fallback === "world"
    // The world model predicts towns, so a country or region often resolves to
    // its capital. Prefer an exact administrative name in the bundled index.
    // Some country packs only contain the namesake town (e.g. Singapore).
    if ((!files.countries.length && useWorld) || (options.kinds?.length === 1 && options.kinds[0] === "country")) {
      const global = await globalSuggestions(text, { ...options, kinds: options.kinds ?? ["town", "area", "country"] },
        () => load("suggest") as Promise<SuggestIndex>)
      const hit = global?.hits[0]
      // Country records also have a unique alpha-2 alias, independent of ICU spelling.
      if (hit && (hit.kind === "area" || hit.kind === "country") &&
          (plain(hit.name) === plain(text) || (hit.kind === "country" && text === options.country && hit.country === text))) {
        const country = hit.kind === "country"
        return select(hit.name, [{
          ...hit, namedCountry: country, hasCountryMark: country, hasStateMark: !country,
          evidence: { exact: true, edits: 0 }, covered: 1, confidence: 1,
        }], options, config)
      }
    }
    const work = resolveSearch(text, options, useWorld)
    // A failed download or RPC disables only this lookup's optional world evidence.
    // Keep local inference outside the catch so model errors still surface.
    let unavailable = false
    async function world(request: WorldRequest) {
      const empty = request[0] === "inspect" ? null : []
      if (unavailable) return empty
      let model
      try {
        if (files.worldLookup) return await wait(files.worldLookup(request), options.signal)
        model = await wait(load("world"), options.signal) as WorldPackage
      } catch {
        options.signal?.throwIfAborted()
        unavailable = true
        return empty
      }
      return queryWorld(model, request)
    }
    let step = work.next()
    while (!step.done) {
      const name = step.value
      if (typeof name !== "string") {
        step = work.next(await world(name))
        continue
      }
      let part
      try {
        part = await wait(load(name), options.signal)
      } catch (error) {
        options.signal?.throwIfAborted()
        // A missing country still allows the world model to answer. Failed downloads never
        // enter the cache, so the next request retries the country.
        if (!/^[A-Z]{2}(-sights)?$/.test(name) || config.fallback === "none") throw error
        part = null
      }
      step = work.next(part)
    }
    const result = select(text, step.value, options, config)
    if (result.length || typeof config.fallback !== "function") return result
    const hit = await wait(config.fallback(text, options), options.signal)
    if (!hit || !matchesFilters(hit, options) || hit.confidence < threshold(options, config)) return []
    return [hit]
  }

  // connectReverse normally keeps its map forever. Share it via the same evictable cache as forward assets.
  function reverse(mode?: string) {
    const loaded = mode === "loaded" ? loadedSights() : undefined
    return connectReverse(() => withParts(async load => await load("reverse") as ReverseMap), {
      landmarks: (country, lat, lng, { radiusMeters, limit }) => withParts(async load => {
        let sights = loaded?.get(country)
        if (!loaded) {
          const pack = peek(country) as Country | null | undefined
          sights = pack?.sights ?? (await load(country + "-sights") as Sights | null) ?? undefined
          if (!sights && !pack) {
            sights = room <= 60e6 ? (await load(country + "-nearby") as Sights | null) ?? undefined :
              (await load(country) as Country | null)?.sights
          }
        }
        return sights?.nearby(lat, lng, { radiusMeters, limit }).map(({ name, lat, lng, kind, distanceKm }) => ({ name, lat, lng, kind, distanceKm }))
      }),
    })
  }

  // A unique major city with an explicit country or matching state needs no country decoder.
  // A supplied postcode must still be independently verified by the country pack.
  async function exactCity(load: Load, city: string, region: string, country: string | undefined, opts: CandidateOptions) {
    if ((!country && !region) || city.length < 3 || city.length > LONGEST) return
    if (opts.near || opts.bbox || opts.kinds || opts.limit) return
    const index = await wait(load("suggest").catch(() => null), opts.signal) as SuggestIndex | null
    if (!index) return
    let town
    for (const hit of exactEntries(index, city)) {
      if (hit.kind !== "town") continue
      if ((country && country !== hit.country) || (opts.countries && !opts.countries.includes(hit.country))) continue
      if (region && !sameRegion(hit.country, hit.region ?? "", region)) continue
      if (town) return
      town = hit
    }
    // Smaller namesakes may be absent from this index. Require a stronger population
    // signal without a region.
    if (!town || town.size < (region ? 4.5 : 5.5)) return
    const [place] = select(town.name, [{
      ...town, namedCountry: !!country, confidence: 0.99, covered: 1, evidence: { exact: true, edits: 0 },
    }], opts, config)
    if (place && region) place.matchCode.region = "exact"
    return place
  }

  async function structured(input: StructuredQuery, options: Options): Promise<Place | null> {
    const { street, region, country } = input
    let { city, postcode } = input
    if (country && options.countries && !options.countries.includes(country)) return null
    const opts = { ...options, country, countries: country ? [country] : options.countries }
    if (street && !city && !region && !postcode) return (await freeText(street, opts))[0] ?? null
    if (!city && !street && !postcode && !region) {
      if (!country || (options.kinds && !options.kinds.includes("country"))) return null
      const [place] = await withParts(load => lookup(load, country, { ...opts, kinds: ["country"] }), true)
      return place?.kind === "country" && place.country === country ? place : null
    }
    // Split only plausible postal suffixes. A number inside a locality name
    // isn't sufficient evidence, and the extracted code must pass validation.
    const embedded = city && !postcode && /^(.+?) (\d[\d -]{2,8}|[A-Z]{1,3}-?\d[\dA-Z -]{2,7})$/i.exec(city)
    if (embedded) [, city, postcode] = embedded
    const town = city
    const code = postcode && postalKey(postcode)
    return withParts(async load => {
      if (!town) {
        const text = code && !street ? code : [street, region, code].filter(Boolean).join(", ")
        const [place] = await lookup(load, text, opts)
        if (!place || (country && place.country !== country)) return null
        if (region) {
          if (!sameRegion(place.country, place.region ?? (place.kind === "area" ? place.name : ""), region)) return null
          place.matchCode.region = "exact"
        }
        return code ? await withPostcode(load, place, code, opts) : place
      }
      if (town.length > LONGEST) return null
      // Resolve the locality on its own. Joining a street, suite or department
      // to it lets the address ranker discard even an exact city match.
      async function resolveCity(name: string, state: string, land?: string): Promise<Place | null> {
        if (!land && state && ambiguousTowns.has(name.toLowerCase()) && /^[a-z]{2}$/i.test(state)) land = "US"
        if (!land && state) {
          const index = await wait(load("suggest").catch(() => null), opts.signal) as SuggestIndex | null
          const areas = index ? [...exactEntries(index, state)].filter(h => h.kind === "area") : []
          if (areas.length === 1) land = areas[0].country
        }
        if (land && opts.countries && !opts.countries.includes(land)) return null
        const scope = land ? { ...opts, country: land, countries: [land] } : opts
        const major = !input.locality && await exactCity(load, name, state, land, scope)
        if (major) {
          if (!country) major.matchCode.country = "inferred"
          if (!code) return major
          // Prefer the pack's own locality label when the postal record
          // confirms the supplied spelling of a global alias.
          return withPostcode(load, major, code, opts, name, !!embedded)
        }
        const text = [name, state].filter(Boolean).join(", ")
        const kinds = opts.kinds ?? ["town", "area"] as const
        if (!land || (!state && !code)) {
          const [place] = await lookup(load, text, { ...scope, kinds })
          land ??= place?.country
          if (!land) return null
          if (!state && !code && !input.locality && place && plain(place.name) === plain(name) &&
              place.matchCode.locality !== "not_applicable") return place
        }
        const pack = await wait(load(land), opts.signal) as Country | null
        if (!pack) return null
        const whole = (p: Found) => p.covered === 1 && (p.kind === "town" || (p.kind === "area" && p.region))
        const exact = pack.find(name, 20, true).filter(p => whole(p) && p.evidence?.exact)
        // A small namesake can rank far below the cutoff for the bare town.
        // Score it with its state, but still require the whole locality to match.
        if (state) {
          const qualified = pack.find(text, 5, true).find(p => whole(p) && p.evidence?.exact &&
            sameRegion(land, p.region ?? "", state) && (plain(p.name) === plain(name) ||
              exact.some(t => t.lat === p.lat && t.lng === p.lng && t.name === p.name)))
          if (qualified) exact.unshift(qualified)
        }
        // Never edit an exact city into a different city to satisfy the state.
        const candidates = exact.length || !state || name.length < 5 ? exact : pack.find(name, 10)
          .filter(p => whole(p) && p.evidence?.edits === 1 && isOneEdit(plain(name), plain(p.name)))
        // GeoNames sometimes includes the settlement type in the official
        // name. Expand only a complete label corroborated by another field.
        if ((state || code) && name.length >= 4 && !candidates.some(p => !state || sameRegion(land, p.region ?? "", state))) {
          for (const town of pack.suggest(name, 5, { kinds: ["town"] })) {
            if (/^(.+) (?:town|city|village)$/.exec(plain(town.name))?.[1] !== plain(name)) continue
            const full = pack.find(town.name, 5, true).find(p => p.kind === "town" && p.name === town.name &&
              p.region === town.region && p.evidence?.exact && p.covered === 1)
            if (full) candidates.push(full)
          }
        }
        let regionAlias: Found | undefined
        for (const hit of candidates) {
          if (!matchesFilters(hit, scope)) continue
          if (state && !sameRegion(land, hit.region ?? "", state)) {
            if (state.toUpperCase() === land) continue
            regionAlias ??= pack.find(state, 5, true).find(p =>
              p.kind === "area" && !p.region && p.evidence?.exact && p.covered === 1)
            if (hit.region !== regionAlias?.name && !seatOfRegion(pack, hit, name, state)) continue
          }
          if (input.locality && !pack.find(input.locality, 10, true).some(p =>
            p.evidence?.exact && p.covered === 1 && p.name === hit.name && p.region === hit.region)) continue
          const [local] = select(name, [{ ...hit, isGivenCountry: true, hasStateMark: !!state }], scope, config)
          if (!local) continue
          if (!country) local.matchCode.country = "inferred"
          if (state) local.matchCode.region = "exact"
          if (local.matchCode.locality === "not_applicable") local.matchCode.locality = "inferred"
          if (!code) return local
          const verified = await withPostcode(load, local, code, opts, name, !!embedded)
          if (verified) return verified
        }
        return null
      }
      const direct = await resolveCity(town, region ?? "", country)
      if (direct) {
        if (embedded || (region && sameRegion(direct.country, direct.region ?? "", town) && plain(town) !== plain(direct.name) &&
            plain(region) === plain(direct.name))) direct.matchCode.locality = "inferred"
        return direct
      }
      if (!region || ambiguousTowns.has(town.toLowerCase())) return null
      // A state abbreviation takes precedence over a country in the same
      // column. Only retry a reversal when both fields independently match.
      const misplaced = !country && countryCodes.get(region.toUpperCase())
      if (misplaced && region.length === 2) {
        const index = await wait(load("suggest").catch(() => null), opts.signal) as SuggestIndex | null
        const tried = new Set<string>()
        for (const home of index?.homes ?? []) {
          const land = home.slice(0, 2)
          if (tried.has(land) || !matchesRegion(land, home.slice(2), region)) continue
          tried.add(land)
          const local = await resolveCity(town, region, land)
          if (local) return local
        }
      }
      if (code || input.locality) return null
      const repaired = misplaced ? await resolveCity(town, "", misplaced) : await resolveCity(region, town, country)
      if (!repaired || repaired.matchCode.locality !== "exact") return null
      if (misplaced) repaired.matchCode.country = "exact"
      repaired.matchCode.locality = "inferred"
      return repaired
    }, true)
  }

  async function withPostcode(load: Load, place: Place, postcode: string, opts: Options, city?: string, embedded = false): Promise<Place | null> {
    const key = postalKey(postcode)
    if (place.postcode) return place.matchCode.postcode === "exact" && postalKey(place.postcode) === key ? place : null
    const pack = await wait(load(place.country), opts.signal) as Country | null
    if (!pack || !/^[A-Z0-9]{3,10}$/.test(key) || !/\d/.test(key)) return null
    const district = postalDistrict(place.country, key)
    // The text parser can split a country prefix into an unrelated area
    // (e.g. AD500). The sorted postal index keeps the original key.
    const postal = pack.suggest(district, 1, { kinds: ["postcode"] }).find(p => p.postcode === district)
      ?? pack.find(district, 5, true).find(p => p.evidence?.exact && p.evidence.postcode === district)
    let exact = !!postal && district === key
    if (postal) {
      const sameState = place.region && postal.region && sameRegion(place.country, place.region, postal.region)
      if (postal.region && place.region && !sameState && (place.country === "US" ||
          !sameRegion(place.country, pack.regionAt(place.lat, place.lng) ?? "", postal.region))) return null
      const distance = kilometres(place, postal)
      if (distance > (sameState && place.matchCode.region === "exact" ? 60 : 25)) return null
      if ((city || place.kind === "town") && !postalLocality(pack, place, postal, city || place.name, key)) {
        // A shared district can be labelled with the nearest village when the
        // directory has no matching town. It cannot establish an exact match.
        if (place.country === "US" || (district === key && (postal.size ?? 0) >= 4)) return null
        exact = false
      }
      if (city && plain(city) === plain(postal.name) && plain(city) !== plain(place.name)) {
        place = { ...place, ...describe({ ...place, name: postal.name }, opts) }
      }
    } else if (!validUnindexedCode(place.country, key)) {
      // Sparse directories sometimes store only a town's primary code. A
      // neighbouring code corroborates a district, never an exact delivery.
      if (place.matchCode.region !== "exact" || place.country === "US" || !/^\d{4,8}$/.test(key)) return null
      const [near] = pack.find(key)
      const stored = near?.evidence?.postcode
      if (!near?.evidence?.guessedCode || !stored || stored.length !== key.length || stored.slice(0, 2) !== key.slice(0, 2) ||
          !near.region || !sameRegion(place.country, place.region ?? "", near.region) || kilometres(place, near) > 40) return null
    } else if (place.matchCode.region !== "exact" && place.region) {
      // Where there is no directory, a well-formed suffix can accompany an
      // independently resolved city and country. A separate field still
      // requires region corroboration and a suffix never earns an exact code.
      if (!embedded || !opts.country || place.kind !== "town" || place.matchCode.locality !== "exact" ||
          place.confidence < UNSURE) return null
    }
    return { ...place, postcode: key, matchCode: { ...place.matchCode, postcode: exact ? "exact" : "inferred" } }
  }

  async function freeText(text: string, opts: CandidateOptions) {
    if (text.length > LONGEST || nonAddress(text)) return []
    const comma = text.indexOf(",")
    if (comma > 0 && business.test(text.slice(0, comma).replaceAll(".", "")) &&
        nonAddress(text.slice(0, comma))) text = text.slice(comma + 1).trim()
    const zip = (!opts.country || opts.country === "US") && zipPlus4.exec(text)
    if (zip) {
      text = text.replace(zipPlus4, "$1")
      opts = { ...opts, country: "US" }
    }
    const parts = text.split(",").map(s => s.trim())
    const [city, context = "", land] = parts
    if (isPlaceholder(city, !!(context || land))) return []
    // Two-letter suffixes such as CA, PA and IN can be states. Let the region corroborate them.
    const ambiguous = ambiguousTowns.has(city.toLowerCase())
    const suffix = land || (ambiguous || context.length > 2 || /^(?:uk|gb|us)$/i.test(context) ? context : "")
    const named = suffix && parts.length <= 3 ? structuredCountry(suffix) : undefined
    const country = opts.country ?? named
    const region = named && !land ? "" : context.replaceAll(".", "").replace(/\s+\d{5}$/, "")
    if ((ambiguous || (parts.length === 2 && geographicSuffix.test(text))) && !/\d/.test(text)) {
      if ((land && !named) || (named && named !== country)) return []
      const hit = await structured({ city, region, country }, opts)
      return hit ? [hit] : []
    }
    const alias = metro(city, region, country)
    return withParts(async load => {
      if (!opts.country && parts.length === 1 && text.length >= 4 && !/\d/.test(text)) {
        const code = structuredCountry(text)
        if (code && plain(displayName(code)) === plain(text)) {
          const capital = await exactCity(load, text, "", code, opts)
          if (capital && !capital.region) return [capital]
        }
      }
      if (!zip && parts.length <= 3 && (!land || named) && (!named || named === country) &&
          (context || alias) && !/\d/.test(text)) {
        const exact = await exactCity(load, alias?.city ?? city, region, alias?.country ?? country, opts)
        if (exact) return [exact]
      }
      if (alias) {
        text = alias.city + text.slice(city.length)
        opts = { ...opts, country: alias.country }
      }
      if (!opts.country && /\b[ABCEGHJ-NPRSTVXY]\d[A-Z] ?\d[A-Z]\d$/i.test(text)) opts = { ...opts, country: "CA" }
      const hits = await lookup(load, text, opts)
      const short = /[ ,](AB|SA|NV)$/i.exec(text)
      if (short && !/\d/.test(text)) return hits.filter(h => matchesRegion(h.country, h.region ?? "", short[1]) ||
        (plain(h.name) === plain(text) && (h.matchCode.locality === "exact" || h.matchCode.region === "exact")) ||
        (h.country === short[1].toUpperCase() && text.includes(",")))
      if (!zip) return hits
      const verified = []
      for (const hit of hits) {
        const place = await withPostcode(load, hit, zip[1], opts)
        if (place) verified.push(place)
      }
      return verified
    }, !opts.country)
  }

  async function forward(input: QueryInput, opts: Options) {
    if (typeof input !== "string") return structured(input, opts)
    return (await freeText(input, opts))[0] ?? null
  }

  const sdk: Geocoder = {
    async geocode(input, options = {}) {
      const opts = clean(options)
      const normalized = normalizeInput(input, opts)
      return normalized === null ? null : forward(normalized, opts)
    },
    async candidates(input, options = {}) {
      const opts = clean(options)
      const normalized = normalizeInput(input, opts)
      if (normalized === null) return []
      if (typeof normalized !== "string") {
        const { limit, ...filters } = opts
        const hit = await structured(normalized, filters)
        return hit ? [hit] : []
      }
      return freeText(normalized, { ...opts, limit: opts.limit ?? 5 })
    },
    async geocodeBatch(queries, options = {}) {
      const { concurrency = 8, ...defaults } = clean(options)
      if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw new TypeError("concurrency must be a positive integer")
      if (!Array.isArray(queries)) throw new TypeError("queries must be an array")
      const result: (Place | null)[] = new Array(queries.length)
      // Keep settled promises too. Different cancellation scopes must never share a lookup.
      const cache = new Map<string, Promise<Place | null>>()
      const signals = new Map<AbortSignal, number>()
      let next = 0
      async function run() {
        while (next < queries.length) {
          defaults.signal?.throwIfAborted()
          const i = next++, row = queries[i]
          let input: QueryInput, overrides: Options | undefined
          if (isBatchWrapper(row)) {
            input = "query" in row ? row.query : row.text
            if (input === undefined) throw new TypeError("Expected a batch query or text")
            overrides = row.options
          } else input = row
          const signal = overrides?.signal ?? defaults.signal
          const opts = overrides ? clean({ ...defaults, ...overrides, signal }) : defaults
          const normalized = normalizeInput(input, opts)
          if (normalized === null) {
            result[i] = null
            continue
          }
          if (signal && !signals.has(signal)) signals.set(signal, signals.size)
          const key = batchKey(normalized, opts, signal && signals.get(signal))
          let work = cache.get(key)
          if (!work) {
            if (defaults.signal && signal && signal !== defaults.signal) opts.signal = AbortSignal.any([defaults.signal, signal])
            work = forward(normalized, opts)
            cache.set(key, work)
          }
          const hit = await work
          result[i] = hit && { ...hit, matchCode: { ...hit.matchCode }, viewport: [...hit.viewport] }
        }
      }
      await Promise.all(Array.from({ length: Math.min(room <= 60e6 ? 1 : concurrency, queries.length) }, run))
      return result
    },
    suggest: (input, options = {}) => withParts(async load => {
      const result = await globalSuggestions(input, options, () => load("suggest") as Promise<SuggestIndex>)
      if (!result) return []
      const { hits, opts, prefix, parsed, pool } = result
      const { country, countries, signal, loadPacks, kinds, bbox } = opts
      let codes = country ? [country] : countries && countries.length <= 3 ? countries : undefined
      if (!codes && loadPacks) {
        const top = new Set(hits.map((h) => h.country))
        if (!top.size) {
          const { router } = await wait(load("router"), signal) as Routes
          for (const r of router.inspect(prefix, 252, opts).routes) {
            if (!countries || countries.includes(r.country)) top.add(r.country)
            if (top.size === 3) break
          }
        }
        codes = [...top].slice(0, 3)
      }
      const depth = Math.max(pool, bbox || (opts.near && opts.radiusKm) ? 128 : kinds?.includes("postcode") ? 20 : 10)
      let span: Span | null | undefined
      for (const code of codes ?? files.countries) {
        if (countries && !countries.includes(code)) continue
        const pack = (codes ? await wait(load(code), signal) : peek(code)) as Country | null | undefined
        if (!pack) continue
        const apart = code + "-sights"
        const sights = pack.sights ?? (codes ? await wait(load(apart), signal) : peek(apart)) as Sights | undefined
        if (span === undefined) {
          const words = (codes ? await wait(load("words"), signal) : peek("words")) as Reader | undefined
          // Multi-word misses build a fuzzy index, so only try them in requested packs.
          span = words?.spans(prefix).find((s) => s.covered === 1 && !s.short && !s.common && (codes || s.words === 1)) ?? null
        }
        suggestIn(prefix, opts, depth, pack, sights, span ?? undefined, hits)
      }
      const { hasTrailingSpace: boundary } = parsed
      const key = plain(prefix)
      if (boundary || key.length <= 4) for (const hit of hits) {
        if (hit.matchedBy === "global") continue
        const name = plain(hit.name)
        if (boundary && name.startsWith(key + " ")) hit.score += 2
        if (key.length <= 4 && !opts.near && hit.kind !== "postcode") {
          if (name === key || (hit.matchedBy === "sight" && !name.startsWith(key))) hit.score -= 2
          // Country packs give airports town weights even for small airfields.
          if (hit.matchedBy === "pack" && /\bairport\b/.test(name)) hit.score -= 3
        }
      }
      return finishSuggestions(result)
    }),
    reverseGeocode: (...args) => reverse(args[2]?.landmarks).reverseGeocode(...args),
    reverseGeocodeBatch: (...args) => reverse(args[1]?.landmarks).reverseGeocodeBatch(...args),
    async preload(options = {}) {
      const { country, countries, signal, router, suggest, reverse } = clean(options)
      const names = new Set([...(country ? [country] : []), ...(countries ?? [])])
      if (options.auto && !names.size) {
        const guessed = guessCountryFromEnvironment()
        if (guessed && files.countries.includes(guessed)) names.add(guessed)
      }
      for (const code of [...names]) names.add(code + "-sights")
      if (router || (!names.size && !suggest && !reverse)) {
        names.add("router")
        names.add("words")
      }
      if (suggest) names.add("suggest")
      if (reverse) names.add("reverse")
      for (const name of names) await withParts(load => wait(load(name), signal))
    },
    async clearCache() {
      clear()
      await files.clear?.()
    },
  }
  return { ...sdk, open: (countries: string[]) => scorer(files, countries, config) }
}
