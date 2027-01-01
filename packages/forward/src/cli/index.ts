#!/usr/bin/env node
import { once } from "node:events"
import { createReadStream, readFileSync } from "node:fs"
import { extname } from "node:path"
import { structuredCountry } from "../address.ts"
import type { BBox, Geocoder, Nearby, Place, PlaceKind, StructuredQuery, Suggestion } from "../../../core/src/types.d.ts"

const dist = new URL(import.meta.url.endsWith(".ts") ? "../../../../dist/" : "./", import.meta.url)
const help = `Usage
  geocodelm [geocode] <query> [--min-confidence=0.3] [--quiet]
  geocodelm suggest <prefix> [--load-packs]
  geocodelm reverse <lat> <lng> | <lat,lng> [--landmarks=none|loaded|load] [--radius=2000]
  geocodelm batch [file|-] [--format=csv|jsonl] [--quiet]
  geocodelm inspect [--json]
  geocodelm -h | --help | -v | --version

Lookup and suggestions
  --country=US  --countries=US,CA  --near=lat,lng  --bbox=west,south,east,north
  --kinds=country,area,town,postcode,sight  --limit=1..20 (lookup 1, suggest 5)
  Use --language=en and --json with lookup, suggest or reverse. Radius is in metres.
  Set GEOCODELM_DATA to the directory containing br/ for optional country files.

Batch reads stdin by default and writes the same format to stdout.
  CSV detects city, state, postcode and country headers. Use --column to select free text.
  CSV     --column=location --country-column=country
          --street-column=address --city-column=city --region-column=state --postcode-column=zip
  JSONL   --field=query --country-field=country
          --street-field=address --city-field=city --region-field=state --postcode-field=zip
  Forward --country=US --min-confidence=0.2 --concurrency=8
  Reverse --reverse --lat-column=lat --lng-column=lng

Examples
  geocodelm "San Fransisco CA" --json
  geocodelm suggest "San Fr" --country=US
  geocodelm reverse 48.8584 2.2945 --landmarks=load
  geocodelm batch cities.csv --column=city > enriched.csv
  echo '{"lat":48.86,"lng":2.29}' | geocodelm batch --reverse

Exit codes are 0 for success, 1 for no match or a runtime failure, 2 for invalid arguments.`

class UsageError extends Error {}
function invalid(message: string): never {
  throw new UsageError(message)
}

const search = "country countries near bbox kinds limit language json"
const components = ["street", "city", "region", "postcode"] as const
const flags = {
  geocode: search + " min-confidence quiet",
  suggest: search + " load-packs",
  reverse: "language landmarks radius json",
  batch: "format column country-column field country-field country min-confidence concurrency reverse lat-column lng-column quiet " +
    components.map(key => `${key}-column ${key}-field`).join(" "),
  inspect: "json",
}
const switches = new Set(["json", "quiet", "load-packs", "reverse"])
type Args = Record<string, string | undefined>

function parse(argv: string[]) {
  const args: Args = Object.create(null)
  const words: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]
    if (token === "--") {
      words.push(...argv.slice(i + 1))
      break
    }
    if (token === "-h" || token === "--help") return { info: help }
    if (token === "-v" || token === "--version") return { info: manifest().version }
    if (!token.startsWith("--")) {
      if (/^-[^\d.]/.test(token)) invalid(`Unknown flag ${token}`)
      words.push(token)
      continue
    }
    const [name, value] = token.slice(2).split(/=(.*)/s)
    if (!Object.values(flags).some(list => list.split(" ").includes(name))) invalid(`Unknown option --${name}`)
    if (switches.has(name)) {
      if (value !== undefined) invalid(`--${name} takes no value`)
      args[name] = "true"
    } else {
      const next = value ?? argv[++i]
      if (!next?.trim() || next.startsWith("--")) invalid(`Expected a value for --${name}`)
      args[name] = next
    }
  }
  const command = Object.hasOwn(flags, words[0]) ? words.shift() as keyof typeof flags : "geocode"
  const allowed = flags[command].split(" ")
  for (const key of Object.keys(args)) {
    if (!allowed.includes(key)) invalid(`Unknown option --${key} for ${command}`)
  }
  if (args.language) {
    try { Intl.getCanonicalLocales(args.language) } catch { invalid("Invalid --language tag") }
  }
  return { command, args, words }
}

