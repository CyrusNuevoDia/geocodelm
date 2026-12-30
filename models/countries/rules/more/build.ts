// node models/countries/rules/more/build.ts <ISO codes, or all> [out=datasets/packs/again/packs] [visit=0.1] [home=0.2] [least=500] [limit=1000000] [jobs=<n>]
//
// models/countries/engine/build.ts, but what goes in first is what most people would ask for: see plan(). The format is the same, and `diff` shows the lines that differ.
//
// Makes one pack per country from datasets/packs/engine/source (see split.sh) and the rules in models/countries/rules. The default priority is
// areas and postcodes, then settlements by population, seats, number of other names and GeoNames id, until the pack is full.
import { spawn } from "node:child_process"
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { availableParallelism } from "node:os"
import { brotliCompressSync, constants } from "node:zlib"
import { defaults } from "./words.ts"
import { fold, folder } from "../../engine/fold.ts"
import { alphabet, capital, makeAlphabet, patch, restore, STREAMS, weigh, zigzag, type Header, type Stream } from "../../engine/format.ts"
import type { Reading, Rules, RulesByCountry, Source } from "../../engine/rules.ts"
import { bytesOf, inOrder, LEAST, scriptOf, share, TOWN_BYTES, VISIT } from "./order.ts"

const SOURCE = "datasets/packs/engine/source"
const option = (name: string, otherwise: string) => process.argv.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1) ?? otherwise
const LIMIT = +option("limit", "1000000")
const OUT = option("out", "datasets/packs/again/packs")
/** Searches by another name in the country's own script, against those by the main name. */
const HOME = +option("home", "0.2")

const SCRIPTS: [string, RegExp][] = [
  ["CN HK MO TW SG", /\p{Script=Han}/u], ["JP", /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u], ["KR KP", /\p{Script=Hangul}/u],
  ["RU UA BY BG RS MK ME BA XK KZ KG TJ MN UZ TM", /\p{Script=Cyrillic}/u], ["GR CY", /\p{Script=Greek}/u], ["GE", /\p{Script=Georgian}/u], ["AM", /\p{Script=Armenian}/u],
  ["DZ BH TD KM DJ EG IQ JO KW LB LY MR MA OM PS QA SA SO SD SY TN AE YE EH IR AF PK", /\p{Script=Arabic}/u], ["IL", /[\p{Script=Hebrew}\p{Script=Arabic}]/u],
  ["TH", /\p{Script=Thai}/u], ["LA", /\p{Script=Lao}/u], ["KH", /\p{Script=Khmer}/u], ["MM", /\p{Script=Myanmar}/u], ["ET ER", /\p{Script=Ethiopic}/u],
  ["NP", /\p{Script=Devanagari}/u], ["BD", /\p{Script=Bengali}/u], ["LK", /[\p{Script=Sinhala}\p{Script=Tamil}]/u], ["MV", /\p{Script=Thaana}/u], ["BT", /\p{Script=Tibetan}/u],
  ["IN", /[\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Gujarati}\p{Script=Gurmukhi}\p{Script=Oriya}]/u],
]
const LATIN = /^[\p{Script=Latin}\p{N}\p{P}\p{S}\p{M}\s]+$/u
// Seats of government whose population GeoNames doesn't give still outrank villages.
const SEATS: Record<string, number> = { PPLC: 500_000, PPLA: 50_000, PPLA2: 8000, PPLA3: 2000, PPLA4: 700, PPLA5: 500 }

const REACH = 20 // steps, about 20 km
type Place = Source & { key: string; weight: number; parent: number; alts: string[]; more: string[] }

async function rulesOf(country: string): Promise<{ rules: Rules; from: string }> {
  const found: { rules: Rules; from: string }[] = []
  for (const region of ["asia", "english", "latin", "europe"]) {
    const file = new URL(`../${region}/index.ts`, import.meta.url)
    if (!existsSync(file)) continue
    try {
      const { rules }: { rules: RulesByCountry } = await import(file.href)
      if (rules[country]) found.push({ rules: rules[country], from: region })
    } catch (error) {
      // Someone is in the middle of editing. If the country was theirs, its pack gets the defaults, which the report shows.
      console.error(`WARNING: models/countries/rules/${region} doesn't load: ${error}`)
    }
  }
  if (found.length > 1) throw new Error(`${country} has rules from more than one region`)
  return found[0] ?? { rules: defaults(country), from: "defaults" }
}

