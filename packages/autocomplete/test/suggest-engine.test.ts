import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { brotliCompressSync, constants, gzipSync } from "node:zlib"
import { distanceKm } from "../../../evals/places.ts"
import { applyContextFilter, dedupeSuggestions, foldSuggest, guessCountryFromEnvironment, highlightMatch, openSuggestIndex, parseSuggestQuery, querySuggestIndex, suggestKinds, type SuggestCandidate, type SuggestIndex } from "../../../models/autocomplete/index.ts"
import type { SuggestOptions } from "../../core/src/types.d.ts"

const installed = "dist/suggest.bin"
const path = process.env.SUGGEST_DIR ? join(process.env.SUGGEST_DIR, "suggest.bin") : installed
const file = fileURLToPath(import.meta.url)
const bytes = (path: string) => Uint8Array.from(readFileSync(path)).buffer
let index: SuggestIndex

// The tuning benchmark exercises the global file without country packs.
export function suggest(raw: string, options: SuggestOptions = {}) {
  index ??= openSuggestIndex(bytes(path))
  const { country, countries, kinds, limit, bbox, near, radiusKm } = options
  return querySuggestIndex(index, parseSuggestQuery(raw), {
    countries: country ? new Set([country]) : countries && new Set(countries),
    kinds: kinds && new Set(kinds), limit, bbox, near, radiusKm,
  })
}

const groups: Record<string, string[][]> = {
  exact: [
    ["Nice", "Nice", "FR"], ["Laos", "Laos", "LA"], ["York", "York", "GB"],
    ["Man", "Manila", "PH"], ["Qui ", "Qui Nhon", "VN"], ["San Fr", "San Francisco", "US"],
    ["New Yo", "New York City", "US"], ["Tok", "Tokyo", "JP"], ["Par", "Paris", "FR"],
    ["NYC", "New York City", "US"], ["LA", "Los Angeles", "US"], ["SF", "San Francisco", "US"],
    ["DC", "Washington", "US"], ["CDMX", "Mexico City", "MX"], ["UK", "United Kingdom", "GB"],
    ["USA", "United States", "US"], ["UAE", "United Arab Emirates", "AE"],
  ],
  structured: [
    ["القاهرة، EG", "Cairo", "EG"], ["東京， JP", "Tokyo", "JP"],
    ["Springfield, IL", "Springfield", "US", "Illinois"], ["Springfield, I", "Springfield", "US", "Illinois"],
    ["Springfield, M", "Springfield", "US", "Massachusetts|Missouri"], ["Paris, TX", "Paris", "US", "Texas"],
    ["Cambridge, UK", "Cambridge", "GB", "England"], ["San Jose, CR", "San José", "CR", "San José"],
    ["London, ON", "London", "CA", "Ontario"], ["Shibuya, Tokyo", "Shibuya", "JP", "Tokyo"],
    ["Paris, Fran", "Paris", "FR"], ["Sydney, NSW", "Sydney", "AU"], ["Munich, BY", "Munich", "DE"],
    ["São Paulo, SP", "São Paulo", "BR"], ["London, ENG", "London", "GB"], ["Monterrey, NLE", "Monterrey", "MX"],
  ],
  typo: [
    ["befl", "Belfast", "GB"], ["cnabe", "Canberra", "AU"], ["edinbutg", "Edinburgh", "GB"],
    ["secror 3", "Sector 3", "RO"],
    ["San Frans", "San Francisco", "US"], ["Tokoy", "Tokyo", "JP"], ["Londno", "London", "GB"],
    ["Amsterdma", "Amsterdam", "NL"], ["Chicgao", "Chicago", "US"], ["Eifel", "Eiffel Tower", "FR"],
    ["Coloseum", "Colosseum", "IT"], ["Munchen", "Munich", "DE"], ["oTkyO", "Tokyo", "JP"],
    ["Londoon", "London", "GB"], ["Chcago", "Chicago", "US"], ["Phrankfurt", "Frankfurt am Main", "DE"],
  ],
  sights: [
    ["Eiff", "Eiffel Tower", "FR"], ["Liberty", "Statue of Liberty", "US"], ["Fuji", "Mount Fuji", "JP"],
    ["Taj", "Taj Mahal", "IN"], ["Sagrada", "Sagrada Família", "ES"], ["Prado", "Museo del Prado", "ES"],
    ["Tokyo National Museum", "Tokyo National Museum", "JP"], ["Sistine Chapel", "Sistine Chapel", "VA"],
    ["Field Museum of Natural History", "Field Museum of Natural History", "US"],
    ["Field Museum", "Field Museum of Natural History", "US"],
    ["Euston Station", "Euston Station", "GB"], ["Rio Grande", "Rio Grande", "US"],
    ["Golden Gate", "Golden Gate", "US"], ["Golden Gate Br", "Golden Gate Bridge", "US"], ["Notre Dame", "Notre-Dame de Paris", "FR"],
    ["Alhambra", "Alhambra", "ES"], ["JFK", "John F. Kennedy International Airport", "US"],
    ["LAX", "Los Angeles International Airport", "US"], ["LHR", "London Heathrow Airport", "GB"],
    ["CDG", "Paris-Charles de Gaulle Airport", "FR"], ["HND", "Tokyo International Airport", "JP"],
    ["SIN", "Singapore Changi Airport", "SG"], ["DXB", "Dubai International Airport", "AE"],
  ],
  multilingual: [
    ["東京", "Tokyo", "JP"], ["北京", "Beijing", "CN"], ["上海", "Shanghai", "CN"], ["서울", "Seoul", "KR"],
    ["Москва", "Moscow", "RU"], ["القاهرة", "Cairo", "EG"], ["Αθήνα", "Athens", "GR"],
    ["Київ", "Kyiv", "UA"], ["München", "Munich", "DE"], ["Wien", "Vienna", "AT"],
    ["Firenze", "Florence", "IT"], ["Warszawa", "Warsaw", "PL"], ["Moskva", "Moscow", "RU"],
    ["Cologne", "Köln", "DE"], ["ירושלים", "Jerusalem", "IL"], ["กรุงเทพมหานคร", "Bangkok", "TH"], ["मुंबई", "Mumbai", "IN"], ["Deutschland", "Germany", "DE"], ["富士山", "Mount Fuji", "JP"],
  ],
}

