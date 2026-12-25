// The router, one pack a country with its sights and the package for the whole world, joined into geocode(). Files come from whoever calls connect().
import { openPack, type Found, type Pack } from "../engine/index.ts"
import { withRegions } from "../names/asia.ts"
import { openRouter, type Route } from "../router/src/index.ts"
import { choose, countriesFor, kilometres, nearness, odds, type Asked, type World } from "./choose.ts"
import { parted } from "../sights/format.ts"
import { openIndex, openSights, openWords, type Index, type Reader, type Sights, type Span } from "../sights/index.ts"
import { weigh, type Watch } from "./sights.ts"
import { marked, openCities, plain } from "./marks.ts"
import { ALONE, BOTH } from "./weights.ts"

export type Place = { name: string; region: string | null; country: string; lat: number; lng: number; confidence: number }
export type Options = {
  /** The country the place is in, as an ISO code. The router isn't loaded then. */
  country?: string
  /** A point the caller expects the place to be near. */
  near?: { lat: number; lng: number }
}
type WorldPackage = { forward(text: string): World }
export type Files = {
  router: () => Promise<ArrayBuffer>
  /** undefined for a country that has no pack. */
  pack: (country: string) => Promise<ArrayBuffer> | undefined
  world: () => Promise<WorldPackage>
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
}
type Answer = Omit<Place, "region"> & { region?: string | null; kind?: Found["kind"] | "sight"; covered?: number; size?: number }

/** The router's bars for "no place". How many of them a text passes says how likely it names one. */
const BARS = [1, 0.02, 0.1, 0.2, 0.5, 0.8]
/** Below this the packs aren't sure enough, and the world package is asked too. */
export const UNSURE = 0.9
/** An answer less likely than this is none. */
export const LEAST = 0.2
/** The same when the caller names the country. Some packs' confidences are too low, and a cut at 0.2 would cost 0.7 points of the towns. */
const LEAST_GIVEN = 0.05
/** Bytes held for each byte of a pack's file, measured by build/probe.sh. Chinese, Japanese and Korean packs start with "ASIA". */
const HELD = 5, HELD_ASIA = 12, HELD_WORLD = 30e6
const LONGEST = 300 // letters. Nobody writes an address longer than this, and the time grows with the length.
/** Searches in a country that are also asked of the packs GeoNames keeps apart from it, and how likely the place is there. */
const PARTS: Record<string, [string, number][]> = { US: [["PR", 0.01]] }
const SAME = 25 // km
/** Below this a search is asked again without its first part, then without two, and so on, so that "Kamituga General Hospital, Kamituga" is still found. */
const DOUBTFUL = 0.7
/** A shorter search has to be this sure, and its confidence is worth this much of a whole one's. All three from cloud/try/parts.ts. */
const LEAST_SHORTER = 0.3, SHORTER = 0.8, MOST_CUTS = 6

type Opened = { cities: Map<string, string[]>; index: Index; route: (text: string, near?: Options["near"]) => { routes: Route[]; passes: number } }
type Country = Pack & { sights?: Sights }
type Part = Country | WorldPackage | Opened | Reader | Index | Sights
/** A country whose sights fit the search has to explain this much of it to be opened, and this many of them are. */
const LEAST_COVERED = 0.45, MOST_SIGHTED = 2
/** The part "US+" is the sights of the USA, if they have a file of their own. */
const APART = "+"
/** Gives an opened part, null for one that can't be had, and undefined for one that isn't loaded yet. */
type Get = (name: string) => Part | null | undefined

function openRoutes(bytes: ArrayBuffer, cities: ArrayBuffer, index: ArrayBuffer): Opened {
  // The bar is read when the router opens, so each opening of the same bytes keeps its own.
  const [all, ...barred] = BARS.map((bar) => {
    new Float32Array(bytes, 48, 1)[0] = bar
    return openRouter(bytes)
  })
  return { cities: openCities(cities), index: openIndex(index), route: (text, near) => ({ routes: all.route(text, 6, { near }), passes: barred.filter((r) => r.route(text, 1, { near }).length).length / barred.length }) }
}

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

/** Everything found, best first, or the names of the parts that have to be loaded first. Runs again with them. */
function search(text: string, options: Options, get: Get, watch?: Watch): Answer[] | string[] {
  const whole = searchWhole(text, options, get, watch)
  if (typeof whole[0] === "string" || (whole as Answer[])[0]?.confidence >= DOUBTFUL || text.length > LONGEST) return whole
  const parts = text.split(/[,;،、，；]/).filter((p) => p.trim())
  for (let cut = 1; cut < Math.min(parts.length, MOST_CUTS + 1); cut++) {
    const shorter = searchWhole(parts.slice(cut).join(","), options, get)
    if (typeof shorter[0] === "string") return shorter
    const found = (shorter as Answer[]).map((a) => ({ ...a, confidence: a.confidence * SHORTER })), [first] = found
    // A state or country alone says less than whatever the whole text found.
    if (first?.region && first.confidence >= LEAST_SHORTER * SHORTER && first.confidence > ((whole as Answer[])[0]?.confidence ?? 0)) return [...found, ...(whole as Answer[])]
  }
  return whole
}