const lines = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => l.split("\t")) : [])
const near = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const dLng = ((a.lng - b.lng + 540) % 360) - 180
  return Math.hypot(a.lat - b.lat, dLng * Math.cos((a.lat * Math.PI) / 180)) * 111.2
}

/** Finds the closest of many points. Cells are a fifth of a degree. */
function nearest<T extends { lat: number; lng: number }>(points: T[]) {
  const cells = new Map<number, T[]>()
  const cell = (y: number, x: number) => y * 10_000 + x
  for (const p of points) {
    const at = cell(Math.floor(p.lat * 5), Math.floor(p.lng * 5))
    cells.get(at)?.push(p) ?? cells.set(at, [p])
  }
  return (at: { lat: number; lng: number }, wanted?: (p: T) => boolean) => {
    let [best, km] = [undefined as T | undefined, 30]
    for (let y = -1; y <= 1; y++)
      for (let x = -1; x <= 1; x++)
        for (const p of cells.get(cell(Math.floor(at.lat * 5) + y, Math.floor(at.lng * 5) + x)) ?? []) {
          if (wanted && !wanted(p)) continue
          const d = near(p, at)
          if (d < km) [best, km] = [p, d]
        }
    return best && { point: best, km }
  }
}

function read(country: string, name: (text: string) => string) {
  const own = SCRIPTS.find(([codes]) => codes.split(" ").includes(country))?.[1]
  const info = lines(`${SOURCE}/countryInfo.txt`).find((c) => c[0] === country)
  const places: Source[] = lines(`${SOURCE}/${country}.tsv`).map((c) => {
    const others = [...new Set([c[2], ...c[3].split(",")])].filter((n) => n !== c[1] && /\p{L}/u.test(n) && !/^(https?:|[A-Z]{3}$)/.test(n))
    const kind = c[6] === "P" ? "town" : /^ADM[1-4]$/.test(c[7]) ? "area" : /^PCL/.test(c[7]) ? "country" : "town"
    const local = own && !own.test(c[1]) ? (others.find((n) => own.test(n) && !/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(n)) ?? others.find((n) => own.test(n))) : undefined
    return {
      id: +c[0], kind, level: kind === "area" ? +c[7][3] : 0, code: c[7], name: c[1], names: local ? [local] : [], others: others.filter((n) => n !== local),
      lat: +c[4], lng: +c[5], codes: c.slice(10, 14), population: +c[14] || 0,
    } satisfies Source
  })
  const towns = places.filter((p) => p.kind === "town")
  const known = places.filter((p) => p.kind === "country")
  const middle = towns.reduce((a, p) => ({ lat: a.lat + p.lat / towns.length, lng: a.lng + p.lng / towns.length }), { lat: 0, lng: 0 })
  const nation: Source = known[0] ?? { id: 0, kind: "country", level: 0, code: "PCL", name: info?.[4] ?? country, names: [], others: [], ...middle, codes: [], population: 0 }
  if (info) {
    nation.names.unshift(nation.name, info[1])
    nation.name = info[4]
  }
  nation.names.push(country)
  nation.codes = []

  // The postcode file: names its regions go by, its places, and its codes.
  const rows = lines(`${SOURCE}/${country}.post.tsv`).filter((c) => c[9] && c[10]).map((c) => ({ code: c[1], names: c.slice(2, 9), lat: +c[9], lng: +c[10] }))
  const areaAt = new Map(places.filter((p) => p.kind === "area").map((p) => [p.codes.slice(0, p.level).join("."), p]))
  const closest = nearest(towns)
  const votes = [new Map<string, Map<string, number>>(), new Map<string, Map<string, number>>(), new Map<string, Map<string, number>>()]
  const labels = (row: (typeof rows)[number], depth: number) => [row.names[1], row.names[3], row.names[5]].slice(0, depth + 1).join("|")
  for (const row of rows) {
    const codes = closest(row)?.point.codes
    if (!codes) continue
    for (let depth = 0; depth < 3; depth++) {
      if (!row.names[1 + 2 * depth] || !codes[depth]) continue
      const label = labels(row, depth)
      const tally = votes[depth].get(label) ?? votes[depth].set(label, new Map()).get(label)!
      const path = codes.slice(0, depth + 1).join(".")
      tally.set(path, (tally.get(path) ?? 0) + 1)
    }
  }
  const region = new Map<string, Source>() // label to area
  const townNames = new Set(rows.length ? towns.flatMap((t) => [t.name, ...t.names]).map(name) : [])
  const abbreviations = new Map(rows.map((r) => [r.names[1], r.names[2]]))
  votes.forEach((tallies, depth) => {
    for (const [label, tally] of tallies) {
      const wanted = name(label.split("|").at(-1)!)
      const ranked = [...tally].sort((a, b) => b[1] - a[1])
      const same = ranked.map(([path]) => areaAt.get(path)).find((a) => a && [a.name, ...a.names, ...a.others].some((n) => name(n) === wanted))
      const total = ranked.reduce((sum, [, n]) => sum + n, 0)
      // Below the regions, the file often names an area by its largest town, and then the name is the town's.
      const guess = depth === 0 || !townNames.has(wanted) ? areaAt.get(ranked[0][0]) : undefined
      const area = same ?? (ranked[0][1] > 0.6 * total ? guess : undefined)
      if (!area) continue
      region.set(`${depth}|${label}`, area)
      if (!same) area.names.push(label.split("|").at(-1)!)
      const short = depth === 0 && abbreviations.get(label)
      if (short && /^[A-Z]{2,4}$/.test(short)) area.names.push(short)
    }
  })

  // An area below the regions with the name of a town in it is put where the town is: that's where people mean.
  const capitals = new Map<string, Source>()
  const label = (p: Source, depth: number) => [...p.codes.slice(0, depth), name(p.name)].join(".")
  for (const t of [...towns].sort((a, b) => a.population - b.population)) for (let depth = 2; depth < 5; depth++) capitals.set(label(t, depth), t)
  for (const a of places) {
    const town = a.kind === "area" && a.level > 1 && capitals.get(label(a, a.level))
    if (town && near(town, a) < 150) [a.lat, a.lng] = [town.lat, town.lng]
  }

  const byKey = new Map<string, Source[]>()
  const put = (key: string, p: Source) => byKey.get(key)?.push(p) ?? byKey.set(key, [p])
  const joined = (n: string) => name(n).replace(/[ ,]/g, "")
  for (const p of towns) for (const n of new Set([p.name, ...p.names, ...p.others].map(joined))) put(n, p)
  const codes = new Map<string, { lat: number; lng: number; town: string }[]>()
  for (const row of rows) {
    const code = joined(row.code)
    const full = row.names[0]
    const town = { lat: row.lat, lng: row.lng, town: full.replace(/ *\(.*/, "") }
    if (code) codes.get(code)?.push(town) ?? codes.set(code, [town])
    const parts = [...new Set([full.replace(/ *\(.*?\)/g, ""), ...[...full.matchAll(/\((.*?)\)/g)].flatMap((m) => m[1].split(/ ?[/,] ?/))])].map((n) => n.trim()).filter((n) => /\p{L}{2}/u.test(n))
    for (const n of parts) {
      const key = joined(n)
      if (!key || byKey.get(key)?.some((p) => near(p, row) < 12)) continue
      const area = [2, 1, 0].map((depth) => region.get(`${depth}|${labels(row, depth)}`)).find(Boolean)
      const place: Source = { id: 0, kind: "town", level: 0, code: "POST", name: n, names: [], others: [], lat: row.lat, lng: row.lng, codes: area?.codes.slice(0, area.level) ?? closest(row)?.point.codes ?? [], population: 0 }
      put(key, place)
      towns.push(place)
    }
  }
  const middleOf = (points: { lat: number; lng: number }[]) => ({ lat: points.map((p) => p.lat).sort((a, b) => a - b)[points.length >> 1], lng: points.map((p) => p.lng).sort((a, b) => a - b)[points.length >> 1] })
  const common = (list: string[]) => {
    const times = new Map<string, number>()
    for (const n of list) times.set(n, (times.get(n) ?? 0) + 1)
    return [...times].reduce((a, b) => (b[1] > a[1] ? b : a))[0]
  }
  const postcodes: Source[] = [...codes].map(([code, points]) => ({ id: 0, kind: "postcode", level: 0, code, name: code, names: [], others: [common(points.map((p) => p.town))], ...middleOf(points), codes: [], population: 0 }))
  return { nation, areas: places.filter((p) => p.kind === "area"), towns, postcodes, own }
}

function prepare(country: string, rules: Rules) {
  const { change, extra, ...reading } = rules
  const { name } = folder(reading)
  const found = read(country, name)
  const added = extra?.() ?? []
  const isForeign = (n: string) => !LATIN.test(n) && !found.own?.test(n)
  const keep = (list: Source[], kind: Source["kind"]) => [...list, ...added.filter((p) => p.kind === kind)].filter((p) => {
    const foreign = p.others.filter(isForeign)
    if (change?.(p) === false) return false
    // Some rules drop names in other scripts because there was no room for them. Now a big city's have it.
    p.others.push(...foreign.filter((n) => !p.others.includes(n)))
    return true
  })
  const generic = new Set((reading.generic ?? []).map((w) => fold(w)))
  const tails = (reading.tails ?? []).map(fold).sort((a, b) => b.length - a.length)
  // Two spellings that the reader treats alike are one: without spaces, generic words and endings.
  const bare = (key: string) => {
    const words = key.split(" ").filter((w) => !generic.has(w)).join("")
    const tail = tails.find((t) => words.length > t.length + 1 && words.endsWith(t))
    return tail ? words.slice(0, -tail.length) : words
  }
  const clean = (n: string) => name(n).replace(/,/g, " ").trim()
  const finish = (p: Source): Place => {
    const key = clean(p.name)
    const seen = new Set([bare(key) || key])
    const fresh = (n: string) => {
      const alt = clean(n)
      const short = bare(alt) || alt
      if (!alt || seen.has(short)) return []
      seen.add(short)
      return [alt]
    }
    const alts = p.names.flatMap(fresh)
    const [readable, foreign] = [p.others.filter((n) => LATIN.test(n) || found.own?.test(n)), p.others.filter((n) => !LATIN.test(n) && !found.own?.test(n))]
    return { ...p, key, weight: weigh(p.population || SEATS[p.code] || 0), parent: 0, alts, more: [...readable.flatMap(fresh), ...foreign.flatMap(fresh)].slice(0, 200) }
  }
  const nation = finish(keep([found.nation], "country")[0])
  const rank = (p: Source) => [p.population, /^PPL[AC]/.test(p.code) || p.code === "POST" ? 1 : 0, p.others.length, -p.id]
  const towns = keep(found.towns, "town")
    .map((p) => [rank(p), p] as const)
    .sort(([a], [b]) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2] || b[3] - a[3])
    .map(([, p]) => finish(p))
    .filter((p) => p.key)
  const areas = keep(found.areas, "area").map(finish).filter((p) => p.key)
  const codes = keep(found.postcodes, "postcode")
  const people = +(lines(`${SOURCE}/countryInfo.txt`).find((c) => c[0] === country)?.[7] ?? 0)
  return { nation, areas, towns, codes, reading, name, people, wanted: (n: string) => LATIN.test(n) || !!found.own?.test(n) }
}

