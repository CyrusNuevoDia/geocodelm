// node --max-old-space-size=8000 extras/text/test/build.ts   Writes data/text-test/{tuning,held}.jsonl. Rerunning gives identical files. Prints counts only.
import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { fieldsOf, isHeld } from "../../../bench/cases.ts"
import { fold, random } from "../../../bench/noise.ts"
import { distanceKm, loadPlaces, loadRegions, type Place } from "../../../bench/places.ts"
import { AWKWARD, cities, HOME, REGIONS, SCRIPT } from "./names.ts"

const FILLS = 4 // texts per wording: two with towns drawn by population, two drawn evenly
const SHARED = 600 // rows per clue
const KM = 25
const data = resolve(import.meta.dirname, "../../../data")
const places = loadPlaces()
const regions = loadRegions()
const hash = (s: string) => createHash("sha256").update(s).digest()[0]
const counts: Record<string, number> = {}
const count = (what: string, by = 1) => (counts[what] = (counts[what] ?? 0) + by)
const far = (a: Place, b: Place) => distanceKm(a.lat, a.lng, b.lat, b.lng) > KM

// Every town under every name it has, biggest first.
const holders = new Map<string, Place[]>()
for (const p of places)
  for (const name of new Set([p.name, p.ascii, ...p.aliases].map(fold))) if (name) holders.get(name)?.push(p) ?? holders.set(name, [p])

// bench/queries.ts holds back a share of the other names. The tuning half is open to read, so none of those may appear in it.
const trainOnly = (folded: string) => hash(`alias:${folded}`) >= 39
function usable(p: Place, text: string) {
  const folded = fold(text)
  if (folded === fold(p.name) || folded === fold(p.ascii)) return true
  return p.aliases.some((a) => fold(a) === folded) && trainOnly(folded)
}
/** Nobody else with the name comes near its size, among the towns that pass the test. Then the text has one right answer. */
const clear = (p: Place, text: string, among: (q: Place) => boolean = () => true) =>
  (holders.get(fold(text)) ?? []).every((q) => q === p || !among(q) || !far(p, q) || (q.population * 3 <= p.population && p.population > 0))

