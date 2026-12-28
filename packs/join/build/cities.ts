// node packs/join/build/cities.ts [out=packs/join/dist/cities.bin] [sights=packs/sights/dist]
// Writes the countries of the world's large cities by name, and a sibling suggest.bin for autocomplete.
//
// Every city of 100,000 people or more in cities500, by its main name only. The largest one with a name has it, and one in another country shares it
// if it has at least a third as many people.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { openPack } from "../../engine/index.ts"
import { withRegions } from "../../names/asia.ts"
import { openSights } from "../../sights/index.ts"
import { plain, SUGGEST_KINDS } from "../marks.ts"

const out = process.argv.find((a) => a.startsWith("out="))?.slice(4) ?? "packs/join/dist/cities.bin"
const sights = process.argv.find((a) => a.startsWith("sights="))?.slice(7) ?? "packs/sights/dist"
type Entry = {
  name: string
  country: string
  region?: string | null
  kind: (typeof SUGGEST_KINDS)[number]
  lat: number
  lng: number
  size: number
  aliases?: string[]
}
const aliases: Record<string, string[]> = {
  "2867714": ["München", "Muenchen"], "1850147": ["東京", "Tokio"], "5128581": ["NYC", "New York"],
  "1816670": ["北京", "Peking"], "2988507": ["パリ"], "5391959": ["SF"], "2643743": ["Londres"],
  "281184": ["ירושלים"], "293397": ["תל אביב"], "1277333": ["ಬೆಂಗಳೂರು"], "1264527": ["சென்னை"],
  "1796236": ["上海"], "1835848": ["서울"], "524901": ["Москва"], "1609350": ["กรุงเทพมหานคร"],
}
// GeoNames mixes local names with translations and transliterations. Keep a local
// spelling first, then a small set of translations for the largest cities.
const scripts = new Map<string, RegExp>()
for (const [countries, script] of [
  ["CN TW HK MO", /\p{sc=Han}/u], ["JP", /[\p{sc=Han}\p{sc=Katakana}\p{sc=Hiragana}]/u],
  ["KR KP", /\p{sc=Hangul}/u], ["RU UA BY BG RS MK KZ KG MN TJ", /\p{sc=Cyrillic}/u],
  ["AE AF BH DZ EG IQ IR JO KW LB LY MA MR OM PK PS QA SA SD SY TN YE", /\p{sc=Arabic}/u],
  ["IN NP", /\p{sc=Devanagari}/u], ["GR CY", /\p{sc=Greek}/u], ["IL", /\p{sc=Hebrew}/u],
  ["TH", /\p{sc=Thai}/u], ["BD", /\p{sc=Bengali}/u], ["GE", /\p{sc=Georgian}/u],
  ["AM", /\p{sc=Armenian}/u], ["MM", /\p{sc=Myanmar}/u], ["ET", /\p{sc=Ethiopic}/u],
  ["KH", /\p{sc=Khmer}/u], ["LA", /\p{sc=Lao}/u], ["LK", /\p{sc=Sinhala}/u],
] as const) for (const country of countries.split(" ")) scripts.set(country, script)

function alternateNames(country: string, names: string, people: number) {
  const local = scripts.get(country)
  const alternatives = names.split(",")
  // The first spelling can be historical (e.g. 宝安 before 深圳 for Shenzhen).
  const native = local ? alternatives.filter((name) => local.test(name)) : []
  if (people < 1_000_000) return native.slice(0, 1)
  if (people >= 5_000_000) {
    for (const script of [/\p{sc=Han}/u, /\p{sc=Cyrillic}/u, /\p{sc=Arabic}/u, /\p{sc=Hangul}/u]) {
      const name = alternatives.find((name) => script.test(name))
      if (name) native.push(name)
    }
  }
  return native
}

