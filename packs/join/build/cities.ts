// node packs/join/build/cities.ts [out=packs/join/dist/cities.bin] [sights=packs/sights/dist]
// Writes the countries of the world's large cities by name, and a sibling suggest.bin for autocomplete.
//
// Every city of 100,000 people or more in cities500, by its main name only. The largest one with a name has it, and one in another country shares it
// if it has at least a third as many people.
import { spawn } from "node:child_process"
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { createInterface } from "node:readline"
import { openPack } from "../../engine/index.ts"
import { withRegions } from "../../names/asia.ts"
import { openSights } from "../../sights/index.ts"
import { plain } from "../marks.ts"
import { foldSuggest, suggestKinds } from "../suggest-engine.ts"

const out = process.argv.find((a) => a.startsWith("out="))?.slice(4) ?? "packs/join/dist/cities.bin"
const sights = process.argv.find((a) => a.startsWith("sights="))?.slice(7) ?? "packs/sights/dist"
type Entry = {
  name: string
  country: string
  region?: string | null
  kind: (typeof suggestKinds)[number]
  lat: number
  lng: number
  size: number
  aliases?: string[]
}
const aliases: Record<string, string[]> = {
  "3067696": ["Praha"], "2925533": ["Frankfurt"], "2861650": ["Nürnberg"], "2660646": ["Genève"],
  "2618425": ["København"], "2800866": ["Bruxelles", "Brussel"], "2803138": ["Antwerpen"],
  "3169070": ["Roma"], "3173435": ["Milano"], "3172394": ["Napoli"], "3165524": ["Torino"],
  "2267057": ["Lisboa"], "683506": ["București"], "2747373": ["Den Haag"], "792680": ["Beograd"],
  "1275339": ["Bombay", "मुंबई"], "1275004": ["Calcutta", "কলকাতা"], "1566083": ["Saigon"],
  "1819729": ["香港"], "1809858": ["广州", "廣州"], "498817": ["Санкт-Петербург", "St Petersburg"],
  "5368361": ["LA"], "4140963": ["DC", "Washington DC"], "3530597": ["CDMX", "Ciudad de México"],
  "2886242": ["Cologne"], "3176959": ["Firenze"], "2761369": ["Wien"], "756135": ["Warszawa"],
  "703448": ["Київ", "Kiev"], "264371": ["Αθήνα"], "360630": ["القاهرة"], "1795565": ["深圳"],
  "2867714": ["München", "Muenchen"], "1850147": ["東京", "Tokio"], "5128581": ["NYC", "New York"],
  "1816670": ["北京", "Peking"], "2988507": ["パリ"], "5391959": ["SF"], "2643743": ["Londres"],
  "281184": ["ירושלים"], "293397": ["תל אביב"], "1277333": ["ಬೆಂಗಳೂರು", "Bangalore"], "1264527": ["சென்னை"],
  "1796236": ["上海"], "1835848": ["서울"], "524901": ["Москва", "Moskva"], "1609350": ["กรุงเทพมหานคร"],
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
  if (people < 1_000_000) return native.slice(0, people >= 500_000 ? 2 : 1)
  if (people >= 5_000_000) {
    for (const script of [/\p{sc=Han}/u, /\p{sc=Cyrillic}/u, /\p{sc=Arabic}/u, /\p{sc=Hangul}/u]) {
      const name = alternatives.find((name) => script.test(name))
      if (name) native.push(name)
    }
  }
  return native.slice(0, 7)
}