/** Areas with parents before children, and for every place the deepest area it lies in by its codes. */
function nest(nation: Place, areas: Place[], towns: Place[]) {
  const path = (p: Source, depth: number) => p.codes.slice(0, depth).join(".")
  const at = new Map<string, Place>()
  for (const a of [...areas].sort((x, y) => x.population - y.population)) if (a.codes[a.level - 1]) at.set(path(a, a.level), a)
  const within = (p: Source, below: number) => {
    for (let depth = below; depth > 0; depth--) {
      const area = p.codes[depth - 1] && at.get(path(p, depth))
      if (area) return area
    }
    return nation
  }
  const children = new Map<Place, Place[]>()
  for (const a of areas) {
    const parent = within(a, a.level - 1)
    children.get(parent)?.push(a) ?? children.set(parent, [a])
  }
  const ordered: { place: Place; depth: number; parent: number }[] = []
  const walk = (place: Place, depth: number, parent: number) => {
    const number = ordered.push({ place, depth, parent }) - 1
    for (const child of (children.get(place) ?? []).sort((a, b) => (a.key < b.key ? -1 : 1))) walk(child, depth + 1, number)
  }
  walk(nation, 0, 0)
  const numberOf = new Map(ordered.map(({ place }, i) => [place, i]))
  for (const t of towns) t.parent = numberOf.get(within(t, 4)) ?? 0
  return ordered
}

