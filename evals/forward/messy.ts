// node evals/forward/messy.ts <out file> <rows> <seed>
//
// Synthetic searches in the messy ways people type places: spacing, commas, abbreviations, order, typos.
// Built only from datasets/train, so it's safe to learn from. Each row lists what was done to it.
import { readFileSync, writeFileSync } from "node:fs"
import { fold, random, typo } from "../noise.ts"

const [out, rows, seed] = process.argv.slice(2)
if (!out || !(+rows > 0) || !seed) {
  console.error("usage: node evals/forward/messy.ts <out file> <rows> <seed>")
  process.exit(2)
}

type Place = { id: number; name: string; ascii: string; lat: number; lng: number; country: string; region: string; population: number; regionName: string }
const read = (name: string) =>
  readFileSync(new URL(`../../datasets/train/${name}.jsonl`, import.meta.url), "utf8").trimEnd().split("\n").map((line) => JSON.parse(line))
const places: Place[] = read("places")
const byId = new Map(places.map((p) => [p.id, p]))

// Bare names belong to their most populous claimant, so any other place needs a region or country.
const claimant = new Map<string, number>()
const claim = (text: string, id: number) => {
  const key = fold(text)
  const held = byId.get(claimant.get(key)!)
  if (key && (!held || held.population < byId.get(id)!.population)) claimant.set(key, id)
}
for (const p of places) for (const text of [p.name, p.ascii]) claim(text, p.id)
for (const { id, text } of read("aliases")) claim(text, id)

const COUNTRY = new Intl.DisplayNames("en", { type: "region" })
const COUNTRY_SHORT: Record<string, string[]> = {
  US: ["USA", "US", "U.S.A.", "U.S.", "America", "United States of America"],
  GB: ["UK", "U.K.", "Great Britain", "England"],
  AE: ["UAE"], NL: ["Holland", "The Netherlands"], KR: ["Korea", "South Korea"], CZ: ["Czech Republic"], DE: ["Deutschland", "GER"],
  ES: ["España"], IT: ["Italia"], BR: ["Brasil"], TR: ["Turkey"], NZ: ["NZ"], ZA: ["RSA"], CN: ["PRC"], RU: ["Russian Federation"],
}
const REGION_SHORT: Record<string, string> = {
  "CA.Alberta": "AB", "CA.British Columbia": "BC", "CA.Manitoba": "MB", "CA.New Brunswick": "NB", "CA.Newfoundland and Labrador": "NL",
  "CA.Nova Scotia": "NS", "CA.Ontario": "ON", "CA.Prince Edward Island": "PE", "CA.Quebec": "QC", "CA.Saskatchewan": "SK",
  "AU.New South Wales": "NSW", "AU.Victoria": "VIC", "AU.Queensland": "QLD", "AU.South Australia": "SA", "AU.Western Australia": "WA", "AU.Tasmania": "TAS",
}
const ABBREVIATIONS: [RegExp, string[]][] = [
  [/\bSaint\b/, ["St", "St."]], [/\bSt\./, ["Saint", "St"]], [/\bSainte\b/, ["Ste", "Ste."]], [/\bMount\b/, ["Mt", "Mt."]], [/\bFort\b/, ["Ft", "Ft."]],
  [/\bSanta\b/, ["Sta", "Sta."]], [/\bNorth\b/, ["N", "N."]], [/\bSouth\b/, ["S", "S."]], [/\bEast\b/, ["E", "E."]], [/\bWest\b/, ["W", "W."]],
  [/ am /, [" a. ", " a.", " a/"]], [/ upon /, [" on "]], [/ City$/, [""]],
]

const next = random(`messy:${seed}`)
const chance = (p: number) => next() < p
const pick = <T>(items: T[]): T => items[Math.floor(next() * items.length)]

// Square-root weighting: big cities come up often without crowding out everything else.
const cumulative: number[] = []
places.reduce((sum, p, i) => (cumulative[i] = sum + Math.sqrt(p.population + 100)), 0)
function randomPlace(): Place {
  const target = next() * cumulative.at(-1)!
  let low = 0
  for (let high = places.length - 1; low < high; ) {
    const middle = (low + high) >> 1
    if (cumulative[middle] < target) low = middle + 1
    else high = middle
  }
  return places[low]
}

function messy(p: Place): { query: string; did: string[] } | undefined {
  const did: string[] = []
  const mark = (step: string, text: string) => (did.push(step), text)
  let name = chance(0.5) ? p.name : p.ascii

  const short = ABBREVIATIONS.filter(([pattern]) => pattern.test(name))
  if (short.length && chance(0.6)) {
    const [pattern, options] = pick(short)
    name = mark("abbreviated", name.replace(pattern, pick(options)))
  }
  if (name.length >= 5 && chance(0.25)) {
    const slipped = typo(name.toLowerCase(), next)
    if (!claimant.has(fold(slipped))) name = mark("typo", slipped)
  }
  if (/[ -]/.test(name) && chance(0.12)) name = mark("joined or split", name.replace(/[ -]/, name.includes("-") ? pick([" ", ""]) : pick(["-", ""])))

  const hints: string[] = []
  const alone = claimant.get(fold(name)) ?? claimant.get(fold(p.ascii))
  if (p.regionName && chance(alone === p.id ? 0.35 : 0.9)) {
    const code = p.country === "US" ? p.region : REGION_SHORT[`${p.country}.${p.regionName}`]
    hints.push(code && chance(0.6) ? mark("region code", code) : p.regionName)
  }
  if (chance(alone === p.id ? 0.3 : hints.length ? 0.3 : 1)) {
    const other = COUNTRY_SHORT[p.country]
    hints.push(other && chance(0.6) ? mark("country short name", pick(other)) : chance(0.15) ? mark("country code", p.country) : COUNTRY.of(p.country)!)
  }

  if (chance(0.05)) name = mark("extra words", pick([`city of ${name}`, `${name} city`, `in ${name}`, `${name} area`, `downtown ${name}`]))
  if (chance(0.05)) {
    const code = String(Math.floor(10000 + next() * 89999))
    name = mark("postcode", chance(0.6) ? `${code} ${name}` : `${name} ${code}`)
  }
  const parts = [name, ...hints]
  if (hints.length && chance(0.07)) mark("reversed", (parts.reverse(), ""))
  const separator = hints.length && chance(0.5) ? mark("separators", pick([" ", ",", " , ", "  ", " - ", "/", ";", ",,", "\t", " | "])) : ", "
  let query = parts.join(separator)

  if (chance(0.15)) query = mark("spacing", query.replace(/ /g, () => (chance(0.4) ? "  " : " ")).replace(/^|$/g, () => pick(["", " ", "  "])))
  if (chance(0.08)) query = mark("stray punctuation", pick([`${query},`, `${query}.`, `"${query}"`, `(${query})`, `${query} ?`, `- ${query}`, `📍${query}`]))
  const style = next()
  if (style < 0.5) query = mark("lowercase", query.toLowerCase())
  else if (style < 0.6) query = mark("uppercase", query.toUpperCase())

  // Without a hint, the text has to point at this place or at nothing else we know of.
  const owner = claimant.get(fold(query))
  if (!hints.length && (alone !== p.id || (owner !== undefined && owner !== p.id))) return
  return did.length ? { query, did } : undefined
}

const lines: string[] = []
while (lines.length < +rows) {
  const p = randomPlace()
  const made = messy(p)
  if (made) lines.push(JSON.stringify({ ...made, id: p.id, lat: p.lat, lng: p.lng }))
}
writeFileSync(out, lines.join("\n") + "\n")
console.log(out, lines.length)
