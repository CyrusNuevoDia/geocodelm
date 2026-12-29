// The router, one pack a country with its sights and the package for the whole world, joined into geocode(). Files come from whoever calls connect().
import { openPack, type Found, type Pack } from "../engine/index.ts"
import { withRegions } from "../names/asia.ts"
import { openRouter, passesFromNothing, type Router, type Route } from "../router/src/index.ts"
import { calibrate, type GateAnswer, choose, countriesFor, kilometres, nearness, odds, type Asked, type World } from "./choose.ts"
import { MAGIC, parted } from "../sights/format.ts"
import { openIndex, openSights, openWords, type Index, type Reader, type Sights, type Span } from "../sights/index.ts"
import { observe, weigh, type Watch, type Seen } from "./sights.ts"
import { marked, openCities, plain, matchesFilters as matchesScope, suggestionScore } from "./marks.ts"
import {
  applyContextFilter, dedupeSuggestions, foldSuggest, guessCountryFromEnvironment, matchesRegion, openSuggestIndex, parseSuggestQuery,
  highlightMatch, querySuggestIndex, type SuggestCandidate, type SuggestIndex,
} from "./suggest-engine.ts"
import { ALONE, BOTH } from "./weights.ts"
import { connectReverse } from "./reverse.ts"
import { timezoneOf } from "./timezone.ts"
import type { BatchQuery, CandidateOptions, QueryInput, Geocoder, GeocoderConfig, MatchCode, Options, Place, StructuredQuery, Suggestion, SuggestOptions } from "./types.d.ts"
export type { Options, Place, MatchCode, MatchStatus, QueryInput, StructuredQuery } from "./types.d.ts"

type ReverseMap = Awaited<ReturnType<Parameters<typeof connectReverse>[0]>>
type WorldPackage = { forward(text: string): World }
type WorldLookup = (text: string) => Promise<World>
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
  watch?: Watch
  suggest: () => Promise<ArrayBuffer>
  reverse: () => Promise<ReverseMap>
  clear?: () => Promise<void>
  sizes?: Record<string, number>
  countries: string[]
}
type Answer = GateAnswer & { namedCountry?: boolean }
type Country = Pack & { sights?: Sights }
type Routes = { router: Router; cities: ReturnType<typeof openCities>; index: Index }
type Part = Country | WorldPackage | Routes | Reader | Index | Sights | ReverseMap | SuggestIndex
type Search<T> = Generator<string | { world: string }, T, Part | World>
/** Below this the packs aren't sure enough, and the world package is asked too. */
export const UNSURE = 0.9
/** An answer less likely than this is none. */
export const LEAST = 0.2
/** The same when the caller names the country. Some packs' confidences are too low, and a cut at 0.2 would cost 0.7 points of the towns. */
const LEAST_GIVEN = 0.05
/** Bytes held for each byte of a pack's file, measured by build/probe.sh. Chinese, Japanese and Korean packs start with "ASIA". */
const HELD = 6, HELD_ASIA = 16, HELD_WORLD = 30e6
const LONGEST = 300 // letters. Nobody writes an address longer than this, and the time grows with the length.
/** Searches in a country that are also asked of the packs GeoNames keeps apart from it, and how likely the place is there. */
const PARTS: Record<string, [string, number][]> = { US: [["PR", 0.01]] }

/** Below this a search is asked again without its first part, then without two, and so on, so that "Kamituga General Hospital, Kamituga" is still found. */
const DOUBTFUL = 0.7
/** A shorter search has to be this sure, and its confidence is worth this much of a whole one's. All three from cloud/try/parts.ts. */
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

// Yield at the point an asset is needed. Async callers resume after a download and synchronous
// scorers supply a resident part. Neither path reruns the router or consults unrelated warm packs.
function* search(text: string, options: CandidateOptions, world: boolean, watch?: Watch): Search<Answer[]> {
  if (!text.trim() || text.length > LONGEST) return []
  const whole = yield* searchWhole(text, options, world, watch)
  if (whole[0]?.confidence >= DOUBTFUL) return whole
  const parts = text.split(/[,;،、，；]/).filter((p) => p.trim())
  for (let cut = 1; cut < Math.min(parts.length, MOST_CUTS + 1); cut++) {
    const shorter = yield* searchWhole(parts.slice(cut).join(","), options, world)
    const first = shorter[0]
    if (first?.region && first.confidence >= LEAST_SHORTER && first.confidence * SHORTER > (whole[0]?.confidence ?? 0))
      return [...shorter.map((a) => ({ ...a, confidence: a.confidence * SHORTER })), ...whole]
  }
  return whole
}