function searchWhole(text: string, { country, near }: Options, get: Get, watch?: Watch): Answer[] | string[] {
  if (!text.trim() || text.length > LONGEST) return []
  const wants = (names: string[]) => names.filter((name) => get(name) === undefined)
  if (country) {
    const parts: Route[] = [[country, 1] as const, ...(PARTS[country] ?? [])].map(([country, probability]) => ({ country, probability }))
    const missing = wants([...parts.map((p) => p.country), "words"])
    if (missing.length) return missing
    if (get(country)) {
      const towns = inCountry(ask(text, parts, get), near), second = towns[0]?.confidence >= UNSURE ? [] : [country]
      const missing = wants(second.map((c) => c + APART))
      return missing.length ? missing : sighted(text, towns, parts, second, get, 1, near, watch)
    }
    const lost = wants(["world"])
    if (lost.length) return lost
    const hit = (get("world") as WorldPackage | null)?.forward(`${text}, ${new Intl.DisplayNames("en", { type: "region" }).of(country)}`)
    return hit?.country === country ? [hit] : []
  }
  if (isOnlyNumber(text)) return []

  if (wants(["router", "words"]).length) return wants(["router", "words"])
  const router = get("router") as Opened | null
  const { named, text: said, stateOf, isCountry } = marked(text, router?.cities ?? new Map())
  // The router reads few of the languages that country names are known in, and would call "Njemačka" no place.
  if (isCountry) text = said
  const { routes, passes } = router?.route(text, near) ?? { routes: [], passes: 0 }
  // The world package knows towns best, and would vote for the town again.
  const stateIn = (alone: Answer[]) => alone[0]?.kind === "area" && !alone[0].region && plain(alone[0].name) === plain(said)
  const answer = (open: Route[], second: string[]) => {
    const alone = choose(ask(said, open, get), null, { passes, text, silent: false }, ALONE, near).map(flat)
    return isCountry ? alone : sighted(text, alone, open, second, get, passes, near, watch)
  }
  const spans = isCountry || stateOf ? [] : ((get("words") as Reader | null)?.spans(text) ?? [])
  /** Countries that have a sight of this name, which the router may not have thought of. */
  const homesIn = (index: Index | undefined | null): Route[] => (index?.countries(spans) ?? []).filter((c) => c.covered >= LEAST_COVERED).map(({ country }) => ({ country, probability: routes.find((r) => r.country === country)?.probability ?? 0.001 }))
  let homes = homesIn(router?.index)
  const withHomes = (open: Route[]) => [...open, ...homes.filter((h) => !open.some((o) => o.country === h.country)).slice(0, MOST_SIGHTED)]
  let open = stateOf ? [{ country: stateOf, probability: 1 }] : withHomes(countriesFor(routes, null, undefined, undefined, named))
  const second = homes.slice(0, MOST_SIGHTED).map((h) => h.country)
  const missing = wants([...open.map((r) => r.country), ...second.map((c) => c + APART)])
  if (missing.length) return missing
  let best = answer(open, second)
  const isSure = () => !!router && !open.some((r) => get(r.country) === null) && (best[0]?.confidence >= UNSURE || stateIn(best))
  if (isSure() && (best[0].kind !== "sight" || homes.length)) return best

  if (spans.length && router) {
    if (wants(["rare"]).length) return ["rare"]
    homes = [...homes, ...homesIn(get("rare") as Index | null)]
    open = withHomes(open)
    const missing = wants(open.flatMap((r) => [r.country, r.country + APART]))
    if (missing.length) return missing
    best = answer(open, open.map((r) => r.country))
    if (isSure()) return best
  } else if (isSure()) return best

  if (wants(["world"]).length) return ["world"]
  const world = get("world") as WorldPackage | null
  if (!world) return best
  const hit = world.forward(text)
  const more = withHomes(countriesFor(routes, hit, undefined, undefined, named))
  const extra = wants(more.flatMap((r) => (spans.length ? [r.country, r.country + APART] : [r.country])))
  if (extra.length) return extra
  const both = choose(ask(said, more, get), hit, { passes, text, silent: !hit }, BOTH, near).map(flat)
  return isCountry ? both : sighted(text, both, more, more.map((r) => r.country), get, passes, near, watch)
}