const swaps = [
  ["Tokoy", "Tokyo", "JP"], ["Londno", "London", "GB"], ["Brelin", "Berlin", "DE"],
  ["Chiacgo", "Chicago", "US"], ["Prais", "Paris", "FR"], ["Madird", "Madrid", "ES"],
  ["Torotno", "Toronto", "CA"], ["Sydnye", "Sydney", "AU"], ["Amsetrdam", "Amsterdam", "NL"],
  ["Barcleona", "Barcelona", "ES"], ["Singpaore", "Singapore", "SG"], ["Melborune", "Melbourne", "AU"],
  ["Vancovuer", "Vancouver", "CA"], ["Philadlephia", "Philadelphia", "US"], ["Zurcih", "Zürich", "CH"],
  ["Nwe York", "New York City", "US"], ["Parsi", "Paris", "FR"], ["Munchne", "Munich", "DE"],
  ["Dubia", "Dubai", "AE"], ["Istnabul", "Istanbul", "TR"], ["Jakarat", "Jakarta", "ID"],
  ["Buenos Aiers", "Buenos Aires", "AR"], ["Rio de Janerio", "Rio de Janeiro", "BR"],
  ["Copenahgen", "Copenhagen", "DK"], ["Stockhlom", "Stockholm", "SE"], ["Helsniki", "Helsinki", "FI"],
  ["Edinbrugh", "Edinburgh", "GB"], ["Lisobn", "Lisbon", "PT"], ["Athnes", "Athens", "GR"],
  ["Prgaue", "Prague", "CZ"], ["Mosocw", "Moscow", "RU"], ["Warswa", "Warsaw", "PL"],
  ["Auckalnd", "Auckland", "NZ"], ["Wellingotn", "Wellington", "NZ"], ["Montrela", "Montréal", "CA"],
  ["Washignton", "Washington", "US"], ["Housotn", "Houston", "US"], ["Seatlte", "Seattle", "US"],
  ["Las Veags", "Las Vegas", "US"], ["Dlehi", "Delhi", "IN"], ["Biejing", "Beijing", "CN"],
  ["Shangahi", "Shanghai", "CN"], ["Hong Knog", "Hong Kong", "HK"], ["Cario", "Cairo", "EG"],
]
const picker = [...swaps,
  ["San Fransico", "San Francisco", "US"], ["Munchen", "Munich", "DE"], ["Sao Paolo", "São Paulo", "BR"],
  ["Dubln", "Dublin", "IE"], ["Denveer", "Denver", "US"], ["Los Angles", "Los Angeles", "US"],
]