/** Learns how folded words are written, so that few names have to be stored twice. */
function spell(places: Place[], name: (text: string) => string) {
  type Tally = Map<string, Map<string, number>>
  const [forms, joins]: Tally[] = [new Map(), new Map()]
  const add = (to: Tally, key: string, value: string) => {
    const tally = to.get(key) ?? to.set(key, new Map()).get(key)!
    tally.set(value, (tally.get(value) ?? 0) + 1)
  }
  const seen = new Map<string, string>()
  const folded = (w: string) => seen.get(w) ?? seen.set(w, name(w)).get(w)!
  const split: { words: string[]; written: string[]; between: string[] }[] = []
  for (const p of places) {
    const words = p.key.split(" ")
    const parts = p.name.split(/([\p{L}\p{N}\p{M}’ʼʻ]+)/u)
    if (parts.length !== 2 * words.length + 1 || parts[0] || parts.at(-1)) continue
    const written = parts.filter((_, i) => i % 2)
    if (written.every((w, i) => folded(w) === words[i])) split.push({ words, written, between: parts.filter((_, i) => i && i % 2 === 0) })
  }
  const pick = (from: Tally, plain: (word: string) => string) => {
    const kept = new Map<string, string>()
    for (const [word, tally] of from) {
      const [best, times] = [...tally].reduce((a, b) => (b[1] > a[1] ? b : a))
      if (best !== plain(word) && !/[\n\t]/.test(best) && times - (tally.get(plain(word)) ?? 0) >= 2) kept.set(word, best)
    }
    return kept
  }
  // First how a word is written anywhere, then where it's written otherwise inside a name ("La Paz", "Barra de la Cruz").
  for (const { words, written } of split) words.forEach((w, i) => add(forms, w, written[i]))
  const form = pick(forms, capital)
  const inside: Tally = new Map()
  for (const { words, written } of split) words.forEach((w, i) => i && add(inside, w, written[i]))
  for (const [w, best] of pick(inside, (w) => form.get(w) ?? capital(w))) form.set(` ${w}`, best)
  const first: Tally = new Map()
  for (const { words, written } of split) add(first, words[0], written[0])
  for (const [w, best] of pick(first, (w) => form.get(w) ?? capital(w))) {
    if (!form.has(` ${w}`)) form.set(` ${w}`, form.get(w) ?? capital(w))
    form.set(w, best)
  }
  // A hyphen may come with the word before it ("Saint-") or after it ("-sur").
  for (const { words, between } of split) between.forEach((b, i) => i < words.length - 1 && add(joins, words[i], b))
  const join = pick(joins, () => " ")
  const before: Tally = new Map()
  for (const { words, between } of split) between.forEach((b, i) => i < words.length - 1 && !join.has(words[i]) && add(before, words[i + 1], b))
  for (const [w, best] of pick(before, () => " ")) join.set(` ${w}`, best)

  const text = (map: Map<string, string>) => [...map].sort().map(([a, b]) => `${a}\t${b}`).join("\n")
  return { restore: (key: string) => restore(key, form, join), forms: text(form), joins: text(join) }
}