function number(value: unknown) {
  if (typeof value === "number") return value
  return typeof value === "string" && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()) ? Number(value) : NaN
}

function positiveInt(value: string | undefined, fallback: number, name: string) {
  if (value === undefined) return fallback
  const n = number(value)
  if (!Number.isSafeInteger(n) || n < 1) invalid(`--${name} must be a positive integer`)
  return n
}

function point(values: unknown[]) {
  const [lat, lng] = values.map(number)
  if (values.length === 2 && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng }
}

function forwardOptions(args: Args) {
  const country = args.country
  if (country && !/^[a-z]{2}$/i.test(country)) invalid("--country requires a two-letter code")
  const minConfidence = args["min-confidence"] === undefined ? undefined : number(args["min-confidence"])
  if (minConfidence !== undefined && !(minConfidence >= 0 && minConfidence <= 1)) invalid("--min-confidence must be between 0 and 1")
  return { country, minConfidence }
}

type Manifest = {
  version: string
  buildId: string
  files: Record<string, { raw: number; br: number; gz: number }>
}
// The scoped CLI embeds the inventory so inspect works without local country files.
declare const BUILD_MANIFEST: Manifest | undefined
function manifest(): Manifest {
  if (typeof BUILD_MANIFEST !== "undefined") return BUILD_MANIFEST
  return JSON.parse(readFileSync(new URL("manifest.json", dist), "utf8"))
}

function inspect(json: boolean) {
  const { version, buildId, files } = manifest()
  const totals = { raw: 0, br: 0, gz: 0 }
  for (const file of Object.values(files)) {
    totals.raw += file.raw
    totals.br += file.br
    totals.gz += file.gz
  }
  const packs = Object.keys(files).filter(key => /^[A-Z]{2}$/.test(key))
  const largest = packs.sort((a, b) => files[b].raw - files[a].raw).slice(0, 10)
    .map(country => ({ country, ...files[country] }))
  const suggestBytes = files.suggest.raw
  if (json) return console.log(JSON.stringify({ buildId, version, packCount: packs.length, totals, suggestBytes, largest }, null, 2))
  console.log(`geocodelm ${version} · build ${buildId} · ${packs.length} country packs
All files (bytes)  raw ${totals.raw}  brotli ${totals.br}  gzip ${totals.gz}
suggest.bin       ${suggestBytes} bytes

Largest packs     raw\tbrotli\tgzip`)
  for (const pack of largest) console.log(`${pack.country}\t\t  ${pack.raw}\t${pack.br}\t${pack.gz}`)
}

type Result = Place | Suggestion | Nearby
function show(result: Result | Result[] | null, args: Args) {
  const rows = Array.isArray(result) ? result : result ? [result] : []
  if (!rows.length) {
    process.exitCode = 1
    if (!args.json && !args.quiet) console.error("No match found.")
  }
  if (args.json) return console.log(JSON.stringify(result, null, 2))
  for (const row of rows) {
    const detail = "match" in row ? row.match : row.postcode ?? row.kind
    const score = "confidence" in row ? row.confidence : "score" in row ? row.score : row.distanceKm == null ? "" : row.distanceKm + " km"
    console.log([row.formatted, row.lat, row.lng, detail, score, row.timezone].join("\t"))
    if ("landmarks" in row) {
      for (const site of row.landmarks ?? []) console.log(`  ${site.name}\t${site.distanceKm} km`)
    }
  }
}