/**
 * Puts the sights that a search means before the towns, or behind them when it rather means a town. `second` are the countries whose second file this search
 * has asked for. One that another search left in memory isn't used, or an answer would depend on what was asked before.
 */
function sighted(text: string, towns: Answer[], open: Route[], second: string[], get: Get, passes: number, near: Options["near"], watch?: Watch): Answer[] {
  const spans = (get("words") as Reader | null)?.spans(text) ?? []
  const asked = open.map((o) => {
    const pack = get(o.country) as Country | null, apart = second.includes(o.country) ? (get(o.country + APART) as Sights | null | undefined) : null
    return { ...o, pack: pack && apart ? { ...pack, sights: apart } : pack }
  })
  const seen = weigh(text, spans, asked, towns[0], passes, near)
  watch?.(text, seen, towns[0])
  if (!seen.length) return towns
  const sights = seen.map(({ sight, country, confidence }): Answer => ({ name: sight.name, region: (get(country) as Country).regionAt(sight.lat, sight.lng), country, lat: sight.lat, lng: sight.lng, kind: sight.kind === "town" || sight.kind === "area" ? sight.kind : "sight", confidence }))
  const [first] = seen, [town] = towns
  if (first.wins && town) {
    // The same place twice: a famous town is in both files, and the pack knows it better.
    const isSame = (first.sight.kind === "town" || first.sight.kind === "area") && plain(first.sight.name) === plain(town.name) && kilometres(first.sight, town) < SAME
    if (isSame) return [{ ...town, confidence: Math.max(town.confidence, first.confidence) }, ...towns.slice(1)]
    // Among towns of one name the packs choose by how many people live there, and a town goes before the state it shares its name with: "Tripoli", "Washington".
    const isNamesake = town.kind === "town" && plain(town.name) === plain(text) && plain(first.sight.name) === plain(town.name)
    if (isNamesake && (first.sight.kind === "town" || (first.sight.kind === "area" && first.country === town.country))) return towns
    // A sight too doubtful to give must not hide a town that isn't.
    if (first.confidence < LEAST && town.confidence >= LEAST) return towns
  }
  if (first.wins) return [...sights, ...towns.map((t) => ({ ...t, confidence: Math.min(t.confidence, sights[0].confidence) }))]
  return [...towns, ...sights.map((s) => ({ ...s, confidence: Math.min(s.confidence, towns[0]?.confidence ?? 1) }))]
}

const flat = ({ place, confidence }: { place: Omit<Answer, "confidence">; confidence: number }): Answer => ({ ...place, confidence })
const ask = (text: string, countries: Route[], get: Get): Asked[] =>
  countries.map((c) => ({ ...c, found: regionFirst(plain(text), (get(c.country) as Country | null)?.find(text, 5) ?? []) }))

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

const round = (x: number, digits: number) => Math.round(x * 10 ** digits) / 10 ** digits
export const toPlace = ({ name, region, country, lat, lng, confidence }: Answer): Place => ({ name, region: region || null, country, lat: round(lat, 4), lng: round(lng, 4), confidence: round(confidence, 2) })
function best(list: Answer[], limit: number, { country }: Options): Place[] {
  if (!(list[0]?.confidence >= (country ? LEAST_GIVEN : LEAST))) return []
  const kept: Answer[] = []
  for (const a of list) if (kept.length < limit && !kept.some((k) => kilometres(k, a) < SAME)) kept.push(a)
  return kept.map(toPlace)
}