type Prepared = ReturnType<typeof prepare>

/**
 * The order in which things go in. As in models/countries/engine, areas come first, then settlements, and the 3,000 largest bring all their names in Latin letters and
 * the country's own script. What's new is where the other names go: by how many people would ask by them, for every byte they take, between the settlements.
 * The people of a settlement ask for it by its name. Those who read another script ask VISIT times as often, by their share of the world's readers.
 */
function plan({ towns, areas, nation, wanted, people }: Prepared) {
  // The people whom no settlement counts live in those whose people nobody counted. Counts overlap, so nothing may be left for them.
  const uncounted = towns.filter((t) => !t.population).length
  const usual = Math.max(LEAST, (people - towns.reduce((sum, t) => sum + (t.code === "PPLX" ? 0 : t.population), 0)) / Math.max(1, uncounted))
  const perLevel = [0, 1, 2, 3, 4].map((level) => people / Math.max(1, areas.filter((a) => a.level === level).length))
  const steps: { place: Place; alt?: string; worth: number }[] = []
  const names = (place: Place, asked: number, first: number) => {
    const groups = Map.groupBy(place.more, (n) => (LATIN.test(n) ? "latin" : wanted(n) ? "own" : scriptOf(n)))
    for (const [group, list] of groups) {
      if (first && typeof group === "string") {
        for (const alt of list) steps.push({ place, alt, worth: first })
        continue
      }
      // San Bernardino County is also "San Bernardino", but whoever says that means the town.
      const most = group === "own" ? HOME : group === "latin" && place.kind === "area" ? 0 : VISIT * (group === "latin" ? share(-1, true) : share(group))
      for (const { name, part } of inOrder(list, typeof group === "string" ? [place.key, ...place.alts] : [])) steps.push({ place, alt: name, worth: (asked * most * part) / bytesOf(name) })
    }
  }
  names(nation, people, Infinity)
  for (const area of areas) names(area, area.population || perLevel[area.level], area.level < 2 ? Infinity : 0)
  for (const [i, place] of towns.entries()) {
    const asked = Math.max(usual, place.population || SEATS[place.code] || 0)
    steps.push({ place, worth: asked / TOWN_BYTES })
    names(place, asked, i < 3000 ? asked / TOWN_BYTES : 0)
  }
  console.error(JSON.stringify({ people, uncounted, usual: Math.round(usual) }))
  // Sorting leaves equals as they were, so settlements keep their original order.
  return steps.sort((a, b) => (a.worth === b.worth ? 0 : b.worth - a.worth))
}