// Keep physical line endings so quoted fields round-trip even across stream chunks.
async function* lines(file?: string) {
  const input = file && file !== "-" ? createReadStream(file) : process.stdin
  let rest = "", first = true
  for await (const chunk of input.setEncoding("utf8")) {
    const parts = (rest + (first ? chunk.replace(/^\uFEFF/, "") : chunk)).split("\n")
    first = false
    rest = parts.pop()!
    for (const part of parts) yield part + "\n"
  }
  if (rest) yield rest
}

async function* csvRows(input: AsyncIterable<string>) {
  let fields: string[] = [], field = "", quoted = false, closed = false
  for await (const line of input) {
    if (!quoted && /^\r?\n$/.test(line)) continue
    const content = line.replace(/\r?\n$/, "")
    for (let i = 0; i < content.length; i++) {
      const c = content[i]
      if (quoted) {
        if (c !== '"') field += c
        else if (content[i + 1] === '"') { field += '"'; i++ }
        else { quoted = false; closed = true }
      } else if (c === ",") {
        fields.push(field)
        field = ""
        closed = false
      } else if (closed) invalid("Unexpected text after closing CSV quote")
      else if (c !== '"') field += c
      else if (field) invalid("Unexpected quote in CSV field")
      else quoted = true
    }
    if (quoted) {
      field += line.slice(content.length)
      continue
    }
    fields.push(field)
    yield fields
    fields = []
    field = ""
    closed = false
  }
  if (quoted) invalid("Unterminated quoted CSV field")
}

function resultField(name: string, taken: Set<string>) {
  let field = name
  for (let n = 2; taken.has(field); n++) field = name + "_" + n
  return field
}