// ---- What a town is called in each language ----
type Named = { place: Place; text: string }
const SIMPLE = /^[\p{L}\p{M}'’ .-]{2,40}$/u
const ENDING = /[市町村区县縣區镇鎮]$/u
const CYRILLIC: Record<string, string> = { а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya" }

function localName(p: Place, language: string, next: () => number) {
  const script = SCRIPT[language]
  if (!script) return p.name
  const names = [...new Set(p.aliases.filter((a) => script.test(a)))]
  // GeoNames doesn't say which language a name is in, so only take one that can't be anything else.
  if (language === "ru") {
    const latin = (s: string) => [...s.toLowerCase()].map((c) => CYRILLIC[c] ?? c).join("")
    return names.length === 1 ? names[0] : names.find((n) => fold(latin(n)) === fold(p.ascii))
  }
  const bases = new Set(names.map((n) => (language === "ar" || n.length < 3 ? n : n.replace(ENDING, ""))))
  return bases.size === 1 ? names[Math.floor(next() * names.length)] : undefined
}

const pools = new Map<string, { home: Named[]; world: Named[] }>()
for (const language of Object.keys(HOME)) {
  const next = random(`names:${language}`)
  const listed = new Map<Place, string>()
  for (const { name, country, local } of cities(language)) {
    const p = holders.get(fold(name))?.find((p) => p.country === country)
    if (!p) throw new Error(`no ${name} in ${country}`)
    listed.set(p, local)
  }
  const all: Named[] = []
  for (const place of places) {
    const home = HOME[language].includes(place.country)
    if (SCRIPT[language] && !home && !listed.has(place)) continue
    const text = listed.get(place) ?? localName(place, language, next)
    if (!text || !SIMPLE.test(text) || AWKWARD[language]?.test(text)) continue
    if (usable(place, text)) all.push({ place, text })
    else if (listed.has(place)) count("listed names left out, held back by the benchmark or not in GeoNames")
  }
  pools.set(language, { home: all.filter((n) => HOME[language].includes(n.place.country)), world: all.filter((n) => !HOME[language].includes(n.place.country)) })
}

// ---- Texts ----
type Stretch = { start: number; end: number }
type Mention = Stretch & { also: [number, number][]; name: string; country: string; lat: number; lng: number }
type Area = Stretch & { country: string }
type Slot = { place: Place; text: string }

const byPopulation = (from: Named[], next: () => number) => {
  let at = next() * from.reduce((sum, n) => sum + n.place.population, 0)
  return from.find((n) => (at -= n.place.population) < 0) ?? from[0]
}
const evenly = (from: Named[], next: () => number) => from[Math.floor(next() * from.length)]

function draw(language: string, sample: string, next: () => number, from: Named[], need: string, taken: Place[]): Slot {
  for (let tries = 0; tries < 5000; tries++) {
    const { place, text } = (sample === "by population" ? byPopulation : evenly)(from, next)
    if (taken.some((p) => !far(p, place))) continue
    const among = need === "r" ? (q: Place) => q.country === place.country && q.region === place.region : need === "c" ? (q: Place) => q.country === place.country : undefined
    if (need === "r" && !regionName(place, language)) continue
    if (clear(place, text, among)) return { place, text }
  }
  throw new Error(`nothing to draw for ${language}`)
}
const regionName = (p: Place, language: string) => {
  const name = regions.get(`${p.country}.${p.region}`)
  return name && (language === "en" ? name : REGIONS[name])
}

const PART = /\{(\w)(?:([:.])([rc]))?\}|\[([^\]=]+)=([^\]]+)\]/g
function write(wording: string, language: string, sample: string, oneCountry: boolean, next: () => number) {
  const { home, world } = pools.get(language)!
  const country = oneCountry ? HOME[language][Math.floor(next() * HOME[language].length)] : ""
  const abroad = !oneCountry && next() < 0.5
  const needs = new Map<string, string>()
  for (const [, slot, , need] of wording.matchAll(PART)) if (slot) needs.set(slot, needs.get(slot) || need || "")
  const slots = new Map<string, Slot>()
  for (const [slot, need] of needs) {
    // Region names at home are the only ones written by hand, and in English the only ones people write.
    const from = need === "r" ? home : oneCountry ? home.filter((n) => n.place.country === country) : abroad ? world : home
    slots.set(slot, draw(language, sample, next, from, need, [...slots.values()].map((s) => s.place)))
  }

  const mentions: Mention[] = []
  const areas: Area[] = []
  const countryName = new Intl.DisplayNames(language, { type: "region" })
  let [text, at] = ["", 0]
  const put = (s: string): Stretch => ({ start: text.length, end: (text += s).length })
  const town = (s: string, p: Place) => mentions.push({ ...put(s), also: [], name: p.name, country: p.country, lat: p.lat, lng: p.lng })
  const area = (s: string, code: string) => areas.push({ ...put(s), country: code })
  for (const part of wording.matchAll(PART)) {
    put(wording.slice(at, part.index))
    at = part.index + part[0].length
    const [, slot, mark, need, words, target] = part
    if (words) {
      const [name, code] = target.split(",")
      if (!code) area(words, name)
      else {
        const p = holders.get(fold(name))?.find((p) => p.country === code)
        if (!p) throw new Error(`no ${target}`)
        if (holders.has(fold(words)) && !usable(p, words)) return undefined
        const told = [...wording.matchAll(PART)].map(([, , , , , target]) => target).filter((target) => target && !target.includes(","))
        if (!clear(p, words, (q) => !told.length || told.includes(q.country))) { count("fixed texts left out because their town has a namesake about as big"); return undefined }
        town(words, p)
      }
      continue
    }
    const { place, text: name } = slots.get(slot)!
    if (mark !== ".") town(name, place)
    if (mark === ":") put(", ")
    if (mark === "." || (mark === ":" && need === "c")) area(countryName.of(place.country)!, place.country)
    else if (mark === ":") {
      const state = place.country === "US" && next() < 0.5 ? place.region : regionName(place, language)!
      area(state, place.country)
    }
  }
  put(wording.slice(at))

  for (const m of mentions) {
    // "Austin, Texas" is as right as "Austin", and 横浜 as right as 横浜市.
    const after = areas.find((a) => a.start > m.end && /^, ?$/.test(text.slice(m.end, a.start)))
    if (after) m.also.push([m.start, after.end])
    if ((language === "ja" || language === "zh") && m.end - m.start > 2 && ENDING.test(text.slice(m.start, m.end))) m.also.push([m.start, m.end - 1])
  }
  return { text, places: mentions, areas }
}