function direct({ country, countries }: Options): Route[] | undefined {
  if (country) {
    const parts = [{ country, probability: 1 }, ...(PARTS[country] ?? []).map(([country, probability]) => ({ country, probability }))]
    return parts.filter((p) => !countries || countries.includes(p.country))
  }
  if (countries && countries.length <= 3) return countries.map((country) => ({ country, probability: 1 / countries.length }))
}

const noCities = new Map<string, string[]>()
function* searchWhole(input: string, options: CandidateOptions, useWorld: boolean, watch?: Watch): Search<Answer[]> {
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
  const spans = isCountry || state || (given && kinds && !kinds.includes("sight")) ? [] : ((yield "words") as Reader).spans(text)
  // A bare major city name already identifies its country. A namesake landmark abroad
  // shouldn't displace it or trigger two extra downloads. Keep alternatives on explicit requests.
  const city = hasCityMark && !near && !options.bbox && !kinds && named.length === 1 && allowed(named[0]) ? named[0].country : undefined
  const homesIn = (index: Index) => index.countries(spans)
    .filter((c) => c.covered >= LEAST_COVERED && (!city || c.country === city) && (!countries || countries.includes(c.country)))
    .map(({ country }) => ({ country, probability: routes.find((r) => r.country === country)?.probability ?? 0.001 }))
  const homes = router && spans.length ? homesIn(router.index) : []
  const plan = (hit: World) => {
    const open = countriesFor(routes, hit, undefined, undefined, named.filter(allowed))
    return [...open, ...homes.filter((h) => !open.some((o) => o.country === h.country)).slice(0, MOST_SIGHTED)]
  }
  const found = new Map<string, Found[] | null>()
  const observations = new Map<string, ReturnType<typeof observe>>()
  const requested = given ? text : said
  const key = plain(requested)
  const depth = options.bbox || kinds ? 40 : Math.max(5, limit * 2)
  let world: World = null
  function* answer(open: Route[], second: string[], combined = false): Search<Answer[]> {
    const asked: Asked[] = []
    for (const route of open) {
      const code = route.country
      if (!found.has(code)) {
        const pack = (yield code) as Country | null
        const matches = pack && regionFirst(key, pack.find(requested, depth))
        found.set(code, matches)
        if (spans.length && pack?.sights) observations.set(code, observe(pack, pack.sights.find(spans), limit))
      }
      asked.push({ ...route, found: found.get(code) ?? [] })
    }
    const towns: Answer[] = given ? inCountry(asked, near) :
      choose(asked, world, { passes, text, silent: combined && !world }, combined ? BOTH : ALONE, near)
        .map(({ place, confidence }) => ({ ...place, confidence }))
    if (isCountry || !spans.length) return towns
    const first = towns[0]
    const complete = first?.confidence >= UNSURE && first.covered === 1 &&
      (first.kind !== "area" || plain(first.name) === plain(text))
    // Ask for separate sights according to this query alone. Never inspect which other packs are warm.
    const sources = []
    for (const { country, probability } of open) {
      if (!found.get(country)) continue
      const want = given ? !complete || kinds?.includes("sight") : second.includes(country)
      if (want && !observations.has(country)) {
        const apart = (yield country + "-sights") as Sights | null
        const hits = apart?.find(spans)
        observations.set(country, hits?.length ? observe((yield country) as Country, hits, limit) : [])
      }
      const matches = observations.get(country)
      if (matches?.length) sources.push({ probability, matches })
    }
    const seen = weigh(text, sources, first, passes, near, limit)
    watch?.(text, seen, towns[0])
    return sighted(text, towns, seen)
  }
  let open = given ?? (state ? [{ country: state, probability: 1 }] : plan(null))
  let best = yield* answer(open, homes.slice(0, MOST_SIGHTED).map((h) => h.country))
  function finish() {
    return best.map((a) => ({
      ...a, kind: isCountry && named[0]?.country === a.country && a.kind === "area" && !a.region ? "country" as const : a.kind ?? "town" as const,
      nothing, passes, hasCountryMark, hasCityMark, hasStateMark, isGivenCountry: !!given,
      namedCountry: hasCountryMark && named.some(r => r.country === a.country),
      worldAgrees: !!world && world.country === a.country && kilometres(world, a) < 25,
    }))
  }
  if (given) {
    // A supplementary territory can answer even when the requested pack failed.
    // An empty array means the pack loaded and found nothing, null means it failed.
    const primary = options.country
    const missing = primary && found.has(primary) ? found.get(primary) === null : given.every(r => found.get(r.country) === null)
    if (useWorld && missing) {
      const hit = (yield { world: `${text}, ${displayName(given[0].country)}` }) as World
      best = hit && given.some(r => r.country === hit.country) ? [hit] : []
    }
    return finish()
  }
  const sure = () => open.every((r) => found.get(r.country)) && (best[0]?.confidence >= UNSURE ||
    (best[0]?.kind === "area" && !best[0].region && plain(best[0].name) === plain(said)))
  if (sure() && (best[0].kind !== "sight" || homes.length) && (!kinds?.includes("sight") || best[0].kind === "sight")) return finish()
  if (spans.length) {
    homes.push(...homesIn((yield "rare") as Index))
    open = plan(null)
    best = yield* answer(open, open.map((r) => r.country))
    if (sure()) return finish()
  }
  if (useWorld) {
    const hit = (yield { world: text }) as World
    if (hit && (!countries || countries.includes(hit.country))) world = hit
    open = plan(world)
    best = yield* answer(open, open.map((r) => r.country), true)
  }
  return finish()
}