function csv(values: unknown[]) {
  return values.map(value => {
    const s = String(value ?? "")
    return /[,"\r\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s
  }).join(",") + "\r\n"
}

type Row = Record<string, unknown>
async function* jsonRows(input: AsyncIterable<string>) {
  let n = 0
  for await (const line of input) {
    n++
    if (!line.trim()) continue
    let row
    try { row = JSON.parse(line) } catch { invalid(`Invalid JSON on line ${n}`) }
    if (!row || Array.isArray(row) || typeof row !== "object") invalid(`Expected an object on line ${n}`)
    yield row as Row
  }
}

async function write(data: string) {
  if (!process.stdout.write(data)) await once(process.stdout, "drain")
}

const aliases = {
  street: ["street", "address"], city: ["city", "locality"], region: ["state", "region", "province"],
  postcode: ["zip", "zipcode", "postcode", "postalcode"], country: ["country"],
}

function quality(hit: Place) {
  const code = hit.matchCode
  if (Object.values(code).includes("fuzzy")) return "fuzzy"
  const primary = hit.kind === "country" ? code.country : hit.kind === "area" ? code.region : code.locality
  return primary === "exact" || code.postcode === "exact" ? "exact" : "inferred"
}

async function batch(sdk: Geocoder, file: string | undefined, args: Args) {
  const start = performance.now()
  const reverse = !!args.reverse
  const { country: defaultCountry, minConfidence } = forwardOptions(args)
  const options = { minConfidence, concurrency: positiveInt(args.concurrency, 8, "concurrency") }
  let format = args.format
  if (format && !["csv", "jsonl"].includes(format)) invalid("--format must be csv or jsonl")
  const ext = extname(file ?? "").toLowerCase()
  if (!format && ext === ".csv") format = "csv"
  if (!format && [".jsonl", ".ndjson"].includes(ext)) format = "jsonl"
  const input = lines(file)
  let first = await input.next()
  while (!first.done && !first.value.trim()) first = await input.next()
  format ??= !first.done && first.value.trimStart().startsWith("{") ? "jsonl" : "csv"
  async function* replay() {
    if (!first.done) yield first.value
    yield* input
  }
  const json = format === "jsonl"
  const keys = ["name", "formatted", "region", "country", reverse ? "match" : "kind",
    "lat", "lng", reverse ? "distance_km" : "confidence", "timezone"]
  if (!reverse) keys.push("match")
  const lat = args["lat-column"] ?? "lat", lng = args["lng-column"] ?? "lng"
  const field = json ? args.field : args.column
  let fields = field ? [field] : []
  let country = json ? args["country-field"] : args["country-column"]
  const mappings = components.flatMap(key => {
    const source = args[`${key}-${json ? "field" : "column"}`]
    return source ? [{ key, source }] : []
  })
  function detect() {
    const normalized = new Map(headers.map(h => [h.toLowerCase().replace(/[ _-]/g, ""), h]))
    const source = (...names: string[]) => names.map(n => normalized.get(n)).find(Boolean)
    const city = source(...aliases.city)
    country ??= source(...aliases.country)
    const count = [city, source(...aliases.region), source(...aliases.postcode), country].filter(Boolean).length
    fields = ["location", "query", "place", "address", ...aliases.city]
      .flatMap(name => normalized.get(name) ?? [])
    if (count < 2 && fields.length) return
    for (const key of components) {
      const header = source(...aliases[key])
      if (header) mappings.push({ key, source: header })
    }
  }
  let headers: string[] = []
  async function* records() {
    if (json) return yield* jsonRows(replay())
    for await (const cells of csvRows(replay())) {
      if (!headers.length) {
        headers = cells
        if (!reverse && !mappings.length && !field) detect()
        const required = reverse ? [lat, lng] : mappings.length ? mappings.map(m => m.source) : [fields[0] ?? country]
        if (!reverse && country) required.push(country)
        for (const key of required) {
          if (!key || !headers.includes(key)) invalid(`Missing ${key ?? "query"} column. Available headers: ${headers.join(", ")}`)
        }
        const taken = new Set(headers)
        if (taken.size !== headers.length) invalid("Duplicate CSV headers")
        await write(csv([...headers, ...keys.map(k => resultField("geocodelm_" + k, taken))]))
        continue
      }
      if (cells.length !== headers.length) invalid(`Expected ${headers.length} CSV fields, got ${cells.length}`)
      yield Object.fromEntries(headers.map((h, i) => [h, cells[i]]))
    }
  }
  let total = 0, matched = 0, exact = 0, fuzzy = 0
  const rows: Row[] = []
  async function flush() {
    const results: (Nearby | Place | null)[] = Array(rows.length).fill(null)
    const indices: number[] = []
    const points = [], queries = []
    for (const [i, row] of rows.entries()) {
      if (reverse) {
        const p = point([row[lat], row[lng]])
        if (!p) continue
        points.push(p)
      } else {
        const land = country ? String(row[country] ?? "").trim() : ""
        const query: StructuredQuery = {}
        for (const { key, source } of mappings) {
          const value = String(row[source] ?? "").trim()
          if (value) query[key] = value
        }
        if (!json && !mappings.length && !fields.length && land) {
          queries.push({ country: land })
        } else if (Object.keys(query).length) {
          query.country = land || defaultCountry
          queries.push(query)
        } else {
          const source = json ? fields[0] : fields.find(key => String(row[key] ?? "").trim())
          const value = source ? row[source] : json && !mappings.length ? row.query ?? row.text ?? row.location : undefined
          if (typeof value !== "string" && typeof value !== "number") continue
          if (!String(value).trim()) continue
          const code = land ? structuredCountry(land) : defaultCountry
          if (land && !code) continue
          queries.push({ text: String(value), options: code ? { country: code } : undefined })
        }
      }
      indices.push(i)
    }
    if (indices.length) {
      const hits = reverse ? await sdk.reverseGeocodeBatch(points) : await sdk.geocodeBatch(queries, options)
      hits.forEach((hit, i) => { results[indices[i]] = hit })
    }
    let output = ""
    for (const [i, row] of rows.entries()) {
      const hit = results[i]
      const match = hit && !("match" in hit) ? quality(hit) : ""
      if (hit) matched++
      if (match === "exact") exact++
      if (match === "fuzzy") fuzzy++
      if (json) {
        const key = Object.hasOwn(row, "geocodelm") ? resultField("geocodelm_result", new Set(Object.keys(row))) : "geocodelm"
        output += JSON.stringify({ ...row, [key]: hit }) + "\n"
      } else output += csv([...headers.map(h => row[h]), hit?.name, hit?.formatted, hit?.region, hit?.country,
        hit && ("match" in hit ? hit.match : hit.kind), hit?.lat, hit?.lng,
        hit && ("match" in hit ? hit.distanceKm : hit.confidence), hit?.timezone, ...(reverse ? [] : [match])])
    }
    await write(output)
    total += rows.length
    rows.length = 0
  }
  for await (const row of records()) {
    rows.push(row)
    if (rows.length === (reverse ? 1000 : 10000)) await flush()
  }
  if (rows.length) await flush()
  if (!args.quiet) {
    const details = reverse ? "" : ` (${exact} exact, ${fuzzy} fuzzy, ${matched - exact - fuzzy} inferred)`
    const rate = Math.round(total * 1000 / (performance.now() - start))
    console.error(`${total} rows · ${matched} matched${details} · ${total - matched} unmatched · ${rate} rows/s`)
  }
}

async function main() {
  const parsed = parse(process.argv.slice(2))
  if ("info" in parsed) return console.log(parsed.info)
  const { command, args, words } = parsed
  if (command === "inspect") {
    if (words.length) invalid("inspect takes no arguments")
    return inspect(!!args.json)
  }
  const sdk: Geocoder = await import(new URL("index.js", dist).href)
  if (command === "batch") {
    if (words.length > 1) invalid("batch accepts one input file or -")
    return batch(sdk, words[0], args)
  }
  const language = args.language
  if (command === "reverse") {
    const p = point(words.length === 1 ? words[0].split(",") : words)
    if (!p) invalid("Expected latitude (-90..90) and longitude (-180..180)")
    const landmarks = args.landmarks ?? "none"
    if (landmarks !== "none" && landmarks !== "loaded" && landmarks !== "load") invalid("--landmarks must be none, loaded or load")
    const radiusMeters = args.radius === undefined ? 2000 : number(args.radius)
    if (!Number.isFinite(radiusMeters) || radiusMeters < 0) invalid("--radius must be nonnegative")
    return show(await sdk.reverseGeocode(p.lat, p.lng, { language, landmarks, radiusMeters }), args)
  }
  const text = words.join(" ")
  if (!text.trim()) invalid(`Expected a ${command === "suggest" ? "prefix" : "query"}. Try geocodelm --help`)
  const near = args.near ? point(args.near.split(",")) : undefined
  if (args.near && !near) invalid("--near requires lat,lng")
  const bbox = args.bbox?.split(",").map(number) as BBox | undefined
  const kinds = args.kinds?.split(",") as PlaceKind[] | undefined
  const countries = args.countries?.split(",")
  const limit = positiveInt(args.limit, command === "suggest" ? 5 : 1, "limit")
  const options = { language, near, bbox, kinds, countries, country: args.country }
  if (command === "suggest") return show(await sdk.suggest(text, { ...options, limit, loadPacks: !!args["load-packs"] }), args)
  const lookup = { ...options, ...forwardOptions(args) }
  const result = limit === 1 ? await sdk.geocode(text, lookup) : await sdk.candidates(text, { ...lookup, limit })
  show(Array.isArray(result) && !result.length ? null : result, args)
}

process.stdout.on("error", error => {
  if ("code" in error && error.code === "EPIPE") process.exit(0)
  throw error
})
main().catch(error => {
  console.error(`geocodelm: ${error.message}`)
  process.exitCode = error instanceof UsageError || error instanceof TypeError ? 2 : 1
})