const rows = (name: string) => readFileSync(`data/geonames/${name}.txt`, "utf8").trimEnd().split("\n").filter((l) => !l.startsWith("#")).map((l) => l.split("\t"))
const regions = new Map(rows("admin1CodesASCII").map(([id, name]) => [id, name]))
const towns: Entry[] = []
const areas = new Map<string, { people: number; largest: Entry }>()
const by = new Map<string, { country: string; people: number }[]>()
for (const line of readFileSync("data/geonames/cities500.txt", "utf8").trimEnd().split("\n")) {
  const c = line.split("\t")
  // PPLX is part of a city, and often carries the population of the whole.
  if (c[7] === "PPLX" || !(+c[14] > 0)) continue
  const country = c[8], id = `${country}.${c[10]}`, people = +c[14], region = regions.get(id)
  const town: Entry = { country, name: c[1], region, kind: "town", lat: +c[4], lng: +c[5], size: Math.log10(people) }
  if (region) {
    const area = areas.get(id) ?? { people: 0, largest: town }
    area.people += people
    if (town.size > area.largest.size) area.largest = town
    areas.set(id, area)
  }
  const capital = c[7] === "PPLC" || c[7] === "PPLA"
  if (people >= 50000 || capital) {
    town.aliases = [c[2], ...(aliases[c[0]] ?? []), ...alternateNames(country, c[3], people)]
    towns.push(town)
  }
  if (people < 30000) continue
  for (const name of new Set([plain(c[1]), plain(c[2])])) if (name && !name.includes(",")) by.set(name, [...(by.get(name) ?? []), { country: c[8], people: +c[14] }])
}
const lists = new Map<string, string[]>()
for (const [name, homes] of by) {
  homes.sort((a, b) => b.people - a.people)
  if (homes[0].people < 100000) continue
  for (const country of new Set(homes.filter((h) => h.people * 3 >= homes[0].people).map((h) => h.country))) lists.set(country, [...(lists.get(country) ?? []), name])
}
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, [...lists].map(([country, names]) => `${country} ${names.sort().join(",")}`).join("\n"))
console.log(`${by.size} names, ${[...lists.values()].reduce((s, l) => s + l.length, 0)} kept`)

const places = towns.sort((a, b) => b.size - a.size)
const featured: Entry[] = []
for (const dir of [sights, join(sights, "apart")]) {
  for (const file of readdirSync(dir).filter((name) => /^[A-Z]{2}\.bin$/.test(name)).sort()) {
    // A full-globe scan reuses the sights decoder without building its name index.
    const source = openSights(readFileSync(join(dir, file)), plain)
    for (const { name, lat, lng, views } of source.nearby(0, 0, { radiusMeters: 21e6, limit: Infinity })) {
      featured.push({ country: file.slice(0, 2), name, kind: "sight", lat, lng, size: views * Math.log10(2) })
    }
  }
}
places.push(...featured.sort((a, b) => b.size - a.size).slice(0, 8000))

// GeoNames' admin1 list has no coordinates. Prefer each pack's own centre, falling back to its largest town.
for (const { people, largest } of [...areas.values()].sort((a, b) => b.people - a.people).slice(0, 2000)) {
  const aliases = plain(largest.name) === plain(largest.region!) ? largest.aliases : undefined
  places.push({ country: largest.country, name: largest.region!, aliases, kind: "area", lat: largest.lat, lng: largest.lng, size: Math.log10(people) })
}
const byCountry = Map.groupBy(places, (p) => p.country)
for (const [country, iso3, , , name, , , population] of rows("countryInfo")) {
  if (country === "CS" || country === "AN") continue
  const bytes = Uint8Array.from(readFileSync(`packs/dist/${country}.bin`)).buffer
  const pack = withRegions(bytes, openPack(bytes))
  const found = pack.find(name)
  const { lat, lng } = found.find((f) => f.kind === "area" && !f.region && f.covered > 0.99) ?? found[0]
  places.push({ country, name, kind: "country", lat, lng, size: Math.log10(Math.max(1, +population)), aliases: country === "GB" ? [iso3, "UK"] : [iso3] })
  for (const p of byCountry.get(country) ?? []) {
    if (p.kind === "sight") p.region = pack.regionAt(p.lat, p.lng)
    if (p.kind === "area") {
      const match = pack.suggest(p.name, 5, { kinds: ["area"] }).find((f) => !f.region && plain(f.name) === plain(p.name))
      if (match) { p.lat = match.lat; p.lng = match.lng }
    }
  }
}

const entries = places.flatMap((place) => {
  const main = plain(place.name)
  const keys = new Set([main, ...(place.aliases ?? []).map(plain)])
  return [...keys].filter(Boolean).map((key) => ({ key, place, display: key === main ? place.name : key + "\t" + place.name }))
}).sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : b.place.size - a.place.size)

// Separate columns compress better than interleaved records. Keep six bits for log10 importance.
const homes = new Map<string, number>()
const count = entries.length
const data = Buffer.alloc(4 + 7 * count)
data.writeUInt32LE(count)
entries.forEach(({ place: p }, i) => {
  const home = p.country + (p.region ?? "")
  if (!homes.has(home)) homes.set(home, homes.size)
  data.writeUInt16LE(homes.get(home)!, 4 + 2 * i)
  data.writeUInt16LE(Math.round((p.lat + 90) * 200), 4 + 2 * (count + i))
  data.writeUInt16LE(Math.round((p.lng + 180) * 150), 4 + 2 * (2 * count + i))
  data[4 + 6 * count + i] = (SUGGEST_KINDS.indexOf(p.kind) << 6) | Math.round(p.size * 6)
})
const text = [...homes.keys()].join("\n") + "\0" + entries.map((e) => e.display).join("\n")
writeFileSync(join(dirname(out), "suggest.bin"), Buffer.concat([data, Buffer.from(text)]))
console.log(`suggest: ${places.length} places, ${entries.length} keys`)