function sighted(text: string, towns: Answer[], seen: Seen[]): Answer[] {
  if (!seen.length) return towns
  const sights = seen.map(({ sight, country, confidence, region }): Answer => ({
    name: sight.name, region, country, lat: sight.lat, lng: sight.lng, kind: sightKind(sight.kind), confidence,
    covered: sight.covered, size: sight.views * Math.log10(2), evidence: { exact: sight.alike === 1, edits: 0 },
  }))
  const [first] = seen, [town] = towns
  if (first.wins && town) {
    if (duplicate(town, sights[0])) return [{ ...town, confidence: Math.max(town.confidence, first.confidence) }, ...towns.slice(1), ...sights.slice(1)]
    const namesake = town.kind === "town" && plain(town.name) === plain(text) && plain(first.sight.name) === plain(town.name)
    if (namesake && (first.sight.kind === "town" || (first.sight.kind === "area" && first.country === town.country))) return [...towns, ...sights]
    if (first.confidence < LEAST && town.confidence >= LEAST) return [...towns, ...sights]
  }
  if (first.wins) return [...sights, ...towns.map((t) => ({ ...t, confidence: Math.min(t.confidence, sights[0].confidence) }))]
  return [...towns, ...sights.map((s) => ({ ...s, confidence: Math.min(s.confidence, towns[0]?.confidence ?? 1) }))]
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
    if (!a.size && ambiguousTowns.has(text.toLowerCase())) continue
    const confidence = confidenceFor(text, a)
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
  "tbd", "tba", "virtual", "online", "distributed", "-", "--", "?",
])
function isPlaceholder(value: string, corroborated = false) {
  const key = value.toLowerCase()
  return placeholders.has(key) || (!corroborated && ambiguousTowns.has(key))
}
const compact = (text: string) => query(text).trim().replace(/\s+/g, " ")
const zipPlus4 = /(?<![^\s,])(\d{5})-\d{4}(?=\s*(?:$|,?\s*(?:U\.?S\.?(?:A\.?)?|United States(?: of America)?)$))/i

