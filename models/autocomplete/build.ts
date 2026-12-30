// node models/autocomplete/build.ts [out=dist/cities.bin] [sights=models/landmarks/dist]
// Writes the countries of the world's large cities by name, and a sibling suggest.bin for autocomplete.
//
// Every city of 100,000 people or more in cities500, by its main name only. The largest one with a name has it, and one in another country shares it
// if it has at least a third as many people.
import { spawn } from "node:child_process"
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { createInterface } from "node:readline"
import { openPack } from "../countries/engine/index.ts"
import { withRegions } from "../countries/names/asia.ts"
import { openSights, type Sight } from "../landmarks/index.ts"
import { plain } from "../../packages/core/src/spelling.ts"
import { encodeSuggestRank, foldSuggest, suggestKinds } from "./index.ts"

const out = process.argv.find((a) => a.startsWith("out="))?.slice(4) ?? "dist/cities.bin"
const sights = process.argv.find((a) => a.startsWith("sights="))?.slice(7) ?? "models/landmarks/dist"
type Entry = {
  name: string
  country: string
  region?: string | null
  kind: (typeof suggestKinds)[number]
  lat: number
  lng: number
  size: number
  capital?: boolean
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
  if (people < 500_000) return native.slice(0, 1)
  const selected = native.slice(0, people >= 1_000_000 ? 7 : 2)
  // Translated airports and museums otherwise outrank their missing city.
  // Keep both Han spellings where they differ (e.g. 三藩市 and 旧金山).
  selected.push(...alternatives.filter(name => /^\p{sc=Han}+$/u.test(name)).slice(0, 2))
  const kana = alternatives.find(name => /\p{sc=Katakana}/u.test(name))
  if (kana) selected.push(kana)
  if (people >= 5_000_000) {
    for (const script of [/\p{sc=Cyrillic}/u, /\p{sc=Arabic}/u, /\p{sc=Hangul}/u]) {
      const name = alternatives.find((name) => script.test(name))
      if (name) selected.push(name)
    }
  }
  return selected
}