function checkPicker() {
  assert.equal(picker.length, 50)
  const misses = picker.filter(([raw, name, country]) => {
    const [hit] = suggest(raw)
    return hit?.name !== name || hit.country !== country
  })
  const correct = picker.length - misses.length
  const correctSwaps = swaps.filter(row => !misses.includes(row)).length
  console.log("picker: %d/50 top 1, %d/%d swaps, misses: %j", correct, correctSwaps, swaps.length, misses.map(([q]) => q))
  assert.deepEqual(misses, [])
  for (const [query, name] of [
    ["Philidelphia", "Philadelphia"], ["Albuqerque", "Albuquerque"], ["Cincinatti", "Cincinnati"],
    ["Filidelphia", "Philadelphia"], ["Philedelfia", "Philadelphia"], ["San Fransic", "San Francisco"],
    ["Sincinati", "Cincinnati"], ["Qalgery", "Calgary"],
  ]) assert.equal(suggest(query)[0]?.name, name, query)
  assert.deepEqual(suggest("Cincinatti", { country: "FR" }), [])
  assert.equal(suggest("Parsi")[0]?.name, "Paris")
  const [misspelled] = suggest("San Fransisco")
  assert.equal(misspelled?.name, "San Francisco")
  assert.notEqual(misspelled.spelling, "alias")
  assert.ok(!suggest("Tkooy").some(h => h.name === "Tokyo"))
  if (path !== installed) {
    const translations = [
      ["三藩市", "San Francisco"], ["旧金", "San Francisco"], ["洛杉矶", "Los Angeles"], ["倫敦", "London"],
      ["巴黎", "Paris"], ["ニューヨーク", "New York City"], ["バンクーバー", "Vancouver"],
      ["柏林新博物馆", "Neues Museum"], ["フィールド自然史博物館", "Field Museum of Natural History"], ["中銀大廈", "Bank of China Tower"],
    ]
    for (const [query, name] of translations) {
      assert.equal(suggest(query)[0]?.name, name, query)
    }
    console.log("translated cities and sights: %d/%d top 1", translations.length, translations.length)
  }
}

function checkHighlights() {
  const cases: [string, string, [number, number][]][] = [
    ["München", "munchen", [[0, 7]]], ["São Paulo", "sao paulo", [[0, 9]]],
    ["Zürich", "zurich", [[0, 6]]], ["San Francisco", "san fran", [[0, 8]]],
    ["San Francisco, California, United States", "san francisco, ca", [[0, 13]]],
    ["Montréal", "montre", [[0, 6]]], ["Łódź", "lodz", [[0, 4]]],
    ["Kraków", "krakow", [[0, 6]]], ["東京", "東京", [[0, 2]]],
    ["📍 東京", "東", [[3, 4]]], ["Mu\u0308nchen", "mu", [[0, 3]]],
    ["Straße", "stras", [[0, 5]]], ["Notre-Dame", "notre da", [[0, 8]]],
    ["Notre-Dame", "notreda", [[0, 8]]], ["📍 Bad Straße", "badstras", [[3, 12]]],
    ["Sa\u0303o Paulo", "saop", [[0, 6]]], ["San Francisco", "safran", []],
    ["Statue of Liberty", "lib", [[10, 13]]], ["San Francisco", "sa fra", [[0, 2], [4, 7]]],
    ["Palais de Tokyo", "palais tok", [[0, 6], [10, 13]]],
    ["Tokyo", "Tokoy", []], ["Munich", "München", []], ["San Francisco", "san frnas", []],
    ["San Francisco", "SF", []], ["Tokyo", "", []], ["", "tok", []],
  ]
  for (const [label, query, expected] of cases) assert.deepEqual(highlightMatch(label, query), expected, label + " / " + query)
  const queries = [
    ["sao pau", "São Paulo", [[0, 7]]], ["saopau", "São Paulo", [[0, 7]]],
    ["newyork", "New York City", [[0, 8]]], ["sanfran", "San Francisco", [[0, 8]]],
    ["hongk", "Hong Kong", [[0, 6]]], ["saltlake", "Salt Lake City", [[0, 9]]],
    ["saltlakeci", "Salt Lake City", [[0, 12]]], ["buenosaires", "Buenos Aires", [[0, 12]]],
    ["Tokoy", "Tokyo", []], ["SF", "San Francisco", []], ["edinbutg", "Edinburgh", []],
  ] as const
  for (const [query, name, expected] of queries) {
    const [hit] = suggest(query)
    assert.equal(hit?.name, name, query)
    assert.deepEqual(hit.highlights, expected, query)
  }
  console.log("highlights: %d label cases and %d candidate checks passed", cases.length, queries.length)
}