// GeoNames uses English region labels in the global index and local ones in some packs.
const regionNames = new Map([
  ["NL:noord holland", "North Holland"], ["NL:zuid holland", "South Holland"],
  ["IT:lombardia", "Lombardy"], ["ES:catalunya", "Catalonia"],
])
function regionKey(country: string, name: string) {
  const key = plain(name).replace(/^(?:state of |provincie |comunidad de )/, "")
  return regionNames.get(country + ":" + key) ?? key
}
function sameRegion(country: string, name: string, region: string) {
  return matchesRegion(country, name, region) || matchesRegion(country, regionKey(country, name), regionKey(country, region))
}

// Both the canonical and alias lists are sorted. Require a complete key, never a prefix or edit.
function* exactTowns(index: SuggestIndex, city: string) {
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
      if (rank >>> 6 !== 0) continue
      const home = index.homes[index.home[id]]
      yield { name: index.name(id), country: home.slice(0, 2), region: home.slice(2) || null,
        lat: index.lat[id], lng: index.lng[id], kind: "town" as const, size: rank / 4 }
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
  if (cities.some(city => isPlaceholder(city, !!(region || postcode || country)))) return null
  if (!cities.length && !postcode && !region) {
    if ((!street && !land) || isPlaceholder(street)) return null
  }
  const [city, locality] = cities.map(name => metro(name, region, country)?.city ?? name)
  return { street, city, locality, region, postcode, country }
}