/** `room` is how many bytes may stay in memory between searches. What one search needs is on top of that. */
export function connect(files: Files, room = 250e6) {
  /** The least used first. */
  const held = new Map<string, { part: Promise<Part | null>; opened?: Part | null; bytes: number }>()
  function open(name: string): Promise<{ part: Part | null; bytes: number }> {
    if (name === "world") return files.world().then((part) => ({ part, bytes: HELD_WORLD }))
    if (name === "router") return Promise.all([files.router(), files.cities(), files.index()]).then(([bytes, cities, index]) => ({ part: openRoutes(bytes, cities, index), bytes: 2 * bytes.byteLength }))
    if (name === "rare") return files.rare().then((bytes) => ({ part: openIndex(bytes), bytes: 12 * bytes.byteLength }))
    if (name === "words") return files.words().then((bytes) => ({ part: openWords(bytes), bytes: 0 }))
    if (name.endsWith(APART)) {
      const file = files.apart(name.slice(0, 2))
      return file ? Promise.all([file, load("words")]).then(([bytes, words]) => ({ part: openSights(new Uint8Array(bytes), (words as Reader).keyOf), bytes: 3 * bytes.byteLength })) : Promise.resolve({ part: null, bytes: 0 })
    }
    const file = files.pack(name)
    if (!file) return Promise.resolve({ part: null, bytes: 0 })
    return Promise.all([file, load("words").catch(() => null)]).then(([bytes, words]) => {
      const { pack, sights } = parted(bytes)
      const part: Country = withRegions(pack, openPack(pack))
      return { part: words && sights ? { ...part, sights: openSights(sights, (words as Reader).keyOf) } : part, bytes: pack.byteLength * (new DataView(pack).getUint32(0) === 0x41534941 ? HELD_ASIA : HELD) + 3 * (sights?.length ?? 0) }
    })
  }
  /** Loads a part once, however many calls want it at the same time. One that failed is loaded again by the next call that needs it. */
  function load(name: string) {
    const known = held.get(name)
    if (known) return known.part
    const entry = { bytes: 0 } as { part: Promise<Part | null>; opened?: Part | null; bytes: number }
    entry.part = open(name).then(({ part, bytes }) => {
      entry.opened = part
      entry.bytes = bytes
      let total = 0
      for (const e of held.values()) total += e.bytes
      for (const [old, e] of held) {
        if (total <= room) break
        if (old === name || old === "router" || old === "words" || e.opened === undefined) continue
        held.delete(old)
        total -= e.bytes
      }
      return part
    }, (error) => {
      if (held.get(name) === entry) held.delete(name)
      throw error
    })
    held.set(name, entry)
    return entry.part
  }

  async function find(text: string, options: Options): Promise<Answer[]> {
    // What this search loaded stays with it, even if others push it out meanwhile. A part that failed counts as absent for this search only.
    const mine = new Map<string, Part | null>()
    let failure: unknown
    const get: Get = (name) => {
      if (mine.has(name)) return mine.get(name)
      const entry = held.get(name)
      if (entry?.opened === undefined) return undefined
      held.delete(name)
      held.set(name, entry)
      mine.set(name, entry.opened)
      return entry.opened
    }
    for (;;) {
      const answer = search(text, options, get, files.watch)
      if (typeof answer[0] !== "string") {
        // Nothing could be asked at all, so this isn't "no such place".
        if (failure && ![...mine].some(([name, part]) => part && name !== "router" && name !== "words")) throw failure
        return answer as Answer[]
      }
      await Promise.all((answer as string[]).map((name) => load(name).then((part) => mine.set(name, part), (error) => (mine.set(name, null), (failure = error)))))
    }
  }

  return {
    /** The place a text names, or null. */
    async geocode(text: string, options: Options = {}): Promise<Place | null> {
      return best(await find(...clean(text, options)), 1, options)[0] ?? null
    },
    /** The places a text may mean, best first. The first is what geocode gives. */
    async candidates(text: string, { limit = 5, ...options }: Options & { limit?: number } = {}): Promise<Place[]> {
      return best(await find(...clean(text, options)), limit, options)
    },
    /** For the scorers in bench/, which call forward() without waiting: opens every file and keeps it. */
    async open(countries: string[]) {
      const parts = new Map<string, Part | null>()
      for (const name of ["words", "router", "rare", "world", ...countries, ...countries.map((c) => c + APART)]) parts.set(name, (await open(name)).part)
      const ask = (text: string, options: Options = {}, limit = 1) => best(search(...clean(text, options), (name) => parts.get(name) ?? null) as Answer[], limit, options)
      return { forward: (text: string, options?: Options) => ask(text, options)[0] ?? null, candidates: (text: string, options?: Options) => ask(text, options, 5) }
    },
  }
}

/** Callers without types get told what's wrong. */
function clean(text: unknown, options: unknown): [string, Options] {
  if (typeof text !== "string") throw new TypeError(`text must be a string, got ${text === null ? "null" : typeof text}`)
  if (typeof options !== "object" || !options) throw new TypeError(`options must be an object such as { country: "FR" }, got ${JSON.stringify(options)}`)
  const { country, near } = options as Options
  if (country != null && !(typeof country === "string" && /^[a-z]{2}$/i.test(country))) throw new TypeError(`country must be a two-letter code such as "FR", got ${JSON.stringify(country)}`)
  if (near != null && !(Math.abs(near.lat) <= 90 && Math.abs(near.lng) <= 180)) throw new TypeError(`near must be { lat, lng } in degrees, got ${JSON.stringify(near)}`)
  const code = country?.toUpperCase()
  // Half an emoji would throw in some readers further in.
  return [text.toWellFormed(), { country: code === "UK" ? "GB" : code, near: near ?? undefined }]
}