function encode(country: string, all: Prepared, steps: ReturnType<typeof plan>, cut: number) {
  const more = new Map<Place, string[]>()
  const towns: Place[] = []
  for (const { place, alt } of steps.slice(0, cut)) {
    if (alt === undefined) towns.push(place)
    else more.get(place)?.push(alt) ?? more.set(place, [alt])
  }
  towns.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : b.weight - a.weight || a.lat - b.lat))
  const areas = nest(all.nation, all.areas, towns)
  const places = [...areas.map((a) => a.place), ...towns]
  const { restore: written, forms, joins } = spell(places, all.name)

  const lat = +all.nation.lat.toFixed(2)
  const lng = +all.nation.lng.toFixed(2)
  const middle = places.map((p) => p.lat).sort((a, b) => a - b)[places.length >> 1]
  const step = +(0.01 / Math.max(0.2, Math.cos((middle * Math.PI) / 180))).toFixed(5)
  const spot = (p: { lat: number; lng: number }) => [Math.round((p.lat - lat) / 0.01), Math.round((((p.lng - lng + 540) % 360) - 180) / step)] as const

  const bytes = Object.fromEntries(STREAMS.map((s) => [s, [] as number[]])) as Record<Stream, number[]>
  const counts = new Map<string, number>()
  for (const p of places) for (const text of [p.key, ...p.alts, ...(more.get(p) ?? [])]) for (const c of text) if (c > "\x7f") counts.set(c, (counts.get(c) ?? 0) + 1)
  const letters = makeAlphabet(counts)
  const { encode, knows } = alphabet(letters)
  const odds: string[] = []
  const number = (to: Stream, n: number) => {
    const z = zigzag(n)
    if (z < 255) return void bytes[to].push(z)
    bytes[to].push(255, z & 255, z >> 8)
  }
  const line = (to: Stream, key: number[], from: number) => {
    for (let i = from; i < key.length; i++) bytes[to].push(key[i])
    bytes[to].push(10)
  }
  const common = (a: number[], b: number[]) => {
    let n = 0
    while (n < 250 && n < a.length && a[n] === b[n]) n++
    return n
  }

  const spots = areas.map((a) => spot(a.place))
  areas.forEach(({ place, depth, parent }, i) => {
    bytes.depth.push(depth)
    number("areaLat", spots[i][0] - (i ? spots[parent][0] : 0))
    number("areaLng", spots[i][1] - (i ? spots[parent][1] : 0))
    bytes.areaWeight.push(place.weight)
    line("areaText", encode(place.key), 0)
  })
  let before: number[] = []
  for (const t of towns) {
    const [y, x] = spot(t)
    const key = encode(t.key)
    const shared = common(key, before)
    bytes.shared.push(shared)
    line("text", key, shared)
    bytes.areaLow.push(t.parent & 255)
    bytes.areaHigh.push((t.parent >> 8) & 255)
    if (areas.length > 65_536) bytes.areaTop.push(t.parent >> 16)
    number("lat", y - spots[t.parent][0])
    number("lng", x - spots[t.parent][1])
    bytes.weight.push(t.weight)
    before = key
  }
  before = []
  for (const p of places) {
    const alts = [...p.alts, ...(more.get(p) ?? [])].filter(knows).slice(0, 255).map((alt) => encode(alt))
    const main = alts.length > 1 ? encode(p.key) : []
    bytes.altCount.push(alts.length)
    alts.forEach((alt, i) => {
      const shared = common(alt, i ? main : before)
      bytes.altShared.push(shared)
      line("altText", alt, shared)
      if (!i) before = alt
    })
  }
  // Towns by where they are, to say which one a postcode is named after.
  const cells = new Map<number, { key: string; y: number; x: number; i: number }[]>()
  const cell = (y: number, x: number) => Math.floor(y / REACH) * 8192 + Math.floor(x / REACH)
  towns.forEach((t, i) => {
    const [y, x] = spot(t)
    const at = cell(y, x)
    const town = { key: t.key.replaceAll(" ", ""), y, x, i }
    cells.get(at)?.push(town) ?? cells.set(at, [town])
  })
  const rankOf = (wanted: string, y: number, x: number) => {
    const around = [-1, 0, 1].flatMap((dy) => [-1, 0, 1].flatMap((dx) => cells.get(cell(y + dy * REACH, x + dx * REACH)) ?? []))
    const far = (t: { y: number; x: number }) => (t.y - y) ** 2 + (t.x - x) ** 2
    const before = (a: (typeof around)[number], b: (typeof around)[number]) => far(a) < far(b) || (far(a) === far(b) && a.i < b.i)
    const named = around.filter((t) => t.key === wanted && far(t) < REACH ** 2).reduce<(typeof around)[number] | undefined>((a, b) => (a && before(a, b) ? a : b), undefined)
    const rank = named ? around.filter((t) => before(t, named)).length : 0
    return rank < 255 ? rank : 0
  }
  let last = 0
  const codes = all.codes.map((c) => ({ ...c, key: c.code })).sort((a, b) => (a.key < b.key ? -1 : 1))
  const digits = codes.length && codes.every((c) => /^\d+$/.test(c.key) && c.key.length === codes[0].key.length) ? codes[0].key.length : 0
  let [value, y, x, code] = [0, 0, 0, [] as number[]]
  for (const c of codes) {
    if (digits) {
      for (let gap = +c.key - value; ; gap = Math.floor(gap / 128)) {
        bytes.code.push(gap < 128 ? gap : (gap % 128) + 128)
        if (gap < 128) break
      }
      value = +c.key
    } else {
      const key = encode(c.key)
      const shared = common(key, code)
      bytes.code.push(32 + shared)
      line("code", key, shared)
      code = key
    }
    const [toY, toX] = spot(c)
    number("codeLat", toY - y)
    number("codeLng", toX - x)
    bytes.codeTown.push(rankOf(all.name(c.others[0] ?? "").replace(/[ ,]/g, ""), toY, toX))
    ;[y, x] = [toY, toX]
  }
  let odd = 0
  places.forEach((p, i) => {
    const plain = written(p.key)
    if (plain === p.name) return
    for (let gap = i - last; ; gap >>= 7) {
      bytes.oddGap.push(gap < 128 ? gap : (gap & 127) | 128)
      if (gap < 128) break
    }
    last = i
    odd++
    odds.push(patch(plain, p.name.replace(/\n/g, " ")))
  })

  const parts = STREAMS.map((s) => (bytes[s].length ? Buffer.from(bytes[s]) : Buffer.from(s === "oddText" ? odds.join("\n") : "")))
  const header: Header = { sizes: parts.map((p) => p.length), country, areas: areas.length, towns: towns.length, codes: codes.length, digits, lat, lng, step, alphabet: letters, forms, joins, reading: all.reading }
  const head = Buffer.from(JSON.stringify(header))
  const length = Buffer.alloc(4)
  length.writeUInt32LE(head.length)
  return { file: Buffer.concat([length, head, ...parts]), towns: towns.length, odd, parts }
}