function batchKey(input: QueryInput, opts: Options, caseSensitive: boolean, signalId?: number) {
  const { country, countries, kinds, bbox, near, radiusKm, language, minConfidence } = opts
  // Keep ZIP+4 distinct from an unscoped five-digit number while ignoring delivery routes.
  const zip = typeof input === "string" && (!country || country === "US") && zipPlus4.test(input)
  const fields = typeof input === "string"
    ? [zip ? input.replace(zipPlus4, "$1") : input]
    : [input.street, input.city, input.locality, input.region, input.postcode, input.country]
  const key = caseSensitive ? fields : fields.map(s => s?.toLowerCase())
  return JSON.stringify([key, zip, country, countries, kinds, bbox, near?.lat, near?.lng, radiusKm, language, minConfidence, signalId])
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
  function inspect(text: string, options: CandidateOptions = {}) {
    const work = search(query(text), clean(options), true, files.watch)
    let step = work.next()
    while (!step.done) {
      const request = step.value
      step = work.next(typeof request === "string" ? parts.get(request) ?? null : (parts.get("world") as WorldPackage).forward(request.world))
    }
    return step.value
  }
  return {
    inspect,
    forward: (text: string, options: Options = {}) => select(text, inspect(text, options), clean(options), config)[0] ?? null,
    candidates: (text: string, options: CandidateOptions = {}) => {
      const opts = clean({ limit: 5, ...options })
      return select(text, inspect(text, opts), opts, config)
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
  async function withParts<T>(use: (load: Load) => Promise<T>): Promise<T> {
    const mine = new Map<string, Loan>()
    function load(name: string): Promise<Part | null> {
      const known = mine.get(name)
      if (known) return known.work
      const loan = shared(name, load)
      // The generator extracts the rare countries immediately. Don't keep the
      // full index alongside subsequent country decodes in a zero-budget worker.
      if (!room && name === "rare") return loan.work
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
  const hits: Ranked[] = querySuggestIndex(global, parsed, filters).map(hit => ({ ...hit, matchedBy: "global" }))
  // A soft C written as S can coincide with a dropped letter. Retry only on
  // long misses so short prefixes never gain a second edit.
  if (!hits.length && parsed.placePrefix.length >= 8 && softC.test(parsed.placePrefix)) {
    const placePrefix = parsed.placePrefix.replace(softC, "c")
    for (const hit of querySuggestIndex(global, { ...parsed, placePrefix }, filters)) {
      if (hit.kind !== "town" || hit.spelling === "alias" || foldSuggest(hit.name).length !== placePrefix.length + 1) continue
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
    const work = search(text, options, useWorld, files.watch)
    let step = work.next()
    while (!step.done) {
      const name = step.value
      if (typeof name !== "string") {
        const hit = files.worldLookup
          ? await wait(files.worldLookup(name.world), options.signal)
          : (await wait(load("world"), options.signal) as WorldPackage).forward(name.world)
        step = work.next(hit)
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
    for (const hit of exactTowns(index, city)) {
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
    const { street, city, region, postcode, country } = input
    const localities = [city, input.locality].filter((value): value is string => !!value)
    const address = [street, city, region, postcode].filter(Boolean).join(", ")
    if (!address) {
      if (!country || (options.kinds && !options.kinds.includes("country"))) return null
      const [place] = await withParts(load => lookup(load, country, { ...options, country, kinds: ["country"] }))
      return place?.kind === "country" && place.country === country ? place : null
    }
    // Structured country is strict. Avoid looking for US addresses in Puerto Rico
    // and for cities among landmarks, both of which would fail validation below.
    if (country && options.countries && !options.countries.includes(country)) return null
    // The router ignores two-letter US states without a ZIP. For an ambiguous town
    // with an explicit region, let the pack check the name and state together.
    const state = city && ambiguousTowns.has(city.toLowerCase()) && region && /^[a-z]{2}$/i.test(region)
    const opts = { ...options, country, countries: country ? [country] : options.countries ?? (state ? ["US"] : undefined) }
    return withParts(async load => {
      if (city && country && !street && !input.locality) {
        const exact = await exactCity(load, city, region ?? "", country, opts)
        if (exact) {
          if (!postcode) return exact
          const verified = await withPostcode(load, exact, postcode, opts.signal)
          if (verified !== undefined) return verified
        }
      }
      // For a postal lookup, validate the region separately so it cannot displace the code.
      const text = postcode && !street && !city ? postcode : address
      const [place] = await lookup(load, text, city && !opts.kinds ? { ...opts, kinds: ["town", "area", "postcode"] } : opts)
      if (!place || (country && place.country !== country)) return null
      const code = { ...place.matchCode }
      if (region) {
        const name = place.region ?? (place.kind === "area" ? place.name : "")
        if (!sameRegion(place.country, name, region)) return null
        code.region = "exact"
      }
      for (const locality of localities) {
        if (code.locality === "not_applicable" || place.kind === "sight") return null
        // A region or postcode can match exactly even when the query discarded the city.
        // Accept a different spelling only when the pack recognizes the entire alias.
        if (plain(locality) !== plain(place.name)) {
          const pack = await wait(load(place.country), opts.signal) as Country | null
          if (!pack?.find(locality).some(p => p.kind === "town" && p.evidence?.exact && p.covered === 1 &&
            p.region === place.region && plain(p.name) === plain(place.name))) return null
        }
        if (!code.edits) code.locality = "exact"
      }
      if (!postcode) return { ...place, matchCode: code }
      return await withPostcode(load, { ...place, matchCode: code }, postcode, opts.signal) ?? null
    })
  }

  // A town can displace its postal result. Restore the ZIP only with independent evidence.
  async function withPostcode(load: Load, place: Place, postcode: string, signal?: AbortSignal) {
    if (place.postcode) return place.matchCode.postcode === "exact" && postalKey(place.postcode) === postalKey(postcode) ? place : null
    const pack = await wait(load(place.country), signal) as Country | null
    const records = pack?.find(postcode).filter(p => p.evidence?.exact && p.evidence.postcode &&
      postalKey(p.evidence.postcode) === postalKey(postcode))
    if (!records?.length) return
    // A conflicting state rules out this address. A different locality label may
    // still be an alias, so let the full pack search decide that case.
    if (place.matchCode.region === "exact" && records.every(p => p.region && !sameRegion(place.country, p.region, place.region ?? ""))) return null
    const postal = records.find(p => plain(p.name) === plain(place.name) && p.region === place.region)
    if (!postal?.evidence?.postcode) return
    return { ...place, postcode: postal.evidence.postcode, matchCode: { ...place.matchCode, postcode: "exact" as const } }
  }

  async function freeText(text: string, opts: CandidateOptions) {
    if (text.length > LONGEST) return []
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
    if (ambiguous && !/\d/.test(text)) {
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
      if (!zip) return hits
      const verified = []
      for (const hit of hits) {
        const place = await withPostcode(load, hit, zip[1], opts.signal)
        if (place) verified.push(place)
      }
      return verified
    })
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
          const key = batchKey(normalized, opts, typeof config.fallback === "function", signal && signals.get(signal))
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