function checkRadius() {
  const near = { lat: 42.98, lng: -81.24 }
  const [local, distant] = suggest("London", { near })
  assert.equal(local.country, "CA")
  assert.equal(distant.country, "GB")
  const boundary = distanceKm(near.lat, near.lng, local.lat, local.lng)
  assert.deepEqual(suggest("London", { near, radiusKm: boundary }), [local])
  assert.deepEqual(suggest("London", { near, radiusKm: boundary - 0.001 }), [])
  assert.deepEqual(suggest("London", { near, radiusKm: 15, country: "GB" }), [])
  assert.equal(suggest("London", { radiusKm: 1 })[0].country, "GB")
  for (const radiusKm of [0, -1, NaN, Infinity]) assert.throws(() => suggest("San", { radiusKm }), /radiusKm/)
  for (const [query, point, radiusKm] of [
    ["Londno", near, 15], ["San", { lat: 37.77, lng: -122.42 }, 50],
    ["SF", { lat: 37.77, lng: -122.42 }, 3], ["Springfield", { lat: 39.8, lng: -89.65 }, 30],
  ] as const) {
    const hits = suggest(query, { near: point, radiusKm, limit: 20 })
    assert.ok(hits.length > 0, query)
    for (const hit of hits) assert.ok(distanceKm(point.lat, point.lng, hit.lat, hit.lng) <= radiusKm, hit.name)
  }
  console.log("radius: soft bias, inclusive boundary, namesakes, aliases, typos and invalid radii passed")
}

function checkExamples() {
  for (const [group, cases] of Object.entries(groups)) {
    for (const [raw, name, country, region] of cases) {
      const hits = suggest(raw)
      const rank = hits.findIndex((hit) => hit.name === name && hit.country === country &&
        (!region || region.split("|").includes(hit.region ?? "")) && (group !== "sights" || hit.kind === "sight"))
      assert.equal(rank, 0, `${raw} → ${name}, got ${JSON.stringify(hits)}`)
    }
    console.log(`${group}: ${cases.length}/${cases.length} top 1`)
  }
}

function checkEnvironment() {
  const zones = {
    "America/New_York": "US", "America/Los_Angeles": "US", "America/Toronto": "CA", "America/Sao_Paulo": "BR",
    "America/Argentina/Buenos_Aires": "AR", "America/Mexico_City": "MX", "America/Jamaica": "JM",
    "Europe/London": "GB", "Europe/Berlin": "DE", "Europe/Paris": "FR", "Europe/Kyiv": "UA",
    "Asia/Tokyo": "JP", "Asia/Shanghai": "CN", "Asia/Kolkata": "IN", "Asia/Calcutta": "IN",
    "Asia/Seoul": "KR", "Asia/Dubai": "AE", "Australia/Sydney": "AU", "Australia/Eucla": "AU",
    "Africa/Nairobi": "KE", "Africa/Accra": "GH", "Africa/Cairo": "EG", "Indian/Maldives": "MV",
    "Pacific/Auckland": "NZ", "Pacific/Honolulu": "US", "Atlantic/Reykjavik": "IS", "Arctic/Longyearbyen": "SJ",
  }
  for (const [timeZone, country] of Object.entries(zones)) assert.equal(guessCountryFromEnvironment({ timeZone, locale: "fr-CA" }), country, timeZone)
  for (const [locale, country] of Object.entries({ "en-GB": "GB", "fr-CA": "CA", "ja-JP": "JP", "zh-Hant-TW": "TW", "en": null, "es-419": null, "@": null })) {
    for (const timeZone of ["UTC", "Etc/UTC", "Unknown/Zone"]) assert.equal(guessCountryFromEnvironment({ timeZone, locale }), country)
  }
  assert.equal(guessCountryFromEnvironment({ locale: "es-MX" }), "MX")
  console.log(`${Object.keys(zones).length} zones and locale fallbacks passed`)
}