const squeeze = (file: Uint8Array, quality: number) =>
  brotliCompressSync(file, { params: { [constants.BROTLI_PARAM_QUALITY]: quality, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: file.length } }).length

async function build(country: string) {
  const began = performance.now()
  const { rules, from } = await rulesOf(country)
  const all = prepare(country, rules)
  const steps = plan(all)
  let cut = steps.length
  let made = encode(country, all, steps, cut)
  let size = squeeze(made.file, 11)
  if (size > LIMIT) {
    // Quality 5 is quick and off by a steady factor, so it finds the cut and quality 11 confirms it.
    let [low, high] = [0, steps.length]
    let factor = size / squeeze(made.file, 5)
    for (let round = 0; round < 3; round++) {
      while (high - low > steps.length / 2000) {
        const middle = (low + high) >> 1
        if (squeeze(encode(country, all, steps, middle).file, 5) * factor <= LIMIT - 1500) low = middle
        else high = middle
      }
      made = encode(country, all, steps, (cut = low))
      size = squeeze(made.file, 11)
      if (size <= LIMIT && size > LIMIT - 8000) break
      factor = size / squeeze(made.file, 5)
      ;[low, high] = size > LIMIT ? [Math.floor(low * 0.9), low] : [low, Math.min(steps.length, Math.ceil(low * 1.1) + 10)]
    }
    while (size > LIMIT) {
      made = encode(country, all, steps, (cut = Math.floor(cut * 0.99)))
      size = squeeze(made.file, 11)
    }
  }
  mkdirSync(OUT, { recursive: true })
  writeFileSync(`${OUT}/${country}.bin`, made.file)
  const names = steps.filter((s) => s.alt !== undefined)
  const report = {
    country, rules: from, bytes: size, raw: made.file.length, areas: all.areas.length, towns: made.towns, ofTowns: all.towns.length, codes: all.codes.length,
    otherNames: steps.slice(0, cut).filter((s) => s.alt !== undefined).length, ofOtherNames: names.length, odd: made.odd, seconds: Math.round((performance.now() - began) / 1000),
  }
  if (process.argv.includes("parts")) console.error(made.parts[STREAMS.indexOf("oddText")].toString().split("\n").filter((_, i) => i % 997 === 5).slice(0, 25).join(" | "))
  if (process.argv.includes("parts")) console.error(Object.fromEntries(STREAMS.map((s, i) => [s, [made.parts[i].length, squeeze(made.parts[i], 11)]])))
  console.log(JSON.stringify(report))
}