const rows = (name: string) => readFileSync(`data/geonames/${name}.txt`, "utf8").trimEnd().split("\n").filter((l) => !l.startsWith("#")).map((l) => l.split("\t"))
const admin = rows("admin1CodesASCII")
const regions = new Map(admin.map(([id, name]) => [id, name]))
const towns: Entry[] = []
const areas = new Map<string, number>()
const by = new Map<string, { country: string; people: number }[]>()
for (const line of readFileSync("data/geonames/cities500.txt", "utf8").trimEnd().split("\n")) {
  const c = line.split("\t")
  if (!(+c[14] > 0)) continue
  const country = c[8], id = `${country}.${c[10]}`, people = +c[14], region = regions.get(id)
  const town: Entry = { country, name: c[1], region, kind: "town", lat: +c[4], lng: +c[5], size: Math.log10(people) }
  if (people >= 15000 || c[7] === "PPLC" || c[7] === "PPLA") {
    if (c[7] === "PPLC") town.size += 0.25
    town.aliases = [c[2], ...(aliases[c[0]] ?? []), ...alternateNames(country, c[3], people)]
    towns.push(town)
  }
  // Districts such as Shibuya are searchable, but never feed the city router.
  if (c[7] === "PPLX") continue
  if (region) areas.set(id, (areas.get(id) ?? 0) + people)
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

const places = towns.sort((a, b) => b.size - a.size).slice(0, 30000)
const sightAliases: Record<string, string[]> = {
  "John F. Kennedy International Airport": ["JFK", "Kennedy Airport"],
  "Los Angeles International Airport": ["LAX"], "London Heathrow Airport": ["LHR", "Heathrow"],
  "Paris-Charles de Gaulle Airport": ["CDG", "Charles de Gaulle"],
  "Tokyo International Airport": ["HND", "Haneda Airport"],
  "Singapore Changi Airport": ["SIN", "Changi"], "Dubai International Airport": ["DXB"],
  "Golden Gate Bridge": ["Golden Gate"], "Notre-Dame de Paris": ["Notre Dame"],
  "Eiffel Tower": ["Tour Eiffel", "エッフェル塔", "埃菲尔铁塔", "برج إيفل"],
  "Statue of Liberty": ["Statue de la Liberté", "自由の女神", "自由女神像"],
  "Mount Fuji": ["富士山", "Fujisan"], "Taj Mahal": ["ताज महल", "تاج محل"],
  "Colosseum": ["Colosseo", "Coliseum"], "Museo del Prado": ["Prado Museum"],
}
const featured: Entry[] = []
for (const dir of [sights, join(sights, "apart")]) {
  for (const file of readdirSync(dir).filter((name) => /^[A-Z]{2}\.bin$/.test(name)).sort()) {
    const source = openSights(readFileSync(join(dir, file)), plain)
    for (const { name, lat, lng, views } of source.nearby(0, 0, { radiusMeters: 21e6, limit: Infinity })) {
      if (/\b(heliport|helipad|airstrip|airfield|aerodrome)\b/i.test(name) || (views < 17 && /\bairport\b/i.test(name))) continue
      featured.push({ country: file.slice(0, 2), name, kind: "sight", lat, lng, size: views * Math.log10(2) })
    }
  }
}
const landmarks = featured.sort((a, b) => b.size - a.size).slice(0, 18000)
for (const p of landmarks) {
  p.aliases = [...(sightAliases[p.name] ?? [])]
  if (p.country === "ES" && p.name === "Basilica and Expiatory Church of the Holy Family") {
    p.aliases.push(p.name)
    p.name = "Sagrada Família"
  }
  const key = foldSuggest(p.name)
  const short = key.replace(/^(?:the |mount |mt |lake |saint |st |(?:statue|palace|cathedral|university|national park) of |museo del |national park )/, "")
  if (short !== key) p.aliases.push(short)
}
places.push(...landmarks)

// Sight packs keep only fingerprints of translations. Join the most viewed
// landmarks back to GeoNames by spelling and location. The same streaming
// pass supplies centres for regions with no populated place in cities500.
const adminById = new Map(admin.map(([id, name, , geo]) => [geo, { id, name }]))
const translations = new Map<Entry, string[]>()
const famous = Map.groupBy(landmarks.slice(0, 1800), (p) => foldSuggest(p.name))
const unzip = spawn("unzip", ["-p", "data/geonames-all/allCountries.zip", "allCountries.txt"])
const finished = new Promise<number | null>((resolve, reject) => unzip.on("close", resolve).on("error", reject))
createInterface({ input: unzip.stdout }).on("line", (line) => {
  const geo = line.slice(0, line.indexOf("\t"))
  const region = adminById.get(geo)
  if (region) {
    const c = line.split("\t")
    const { id, name } = region
    places.push({ name, country: id.slice(0, 2), kind: "area", lat: +c[4], lng: +c[5],
      size: Math.log10(+c[14] || areas.get(id) || 1) })
    adminById.delete(geo)
  }
  if (line.length < 130 || !line.includes(",") || /\t[PA]\t/.test(line)) return
  const [, name, ascii, others, lat, lng, , , country] = line.split("\t")
  const names = [name, ascii, ...others.split(",")]
  for (const spelling of names) {
    const candidates = famous.get(foldSuggest(spelling))
    if (!candidates) continue
    for (const p of candidates) {
      // The point for a sea or mountain range varies substantially by source.
      const broad = /\t(?:SEA|OCN|CONT|MTS|RNG|ISLS|RGN|GULF|STRT|PEN|LK|ISL|R)\t/.test(line)
      if (country && country !== p.country && !broad) continue
      if (Math.abs(+lat - p.lat) + Math.abs(+lng - p.lng) > (broad ? 12 : 0.3)) continue
      if (names.length > (translations.get(p)?.length ?? 0)) translations.set(p, names)
    }
  }
})
if (await finished !== 0) throw Error("Could not read GeoNames allCountries.zip")
if (adminById.size) throw Error(`Missing GeoNames regions: ${[...adminById.keys()].join(", ")}`)
const languages = [/\p{sc=Han}/u, /\p{sc=Arabic}/u, /\p{sc=Cyrillic}/u, /\p{sc=Hangul}/u, /[\p{sc=Katakana}\p{sc=Hiragana}]/u, /\p{sc=Devanagari}/u]
for (const [p, names] of translations) {
  const local = scripts.get(p.country)
  for (const script of local ? [local, ...languages] : languages) {
    const alias = names.find((n) => script.test(n))
    if (alias) p.aliases!.push(alias)
  }
  if (names[0] !== p.name) p.aliases!.push(names[0])
}
console.log(`Translated ${translations.size} landmarks`)
const byCountry = Map.groupBy(places, (p) => p.country)
for (const row of rows("countryInfo")) {
  const [country, iso3, , , name, , , population] = row
  const languagesSpoken = row[15]
  if (country === "CS" || country === "AN") continue
  const bytes = Uint8Array.from(readFileSync(`packs/dist/${country}.bin`)).buffer
  const pack = withRegions(bytes, openPack(bytes))
  const found = pack.find(name)
  const { lat, lng } = found.find((f) => f.kind === "area" && !f.region && f.covered > 0.99) ?? found[0]
  const aliases = [country, iso3]
  if (country === "GB") aliases.push("UK", "Britain")
  if (country === "AE") aliases.push("UAE")
  const language = languagesSpoken.split(",")[0]
  if (language && Intl.DisplayNames.supportedLocalesOf([language]).length) {
    aliases.push(new Intl.DisplayNames([language], { type: "region" }).of(country) ?? name)
  }
  places.push({ country, name, kind: "country", lat, lng, size: Math.log10(Math.max(1, +population)), aliases })
  for (const p of byCountry.get(country) ?? []) {
    if (p.kind === "sight") p.region = pack.regionAt(p.lat, p.lng)
    if (p.kind === "area") {
      const match = pack.suggest(p.name, 5, { kinds: ["area"] }).find((f) => !f.region && plain(f.name) === plain(p.name))
      if (match) { p.lat = match.lat; p.lng = match.lng }
    }
  }
}

// Lexical order makes the main names directly searchable. Keep the much
// smaller alias list independently sorted so only aliases need record IDs.
const compare = (a: { key: string }, b: { key: string }) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0
const main = places.map((p) => ({ key: foldSuggest(p.name), p })).sort(compare)
const other = main.flatMap(({ key, p }, id) =>
  [...new Set(p.aliases?.map(foldSuggest))].filter((a) => a && a !== key).map((key) => ({ key, id }))
).sort(compare)
const homes = new Map<string, number>()
const count = main.length
const data = Buffer.alloc(12 + 8 * count + 2 * other.length)
data.write("SUG2")
data.writeUInt32LE(count, 4)
data.writeUInt32LE(other.length, 8)
const origins = new Map<string, [number, number]>()
const zigzag = (v: number) => v < 0 ? -2 * v - 1 : 2 * v
main.forEach(({ p }, i) => {
  const home = p.country + (p.region ?? "")
  if (!homes.has(home)) homes.set(home, homes.size)
  // Coordinates cluster tightly around the first record with the same
  // region. Store absolute coordinates there, then small signed offsets.
  const step = p.kind === "sight" ? 500 : 100
  let y = Math.round((p.lat + 90) * step), x = Math.round((p.lng + 180) * step)
  const origin = origins.get(home)
  if (origin) {
    y = zigzag(y - Math.round(origin[0] * step))
    x = zigzag(x - Math.round(origin[1] * step))
  } else origins.set(home, [y / step, x / step])
  for (const [col, n] of [homes.get(home)!, y, x].entries()) {
    data[12 + 2 * col * count + i] = n
    data[12 + (2 * col + 1) * count + i] = n >> 8
  }
  data[12 + 7 * count + i] = (y >> 16) | ((x >> 16) << 4)
  data[12 + 6 * count + i] = (suggestKinds.indexOf(p.kind) << 6) | Math.round(p.size * 4)
})
if (homes.size > 65536 || count > 65536) throw Error("suggest.bin column overflow")
other.forEach(({ id }, i) => data.writeUInt16LE(id, 12 + 8 * count + 2 * i))
const text = [...homes.keys()].join("\n") + "\0" + main.map(({ p }) => p.name).join("\n") + "\0" + other.map(({ key }) => key).join("\n")
const dest = process.argv.find((a) => a.startsWith("suggest="))?.slice(8) ?? join(dirname(out), "suggest.bin")
writeFileSync(dest, Buffer.concat([data, Buffer.from(text)]))
console.log(`suggest: ${count} places, ${count + other.length} keys`, Object.fromEntries(suggestKinds.map((k) => [k, places.filter((p) => p.kind === k).length])))