function checkContracts() {
  assert.deepEqual(parseSuggestQuery("  São José, CR "), {
    placeRaw: "São José", placePrefix: "sao jose", contextPrefix: "cr", hasTrailingSpace: true, isNumeric: false, rawFolded: "sao jose cr",
  })
  assert.equal(parseSuggestQuery("94107").isNumeric, true)
  assert.equal(parseSuggestQuery("SW1A").isNumeric, false)
  assert.deepEqual(suggest(" , IL"), [])
  assert.deepEqual(suggest("!!!"), [])
  assert.deepEqual(suggest("Paris, TX", { country: "FR" }), [])
  assert.deepEqual(suggest("Tokoy", { countries: ["GB"], kinds: ["postcode"] }), [])
  assert.equal(suggest("London", { near: { lat: 42.98, lng: -81.24 }, limit: 1 })[0]?.country, "CA")
  assert.equal(suggest("Auck", { bbox: [170, -50, -170, -30] })[0]?.country, "NZ")
  const california = suggest("San Francisco, CA")
  assert.ok(california.length && california.every((hit) => hit.region === "California" || hit.country === "CA"))
  assert.equal(suggest("Eifel", { country: "DE" })[0]?.name, "Eifel")
  assert.equal(suggest("Tokoy, Japan")[0]?.country, "JP")
  assert.equal(suggest("Tokoy", { kinds: ["town"], limit: 1 })[0]?.name, "Tokyo")
  assert.equal(suggest("Kiev", { country: "UA", kinds: ["town"] })[0]?.name, "Kyiv")
  assert.equal(suggest("Paris", { kinds: ["town"], countries: ["US"], bbox: [-96, 33, -95, 34] })[0]?.region, "Texas")
  assert.throws(() => openSuggestIndex(new ArrayBuffer(8)), /SUG2/)
  assert.throws(() => openSuggestIndex(new ArrayBuffer(12)), /SUG2/)
  const [main, aliases] = index.lists
  const canonical = new Set<string>()
  for (let i = 0; i < main.length; i++) if (suggestKinds[index.ranks[i] >> 6] === "sight") canonical.add(main.key(i))
  for (let i = 0; i < aliases.length; i++) {
    if (suggestKinds[index.ranks[aliases.id(i)] >> 6] === "sight") assert.ok(!canonical.has(aliases.key(i)), aliases.key(i))
  }
  for (const mask of [0x0f, 0xf0]) {
    const corrupt = bytes(path)
    const count = new DataView(corrupt).getUint32(4, true)
    new Uint8Array(corrupt)[12 + 7 * count] |= mask
    assert.throws(() => openSuggestIndex(corrupt), RangeError)
  }
  const place: SuggestCandidate = { name: "Springfield", country: "US", kind: "town", region: "Illinois", lat: 39.8, lng: -89.6, size: 5, score: 8 }
  const other = { ...place, region: "Missouri", lat: 37.2, lng: -93.3 }
  const sight = { ...place, name: "Museum", kind: "sight" as const, region: null, locate: () => "Illinois" }
  const candidates = [other, sight, place]
  assert.deepEqual(applyContextFilter(candidates, "IL"), [sight, place])
  assert.deepEqual(applyContextFilter(candidates, "United St"), candidates)
  assert.deepEqual(applyContextFilter(candidates, "M"), [other])
  const postcodes = ["62701", "62702", "62701"].map((postcode) => ({ ...place, kind: "postcode" as const, postcode }))
  const area = { ...place, name: "Spring-field", kind: "area" as const, lat: 39.9 }
  assert.deepEqual(dedupeSuggestions([place, area, other, ...postcodes], 6), [place, other, ...postcodes.slice(0, 2)])
  assert.deepEqual(dedupeSuggestions([area, place, other], 2), [place, other])
  assert.deepEqual(dedupeSuggestions([place, other], 1), [place])
  assert.equal(foldSuggest("廣州"), foldSuggest("广州"))
  assert.equal(foldSuggest("姬路城"), foldSuggest("姫路城"))
  assert.equal(foldSuggest("Niʻihau"), "niihau")
  assert.equal(foldSuggest("جزیره"), foldSuggest("جزيرة"))
  assert.equal(suggest("Jalan")[0]?.name, "Jalandhar")
  assert.equal(suggest("Srin")[0]?.name, "Srinagar")
  assert.equal(suggest("Mys")[0]?.name, "Mysuru")
}