const rows = (name: string) => readFileSync(`datasets/geonames/${name}.txt`, "utf8").trimEnd().split("\n").filter((l) => !l.startsWith("#")).map((l) => l.split("\t"))
const admin = rows("admin1CodesASCII")
const regions = new Map(admin.map(([id, name]) => [id, name]))
const towns: Entry[] = []
const areas = new Map<string, number>()
const by = new Map<string, { country: string; people: number }[]>()
for (const line of readFileSync("datasets/geonames/cities500.txt", "utf8").trimEnd().split("\n")) {
  const c = line.split("\t")
  if (!(+c[14] > 0)) continue
  const country = c[8], id = `${country}.${c[10]}`, people = +c[14], region = regions.get(id)
  const town: Entry = { country, name: c[1], region, kind: "town", lat: +c[4], lng: +c[5], size: Math.log10(people) }
  if (people >= 15000 || c[7] === "PPLC" || c[7] === "PPLA") {
    if (c[7] === "PPLC") town.size += 0.25
    if (c[7] === "PPLC" || c[7] === "PPLA") town.capital = true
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

const capitals = towns.filter((t) => t.capital)
const others = towns.filter((t) => !t.capital).sort((a, b) => b.size - a.size)
const places = [...capitals, ...others.slice(0, Math.max(0, 24600 - capitals.length))]
const sightAliases: Record<string, string[]> = {
  "John F. Kennedy International Airport": ["JFK", "Kennedy Airport"],
  "Los Angeles International Airport": ["LAX"], "London Heathrow Airport": ["LHR", "Heathrow"],
  "Paris-Charles de Gaulle Airport": ["CDG", "Charles de Gaulle"],
  "Tokyo International Airport": ["HND", "Haneda Airport"],
  "Singapore Changi Airport": ["SIN", "Changi"], "Dubai International Airport": ["DXB"],
  "Notre-Dame de Paris": ["Notre Dame"],
  "Eiffel Tower": ["Tour Eiffel", "エッフェル塔", "埃菲尔铁塔", "برج إيفل"],
  "Statue of Liberty": ["Statue de la Liberté", "自由の女神", "自由女神像"],
  "Mount Fuji": ["富士山", "Fujisan"], "Taj Mahal": ["ताज महल", "تاج محل"],
  "Colosseum": ["Colosseo", "Coliseum"], "Museo del Prado": ["Prado Museum"],
}
const featured: (Entry & { feature: Sight["kind"] })[] = []
for (const dir of [sights, join(sights, "apart")]) {
  for (const file of readdirSync(dir).filter((name) => /^[A-Z]{2}\.bin$/.test(name)).sort()) {
    const source = openSights(readFileSync(join(dir, file)), plain)
    for (const { name, lat, lng, views, kind } of source.nearby(0, 0, { radiusMeters: 21e6, limit: Infinity })) {
      if (/\b(heliport|helipad|airstrip|airfield|aerodrome)\b/i.test(name) || (views < 17 && /\bairport\b/i.test(name))) continue
      featured.push({ country: file.slice(0, 2), name, kind: "sight", feature: kind, lat, lng, size: views * Math.log10(2) })
    }
  }
}
const landmarks = featured.sort((a, b) => b.size - a.size).slice(0, 6500)
const prefixStrip = /^(?:the |mount |mt |lake |saint |st |(?:statue|palace|cathedral|university|national park|castle|cave|church|basilica|temple|mosque|palazzo|chateau|schloss|royal palace) of |museo del |national park )/
for (const p of landmarks) {
  p.aliases = [...(sightAliases[p.name] ?? [])]
  if (p.country === "ES" && p.name === "Basilica and Expiatory Church of the Holy Family") {
    p.aliases.push(p.name)
    p.name = "Sagrada Família"
  }
  const key = foldSuggest(p.name)
  const short = key.replace(prefixStrip, "")
  if (short !== key) p.aliases.push(short)
}
places.push(...landmarks)

// Sight packs keep only fingerprints of translations. Join the most viewed
// landmarks back to GeoNames by spelling and tight spatial proximity. The same
// streaming pass supplies centres for regions with no populated place in cities500.
const adminById = new Map(admin.map(([id, name, , geo]) => [geo, { id, name }]))
const topLandmarks = landmarks.slice(0, 5750)
const byKey = new Map<string, number[]>()
const grid = new Map<string, number[]>()
const genericWords = /^(?:the|and|for|with|from|park|hall|city|new|old|west|east|north|south|saint|mount|lake|national|international|airport|museum|university|palace|temple|church|bridge|tower|square|station|center|centre|building|street|island|mountain|river|castle|cathedral|mosque|stadium|arena|memorial|monument|garden|gardens|house|hotel|plaza|royal|grand|great|central)$/
const landmarkKeys = topLandmarks.map((p) => foldSuggest(p.name))
const distinctive = (key: string) => new Set(key.split(" ").filter(w => w.length >= 4 && !genericWords.test(w)))
const landmarkWords = landmarkKeys.map(distinctive)
function equivalent(a: Set<string>, b: Set<string>) {
  const shared = a.intersection(b).size
  return shared >= 2 && shared / (a.size + b.size - shared) >= 0.75
}
function compatible(feature: Sight["kind"], fc: string, code: string) {
  if (feature === "nature") return /^[HTVL]$/.test(fc)
  if (feature === "town") return fc === "P"
  if (feature === "area") return fc === "A" || fc === "L"
  const stop = /^(?:AIR|RST|BUST|MTRO|STNB|PRT)/.test(code)
  return feature === "stop" ? stop : fc === "S" && !stop
}
const addKey = (k: string, idx: number) => {
  if (k.length < 2 || genericWords.test(k)) return
  let list = byKey.get(k)
  if (!list) byKey.set(k, list = [])
  list.push(idx)
}
for (let i = 0; i < topLandmarks.length; i++) {
  const p = topLandmarks[i], key = landmarkKeys[i]
  addKey(key, i)
  const short = key.replace(prefixStrip, "")
  if (short !== key && landmarkWords[i].size) addKey(short, i)
  const gk = `${Math.round(p.lat * 20)},${Math.round(p.lng * 20)}`
  let cell = grid.get(gk)
  if (!cell) grid.set(gk, cell = [])
  cell.push(i)
}
type Match = { names: string[]; score: number }
const matches = new Map<number, Match>()
const broadCode = /^(?:SEA|OCN|CONT|MTS|RNG|ISLS|RGN|GULF|STRT|PEN|LK|ISL|STM|FLLS|VLC|VAL|PLN|PLAT|DSRT|BAY|BAYS|CHN|GLCR|CNYN|CAPE|HDLD|R)$/
const unzip = spawn("unzip", ["-p", "datasets/geonames-all/allCountries.zip", "allCountries.txt"])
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
  if (!line.includes(",")) return
  const [, name, ascii, others, latRaw, lngRaw, fc, fcode] = line.split("\t")
  if (!others || (fc === "P" && fcode !== "PPLQ" && fcode !== "PPLX")) return
  const names = [name, ascii, ...others.split(",")]
  if (names.length < 3) return
  const lat = +latRaw, lng = +lngRaw
  const broad = fc === "L" || broadCode.test(fcode)
  const isAdmin = fc === "A" || fc === "P"
  // A translation must identify the same feature on its own. Combining words
  // across spellings can manufacture a match that no individual name supports.
  const keys = names.map(foldSuggest)
  function consider(idx: number, quality: number, dist: number) {
    const score = quality + Math.log2(names.length) - dist * 2
    if (score > (matches.get(idx)?.score ?? -Infinity)) matches.set(idx, { names, score })
  }
  for (const key of keys) {
    const candidates = byKey.get(key)
    if (!candidates) continue
    for (const idx of candidates) {
      const p = topLandmarks[idx]
      const dist = Math.abs(lat - p.lat) + Math.abs(lng - p.lng)
      const full = key === landmarkKeys[idx]
      if (!full && !compatible(p.feature, fc, fcode)) continue
      if (dist > (broad ? 25 : isAdmin ? 3 : 0.35)) continue
      consider(idx, full ? 40 : 20, dist)
    }
  }
  const gy = Math.round(lat * 20), gx = Math.round(lng * 20)
  let words: Set<string>[] | undefined
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cell = grid.get(`${gy + dy},${gx + dx}`)
      if (!cell) continue
      for (const idx of cell) {
        const p = topLandmarks[idx]
        const dist = Math.abs(lat - p.lat) + Math.abs(lng - p.lng)
        if (dist > 0.008 || landmarkWords[idx].size < 2 || !compatible(p.feature, fc, fcode)) continue
        words ??= keys.map(distinctive)
        if (words.some(w => equivalent(landmarkWords[idx], w))) consider(idx, 0, dist)
      }
    }
  }
})
if (await finished !== 0) throw Error("Could not read GeoNames allCountries.zip")
if (adminById.size) throw Error(`Missing GeoNames regions: ${[...adminById.keys()].join(", ")}`)