const rows: { half: string; row: object }[] = []
const seen = new Set<string>()
for (const folder of ["tuning", "held"])
  for (const file of readdirSync(resolve(import.meta.dirname, "texts", folder)).sort()) {
    const language = file.slice(0, 2)
    for (const line of readFileSync(resolve(import.meta.dirname, "texts", folder, file), "utf8").trimEnd().split("\n")) {
      if (line.startsWith("#")) continue
      const [, kind, star, raw] = /^(\w+)(\*?) (.+)$/.exec(line)!
      const frame = `${language}:${hash(`${language}:${raw}`)}:${createHash("sha256").update(`${language}:${raw}`).digest("hex").slice(0, 10)}`
      if ((hash(`${language}:${raw}`) % 2 === 1) !== (folder === "held")) throw new Error(`a text in texts/${folder}/${file} belongs in the other half`)
      const wording = raw.replaceAll("\\n", "\n").replaceAll("\\t", "\t")
      const filled = /\{\w/.test(wording)
      for (let i = 0; i < (filled ? FILLS : 1); i++) {
        const sample = !filled ? "fixed" : i % 2 ? "by population" : "evenly"
        const made = write(wording, language, sample, star === "*", random(`${frame}:${i}`))
        if (!made) { count("fixed texts left out because a name in them is held back by the benchmark"); continue }
        if (seen.has(made.text)) { count("texts left out as repeats"); continue }
        seen.add(made.text)
        rows.push({ half: folder, row: { test: "text", kind, language, sample, frame, ...made } })
      }
    }
  }

// ---- Shared names ----
const main = new Map<string, Place[]>()
for (const p of places) if (SIMPLE.test(p.name)) main.get(fold(p.name))?.push(p) ?? main.set(fold(p.name), [p])
const shared = [...main].filter(([, ps]) => ps.some((p) => far(p, ps[0]))).flatMap(([, ps]) => ps.map((place) => ({ place, text: place.name })))
const isBiggest = (p: Place) => (holders.get(fold(p.name)) ?? []).every((q) => q === p || !far(p, q) || q.population < p.population)
const RAD = Math.PI / 180

/** A point this far away, in a random direction. */
function pointNear(p: Place, km: number, next: () => number) {
  const [d, turn, lat] = [km / 6371, next() * 2 * Math.PI, p.lat * RAD]
  const to = Math.asin(Math.sin(lat) * Math.cos(d) + Math.cos(lat) * Math.sin(d) * Math.cos(turn))
  const lng = p.lng + Math.atan2(Math.sin(turn) * Math.sin(d) * Math.cos(lat), Math.cos(d) - Math.sin(lat) * Math.sin(to)) / RAD
  return { lat: +(to / RAD).toFixed(3), lng: +(((lng + 540) % 360) - 180).toFixed(3) }
}

for (const clue of ["country", "near"]) {
  const next = random(`shared:${clue}`)
  const used = new Set<string>()
  for (let i = 0; used.size < SHARED; i++) {
    const sample = used.size % 2 ? "by population" : "evenly"
    const { place, text } = (sample === "evenly" ? evenly : byPopulation)(shared, next)
    if (used.has(fold(text))) continue
    const others = holders.get(fold(text))!.filter((q) => q !== place && far(q, place))
    let given: object
    if (clue === "country") {
      // The country has to change something: somebody abroad has the name too.
      if (!clear(place, text, (q) => q.country === place.country) || !others.some((q) => q.country !== place.country)) continue
      given = { country: place.country }
    } else {
      const km = 50 + next() * 250
      const near = pointNear(place, km, next)
      // Far enough from the point to be out of the question, and further still if it's the famous one.
      if (others.some((q) => distanceKm(near.lat, near.lng, q.lat, q.lng) < km * (q.population > 10 * place.population ? 4 : 2))) continue
      given = { near }
    }
    used.add(fold(text))
    rows.push({
      half: hash(`shared:${fold(text)}`) % 2 ? "held" : "tuning",
      row: { test: "shared", kind: `${clue}, ${isBiggest(place) ? "the biggest of the name" : "a smaller one"}`, sample, frame: fold(text), text, options: given, bearers: others.length + 1, km: KM, country: place.country, lat: place.lat, lng: place.lng },
    })
  }
}

// The US rows keep the halves bench/cases.ts gave them, or this tuning half would show searches that bench/outside.ts holds back.
const [head, ...lines] = readFileSync(`${data}/outside/geocoder-tester/usa_test_cities.csv`, "utf8").trim().split("\n")
const columns = head.split(";")
for (const line of lines) {
  const row = Object.fromEntries(fieldsOf(line, ";").slice(0, columns.length).map((value, i) => [columns[i], value.trim()]))
  if (!row.expected_coordinate || !row.query) { count("US rows without coordinates"); continue }
  const [lat, lng, metres] = row.expected_coordinate.split(",").map(Number)
  if (row.country !== "United States of America") throw new Error("a US row without its country")
  rows.push({
    half: isHeld(row.query) ? "held" : "tuning",
    row: { test: "shared", kind: "US cities, country given", sample: "real", frame: fold(row.query), text: row.query, options: { country: "US" }, km: Math.max(KM, metres / 1000), country: "US", lat, lng },
  })
}

// ---- Check, write, count ----
for (const { row } of rows as { row: any }[]) {
  if (row.test !== "text") continue
  let last = 0
  for (const m of row.places) {
    if (m.start < last || m.end <= m.start || m.end > row.text.length || !row.text.slice(m.start, m.end).trim()) throw new Error("a stretch is out of place")
    last = m.end
  }
}
mkdirSync(`${data}/text-test`, { recursive: true })
for (const half of ["tuning", "held"]) {
  const of = rows.filter((r) => r.half === half).map((r) => r.row as any)
  const file = of.map((r) => JSON.stringify(r)).join("\n") + "\n"
  writeFileSync(`${data}/text-test/${half}.jsonl`, file)
  const texts = of.filter((r) => r.test === "text")
  const tally = (key: (r: any) => string, list: any[]) => Object.entries(Object.groupBy(list, key)).map(([k, v]) => `${k} ${v!.length}`).join(", ")
  console.log(`\n${half}: ${texts.length} texts from ${new Set(texts.map((r) => r.frame)).size} wordings, ${texts.reduce((n, r) => n + r.places.length, 0)} places, ${texts.filter((r) => !r.places.length).length} texts without one. sha256 ${createHash("sha256").update(file).digest("hex").slice(0, 16)}`)
  console.log(`  kinds: ${tally((r) => r.kind, texts)}`)
  console.log(`  languages: ${tally((r) => r.language, texts)}`)
  console.log(`  shared names: ${tally((r) => r.kind, of.filter((r) => r.test === "shared"))}`)
}
console.log("\n", counts)