const asked = process.argv.slice(2).filter((a) => /^([A-Z]{2}|all)$/.test(a))
if (!asked.length) {
  console.error("usage: node models/countries/rules/more/build.ts <ISO codes, or all> [out=models/countries/dist] [limit=1000000] [jobs=<n>] [parts]")
  process.exit(2)
}
const countries = asked[0] !== "all" ? asked : [...new Set(readdirSync(SOURCE).flatMap((f) => f.match(/^([A-Z]{2})(\.post)?\.tsv$/)?.[1] ?? []))].sort()
if (countries.length === 1) await build(countries[0])
else {
  const queue = [...countries]
  const options = process.argv.slice(2).filter((a) => !asked.includes(a) && !a.startsWith("jobs="))
  let failed = 0
  const worker = async () => {
    for (let country = queue.shift(); country; country = queue.shift()) {
      const child = spawn(process.execPath, ["--max-old-space-size=12000", process.argv[1], country, ...options], { stdio: ["ignore", "inherit", "inherit"] })
      const code = await new Promise((done) => child.on("close", done))
      if (code) console.error(`${country} FAILED`, ++failed)
    }
  }
  await Promise.all(Array.from({ length: +option("jobs", `${Math.min(availableParallelism(), 32)}`) }, worker))
  if (failed) process.exitCode = 1
}