function measureLatency() {
  const suites: Record<string, string[]> = { picker: picker.map(([raw]) => raw) }
  for (const [group, cases] of Object.entries(groups)) {
    suites[group] = cases.map(([raw]) => raw)
    if (group === "structured") continue
    for (const [raw] of cases) for (let i = 1; i < raw.length; i++) suites[group].push(raw.slice(0, i))
  }
  const all = new Set(Object.values(suites).flat())
  assert.ok(all.size >= 200)
  for (const raw of all) suggest(raw)
  const quantile = (times: number[], p: number) => times.toSorted((a, b) => a - b)[Math.ceil(times.length * p) - 1]
  for (const [group, queries] of Object.entries({ ...suites, all: [...all] })) {
    const times: number[] = []
    for (let repeat = 0; repeat < 5; repeat++) for (const raw of queries) {
      const before = performance.now()
      suggest(raw)
      times.push(performance.now() - before)
    }
    const p95 = quantile(times, 0.95)
    console.log(`${group}: ${new Set(queries).size} distinct inputs, warm p50/p95 ${quantile(times, 0.5).toFixed(3)}/${p95.toFixed(3)} ms`)
    assert.ok(p95 <= 2, group + " p95 " + p95)
  }
}

function verify() {
  assert.ok(global.gc)
  global.gc()
  const before = process.memoryUsage()
  const raw = bytes(path)
  console.log("Testing", path)
  const start = performance.now()
  index = openSuggestIndex(raw)
  const elapsed = performance.now() - start
  global.gc()
  const after = process.memoryUsage()
  const retained = after.heapUsed - before.heapUsed + after.arrayBuffers - before.arrayBuffers
  console.log(`open ${elapsed.toFixed(3)} ms, retained ${retained} bytes, cache charge ${index.bytes} bytes`)
  assert.ok(elapsed < 20)
  assert.ok(retained < 12_000_000 && index.bytes <= 12_000_000)
  for (const [label, cases] of [["prefix", groups.exact], ["picker", picker]] as const) {
    const times = cases.map(([raw]) => {
      const before = performance.now()
      suggest(raw)
      return performance.now() - before
    }).sort((a, b) => a - b)
    console.log(label + " first pass p95 " + times[Math.ceil(times.length * 0.95) - 1].toFixed(3) + " ms")
  }
  const br = brotliCompressSync(new Uint8Array(raw), { params: {
    [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: raw.byteLength,
  } })
  const gz = gzipSync(new Uint8Array(raw), { level: 9 })
  console.log(`suggest.bin: ${raw.byteLength} raw, ${br.length} brotli, ${gz.length} gzip`)
  assert.ok(br.length <= 620_000)
  checkExamples()
  checkPicker()
  checkHighlights()
  checkRadius()
  checkContracts()
  checkEnvironment()
  measureLatency()
}

function tuning(dir: string) {
  // Tuning is the default split. The benchmark doesn't accept a --tuning flag.
  const result = execFileSync(process.execPath, ["evals/autocomplete/autocomplete.ts", file], {
    encoding: "utf8", env: { ...process.env, SUGGEST_DIR: dir },
  })
  console.log(result)
  assert.match(result, /Duplicates in top 5: 0\/5000/)
  const latency = result.match(/Warm repeat p50\/p95: [\d.]+\/([\d.]+) ms/)
  assert.ok(latency && Number(latency[1]) <= 2, "tuning p95")
  for (const [group, minHalf, minFull] of [["global cities", 96, 99], ["sights", 55, 55], ["non-Latin", 68, 68]] as const) {
    const row = result.split("\n").find((line) => line.startsWith(group))
    assert.ok(row, group)
    const [, half, , full] = row.match(/[\d.]+%/g)!.map(parseFloat)
    assert.ok(half >= minHalf && full >= minFull, row)
  }
}

if (process.argv[1] === file) {
  if (global.gc && process.argv[2] === "--verify") verify()
  else {
    const staged = process.env.SUGGEST_DIR
    const dir = staged ?? mkdtempSync(join(tmpdir(), "geocodelm-picker-"))
    const cities = join(dir, "cities.bin")
    try {
      if (!staged) execFileSync(process.execPath, ["models/autocomplete/build.ts", "out=" + cities], { stdio: "inherit" })
      // Pin the city router independently of the locally installed SDK.
      assert.equal(createHash("sha256").update(readFileSync(cities)).digest("hex"), "6f77ad9118e3e8d2c85bdc31b7e2489360a718e7d1557c155b08474294bb42f7")
      for (const source of [dir, ""]) execFileSync(process.execPath, ["--expose-gc", file, "--verify"], {
        stdio: "inherit", env: { ...process.env, SUGGEST_DIR: source },
      })
      tuning(dir)
    } finally {
      if (!staged) rmSync(dir, { recursive: true, force: true })
    }
  }
}