const nonLatinScripts = [
  /\p{sc=Han}/u, /\p{sc=Cyrillic}/u, /\p{sc=Arabic}/u, /\p{sc=Hangul}/u,
  /[\p{sc=Katakana}\p{sc=Hiragana}]/u, /\p{sc=Devanagari}/u, /\p{sc=Greek}/u,
  /\p{sc=Hebrew}/u, /\p{sc=Thai}/u, /\p{sc=Bengali}/u, /\p{sc=Tamil}/u,
]
const pureRussian = /^[а-яё\s\-']+$/i
const ukrainian = /^[а-яёіїєґ\s\-']+$/i
const persianMark = /[پچژگکی]/
const pureNonLatin = (s: string) => !/[a-zA-Z]/.test(s) && !/^\d/.test(s) && !/[()]/.test(s) && s.length >= 2 && s.length <= 60
const cleanLatin = (s: string) => /^[\p{sc=Latin}\p{M}\s\-''’.&]+$/u.test(s) && /\p{Lu}/u.test(s) && !/^[A-Z]{2,4}$/.test(s) && !/[()]/.test(s) && s.length >= 3 && s.length <= 55
const majorGeoHead = /\b(?:Casa|Castel|Château|Chateau|Cataratas|Chutes|Estadio|Estrecho|Estreito|Détroit|Detroit|Fontaine|Fontana|Foresta|Floresta|Forêt|Foret|Golfe|Golfo|Île|Ile|Isla|Ilha|Isola|Insel|Instituto|Lago|Lac|Maison|Mar|Mer|Mont|Monte|Museo|Musée|Museu|Museum|Palacio|Palais|Palazzo|Palácio|Parque|Parc|Piazza|Place|Plaza|Pont|Ponte|Puente|Brücke|Río|Rio|Schloss|Stadion|Statue|Estatua|Estátua|Tempio|Temple|Templo|Torre|Tour|Universidad|Université|Università|Universidade|Universität|Wald|Selva|Aeropuerto|Aeroporto|Aéroport|Flughafen|Bandar|Đài|Đỉnh|Kawah|Sungai|Capo|Cabo)\b/u
const majorAccent = /[éèêàáíóúñçüöäößãõłśźżşğıđươă]/i

let translated = 0
for (let i = 0; i < topLandmarks.length; i++) {
  const chosen = matches.get(i)
  if (!chosen) continue
  translated++
  const p = topLandmarks[i], mainKey = landmarkKeys[i], names = chosen.names
  const local = scripts.get(p.country)
  const orderedScripts = local ? [local, ...nonLatinScripts.filter((sc) => sc !== local)] : nonLatinScripts
  const seen = new Set<string>([mainKey])
  for (let si = 0; si < orderedScripts.length; si++) {
    const sc = orderedScripts[si]
    const cap = i < 1800 ? (si < 3 ? 6 : si < 5 ? 3 : 2) : (si < 5 ? 2 : 1)
    let cands = names.filter((n) => sc.test(n) && pureNonLatin(n))
    if (sc === nonLatinScripts[1]) {
      cands = cands.sort((x, y) => (pureRussian.test(y) ? 2 : ukrainian.test(y) ? 1 : 0) - (pureRussian.test(x) ? 2 : ukrainian.test(x) ? 1 : 0) || x.length - y.length)
    } else if (sc === nonLatinScripts[2]) {
      // Interleave Arabic and Persian spellings so neither crowds out the other.
      const fa = cands.filter((n) => persianMark.test(n)).sort((x, y) => x.length - y.length)
      const ar = cands.filter((n) => !persianMark.test(n)).sort((x, y) => x.length - y.length)
      cands = []
      for (let j = 0; j < Math.max(ar.length, fa.length); j++) {
        if (ar[j]) cands.push(ar[j])
        if (fa[j]) cands.push(fa[j])
      }
    }
    let kept = 0
    for (const raw of cands) {
      const k = foldSuggest(raw)
      if (!k || k.length < 2 || seen.has(k)) continue
      seen.add(k)
      p.aliases!.push(raw)
      if (++kept >= cap) break
    }
  }
  const latCap = i < 1500 ? 10 : i < 3000 ? 5 : 2
  const latCands = names.filter(cleanLatin).sort((x, y) => {
    const sx = (majorGeoHead.test(x) ? 4 : 0) + (majorAccent.test(x) ? 2 : 0) + (x.length <= 18 ? 1 : 0)
    const sy = (majorGeoHead.test(y) ? 4 : 0) + (majorAccent.test(y) ? 2 : 0) + (y.length <= 18 ? 1 : 0)
    return sy - sx || x.length - y.length
  })
  const latPrefixes = new Set<string>(mainKey.length > 5 ? [mainKey.slice(0, 5)] : [])
  let keptLat = 0
  for (const raw of latCands) {
    const k = foldSuggest(raw)
    if (!k || k.length < 3 || seen.has(k)) continue
    const pref = k.slice(0, 10)
    if (latPrefixes.has(pref) || mainKey.startsWith(k) || (mainKey.length > 5 && k.startsWith(mainKey.slice(0, 5)))) continue
    latPrefixes.add(pref)
    seen.add(k)
    p.aliases!.push(raw)
    if (++keptLat >= latCap) break
  }
  if (names[0] && names[0] !== p.name && !seen.has(foldSuggest(names[0]))) p.aliases!.push(names[0])
}
console.log(`Translated ${translated} landmarks`)
const byCountry = Map.groupBy(places, (p) => p.country)
for (const row of rows("countryInfo")) {
  const [country, iso3, , , name, , , population] = row
  const languagesSpoken = row[15]
  if (country === "CS" || country === "AN") continue
  const bytes = Uint8Array.from(readFileSync(`models/countries/dist/${country}.bin`)).buffer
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
const canonicalSights = new Set(landmarks.map(p => foldSuggest(p.name)))
const other = main.flatMap(({ key, p }, id) =>
  [...new Set(p.aliases?.map(foldSuggest))].filter((a) => a && a !== key && (p.kind !== "sight" || !canonicalSights.has(a))).map((key) => ({ key, id }))
).sort(compare)
const homeCounts = new Map<string, number>()
for (const { p } of main) {
  const home = p.country + (p.region ?? "")
  homeCounts.set(home, (homeCounts.get(home) ?? 0) + 1)
}
const homes = new Map<string, number>(
  [...homeCounts].sort((a, b) => b[1] - a[1]).map(([home], i) => [home, i])
)
const count = main.length
const data = Buffer.alloc(12 + 8 * count + 2 * other.length)
data.write("SUG2")
data.writeUInt32LE(count, 4)
data.writeUInt32LE(other.length, 8)
const origins = new Map<string, [number, number]>()
const zigzag = (v: number) => v < 0 ? -2 * v - 1 : 2 * v
main.forEach(({ p }, i) => {
  const home = p.country + (p.region ?? "")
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
  data[12 + 6 * count + i] = encodeSuggestRank(p.kind, p.size)
})
if (homes.size > 65536 || count > 65536) throw Error("suggest.bin column overflow")
other.forEach(({ id }, i) => data.writeUInt16LE(id, 12 + 8 * count + 2 * i))
const text = [...homes.keys()].join("\n") + "\0" + main.map(({ p }) => p.name).join("\n") + "\0" + other.map(({ key }) => key).join("\n")
const dest = process.argv.find((a) => a.startsWith("suggest="))?.slice(8) ?? join(dirname(out), "suggest.bin")
writeFileSync(dest, Buffer.concat([data, Buffer.from(text)]))
console.log(`suggest: ${count} places, ${count + other.length} keys`, Object.fromEntries(suggestKinds.map((k) => [k, places.filter((p) => p.kind === k).length])))
