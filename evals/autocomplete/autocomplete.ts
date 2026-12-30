// node evals/autocomplete/autocomplete.ts <module-or-dir> [--held | --misses] [--limit=N]
// node evals/autocomplete/autocomplete.ts [module-or-dir] --dry-run   # audit both splits without calling the SDK
import { createHash } from "node:crypto"
import { existsSync, readFileSync, statSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { isHeld, rows } from "../countries/test/rows.ts"
import { fold } from "../noise.ts"
import { distanceKm, loadPlaces } from "../places.ts"

const args = process.argv.slice(2)
const [target, extra] = args.filter((a) => !a.startsWith("--"))
const held = args.includes("--held"),
  misses = args.includes("--misses"),
  dry = args.includes("--dry-run")
const limits = args.filter((a) => a.startsWith("--limit="))
const limit = Number(limits[0]?.slice(8) ?? 2500)
if (
  (!target && !dry) ||
  extra ||
  (held && misses) ||
  limits.length > 1 ||
  !Number.isSafeInteger(limit) ||
  args.some((a) => a.startsWith("--") && !/^--(held|misses|dry-run|limit=[1-9]\d*)$/.test(a))
) {
  console.error("usage: node evals/autocomplete/autocomplete.ts <module-or-dir> [--held | --misses] [--limit=N] [--dry-run]")
  process.exit(2)
}

async function load(path) {
  const file = statSync(path).isFile()
    ? path
    : ["index.js", "dist/index.js", "index.ts"].map((name) => resolve(path, name)).find((name) => existsSync(name))
  if (!file) throw new Error(`No entry point in ${path}`)
  const revision = statSync(file).mtimeMs
  const { suggest } = await import(pathToFileURL(file).href)
  if (typeof suggest !== "function") {
    console.error(`${file} does not export suggest(prefix, options). Build the autocomplete SDK first.`)
    process.exit(2)
  }
  return { suggest, file, revision }
}

const digest = (key) => createHash("sha256").update(key).digest()
const inHeld = (key) => digest(key)[0] % 2 === 1
const cjk = /[\p{sc=Han}\p{sc=Katakana}\p{sc=Hiragana}\p{sc=Hangul}]/u
function half(query) {
  const chars = Array.from(query)
  return chars.slice(0, Math.max(cjk.test(query) ? 2 : 3, Math.ceil(chars.length / 2))).join("")
}

const ambiguous = new Set(["springfield", "san jose", "portland", "cambridge", "victoria"])
const scripts = {
  CN: /\p{sc=Han}/u,
  JP: cjk,
  TW: /\p{sc=Han}/u,
  KR: /\p{sc=Hangul}/u,
  RU: /\p{sc=Cyrillic}/u,
  UA: /\p{sc=Cyrillic}/u,
  EG: /\p{sc=Arabic}/u,
  SA: /\p{sc=Arabic}/u,
}

// GB and CA test addresses have invented suffixes. Only the outward code / FSA has a source point.
const codes = {
  US: /\b(\d{5})\b/,
  FR: /\b(\d{5})\b/,
  DE: /\b(\d{5})\b/,
  GB: /\b([A-Z]{1,2}\d[A-Z\d]?)\s+\d[A-Z]{2}\b/,
  CA: /\b([A-Z]\d[A-Z])\s+\d[A-Z]\d\b/,
  JP: /(\d{3}-\d{4})/,
  BR: /\b(\d{5}-\d{3})\b/,
  AU: /\b(\d{4})\b/,
}
function postcodes(places, held) {
  const found = new Map()
  function add({ country, lat, lng }, query) {
    const key = country + query
    if (inHeld(key) === held && !found.has(key)) found.set(key, { key, country, query, lat, lng, scoped: true, group: "postcodes" })
  }
  // SW1A isn't in the address sample. Use GeoNames City of Westminster as its coarse location.
  add(
    places.find((p) => p.id === 2634341),
    "SW1A",
  )
  for (const row of rows) {
    if (isHeld(row) !== held) continue
    if (row.country === "AU" && !/postcode/.test(row.kind)) continue
    const code = codes[row.country]?.exec(row.query)?.[1]
    if (code) add(row, code)
  }
  return Object.keys(codes).flatMap((country) => {
    const quota = country === "CA" ? 30 : country === "US" ? 70 : 50
    const group = [...found.values()]
      .filter((e) => e.country === country)
      .sort((a, b) => Number(/^(021|SW1A)/.test(b.query)) - Number(/^(021|SW1A)/.test(a.query)))
    if (group.length < quota) throw new Error(`Insufficient postcode coverage in ${country}`)
    return group.slice(0, quota)
  })
}

function sights(held) {
  const path = new URL(`../../datasets/world/lookups-${held ? "held" : "tuning"}.jsonl`, import.meta.url)
  const candidates = readFileSync(path, "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line))
  const result = []
  for (const { kind, query, country, lat, lng, item } of candidates.sort((a, b) => b.views - a.views)) {
    if (kind !== "sight" || !/^[A-Z]{2}$/.test(country) || !fold(query)) continue
    // Preserve the upstream item split, even if a conflicting name/point hash costs us a row.
    if (Boolean(digest(item)[3] & 1) !== held) throw new Error("Unexpected lookup split")
    const key = `sight:${lat},${lng}:${fold(query)}`
    if (inHeld(key) !== held) continue
    result.push({ key, query, lat, lng, country, group: "sights", scoped: result.length >= 225 })
    if (result.length === 450) break
  }
  return result
}

function build(places, held) {
  const result = [...postcodes(places, held), ...sights(held)]
  const counts = new Map()
  const seen = new Set()
  // Population order with country caps keeps the long tail from being dominated by a few countries.
  for (const p of places) {
    const { name, country, lat, lng, aliases, population } = p
    if (result.length === 2500) break
    const nearby = ambiguous.has(fold(name))
    const major = population >= 250_000
    if (!nearby && population < 10_000) continue
    const group = nearby ? "namesakes" : major ? "global cities" : "country towns"
    const quota = nearby ? 30 : major ? 700 : 920
    if ((counts.get(group) ?? 0) >= quota) continue
    const bucket = group + (nearby ? fold(name) : country)
    if ((counts.get(bucket) ?? 0) >= (nearby ? 10 : major ? 40 : 16)) continue
    const key = `town:${lat},${lng}:${fold(name)}`
    if (seen.has(key) || inHeld(key) !== held) continue
    const script = scripts[country]
    const query = script && !script.test(name) ? (aliases.find((a) => script.test(a)) ?? name) : name
    if (Array.from(query).length < (cjk.test(query) ? 2 : 3)) continue
    seen.add(key)
    counts.set(group, (counts.get(group) ?? 0) + 1)
    counts.set(bucket, (counts.get(bucket) ?? 0) + 1)
    result.push({
      key,
      query,
      country,
      lat,
      lng,
      group,
      scoped: !major && !nearby,
      aliases: [name, p.ascii, ...aliases],
      near: nearby ? { lat: lat + 0.03, lng } : undefined,
    })
  }
  if (result.length !== 2500 || new Set(result.map((e) => e.key)).size !== 2500)
    throw new Error(`Expected 2500 distinct entities, got ${result.length}`)
  return result
    .map((e) => ({ e, order: digest("order:" + e.key) }))
    .sort((a, b) => a.order.compare(b.order))
    .map((x) => x.e)
}

function matches(e, h) {
  if (h.country !== e.country) return false
  const km = distanceKm(e.lat, e.lng, h.lat, h.lng)
  if (e.group === "postcodes") return h.kind === "postcode" && h.postcode?.replace(/[- ]/g, "") === e.query.replace(/[- ]/g, "")
  // A translated sight can have an entirely different display name. Require a close point in that case.
  if (e.group === "sights") return h.kind === "sight" && km <= (fold(e.query) === fold(h.name) ? 2 : 0.2)
  return h.kind === "town" && km <= 25 && e.aliases?.some((a) => fold(a) === fold(h.name))
}

function duplicate(hits) {
  return hits.some((a, i) =>
    hits
      .slice(0, i)
      .some((b) => {
        if (a.country !== b.country || a.kind !== b.kind) return false
        if (a.kind === "postcode") return !!a.postcode && a.postcode === b.postcode
        return fold(a.name) === fold(b.name) && distanceKm(a.lat, a.lng, b.lat, b.lng) <= 2
      }),
  )
}

async function judge(suggest, all) {
  let errors = 0,
    duplicates = 0,
    violations = 0
  const times = []
  async function ask(query, options, warm = false) {
    try {
      const start = performance.now()
      const hits = await suggest(query, { ...options, limit: 5 })
      const elapsed = performance.now() - start
      if (
        !Array.isArray(hits) ||
        hits.some(
          (h) =>
            typeof h.name !== "string" ||
            typeof h.country !== "string" ||
            typeof h.kind !== "string" ||
            !Number.isFinite(h.lat) ||
            !Number.isFinite(h.lng) ||
            (h.postcode != null && typeof h.postcode !== "string"),
        )
      )
        throw new Error("Malformed suggestions")
      if (warm) times.push(elapsed)
      return hits
    } catch {
      errors++
      return []
    }
  }
  const scores = []
  for (const e of all.slice(0, limit)) {
    const options = e.near ? { near: e.near } : e.scoped ? { country: e.country } : {}
    async function rank(query) {
      const hits = (await ask(query, options)).slice(0, 5)
      if (duplicate(hits)) duplicates++
      const rank = hits.findIndex((h) => matches(e, h)) + 1
      if (!rank && misses)
        console.log(
          e.group,
          JSON.stringify(query),
          "wanted",
          e.query,
          e.country,
          "got",
          hits.map((h) => h.postcode ?? h.name),
        )
      await ask(query, options, true)
      return rank
    }
    scores.push({ e, half: await rank(half(e.query)), full: await rank(e.query) })
  }
  const pct = (n, total) => (total ? ((100 * n) / total).toFixed(1) + "%" : "-")
  function report(label, rows) {
    const recall = (which, k) => pct(rows.filter((r) => r[which] && r[which] <= k).length, rows.length)
    const mrr = rows.length ? (rows.reduce((n, r) => n + (r.full ? 1 / r.full : 0), 0) / rows.length).toFixed(3) : "-"
    console.log(
      label.padEnd(16),
      String(rows.length).padStart(5),
      ...[recall("half", 1), recall("half", 5), recall("full", 1), recall("full", 5), mrr].map((s) => s.padStart(8)),
    )
  }
  console.log("group                n   half@1   half@5   full@1   full@5    MRR@5")
  report("all", scores)
  for (const [group, subset] of Map.groupBy(scores, (r) => r.e.group)) report(group, subset)
  report(
    "non-Latin",
    scores.filter((r) => /(?=\p{L})\P{sc=Latin}/u.test(r.e.query)),
  )
  times.sort((a, b) => a - b)
  const quantile = (q) => times[Math.ceil(times.length * q) - 1]?.toFixed(3) ?? "-"
  console.log(
    `Duplicates in top 5: ${duplicates}/${2 * scores.length} (${pct(duplicates, 2 * scores.length)}). Warm repeat p50/p95: ${quantile(0.5)}/${quantile(0.95)} ms`,
  )

  const usca = ["US", "CA"]
  const bbox = [-6, 41, 15, 56]
  const inside = (h) => h.lng >= bbox[0] && h.lat >= bbox[1] && h.lng <= bbox[2] && h.lat <= bbox[3]
  // Include foreign and out-of-box prefixes so an ignored filter is visible.
  const mixed = (test) => [...all.filter(test).slice(0, 20), ...all.filter((e) => !test(e)).slice(0, 20)]
  const filters = [
    ["countries", { countries: usca }, mixed((e) => usca.includes(e.country)), (h) => usca.includes(h.country)],
    ["bbox", { bbox }, mixed(inside), inside],
  ]
  for (const kind of ["postcode", "town", "sight"]) {
    const pool = mixed((e) => (kind === "town" ? !!e.aliases : e.group === kind + "s"))
    filters.push([kind, { kinds: [kind] }, pool, (h) => h.kind === kind])
  }
  for (const [name, options, pool, valid] of filters) {
    let wrong = 0,
      returned = 0
    for (let i = 0; i < 40; i++) {
      const e = pool[i % pool.length]
      const hits = await ask(half(e.query), options.kinds ? { ...options, country: e.country } : options)
      wrong += hits.filter((h) => !valid(h)).length
      returned += hits.length
    }
    violations += wrong
    console.log(returned
      ? `${name}: ${wrong}/${returned} results violated the filter (40 queries)`
      : `${name}: inconclusive, no results across 40 queries`)
  }
  console.log(`200 filter queries, ${violations} violations, ${errors} API errors across all calls`)
  if (errors || violations) process.exitCode = 1
}

if (dry) {
  const places = loadPlaces()
  const tuning = build(places, false),
    sealed = build(places, true)
  const keys = new Set(tuning.map((e) => e.key))
  if (sealed.some((e) => keys.has(e.key))) throw new Error("Overlapping entities")
  for (const [split, entities] of [
    ["tuning", tuning],
    ["held", sealed],
  ]) {
    console.log(
      split,
      entities.length,
      "entities,",
      new Set(entities.map((e) => e.country)).size,
      "countries, SHA256",
      digest(JSON.stringify(entities)).toString("hex"),
    )
  }
  console.log("5000 distinct entities, 0 overlap. Per half: 700 global cities, 920 country towns, 30 namesakes, 400 postcodes, 450 sights.")
} else {
  const { suggest, file, revision } = await load(target)
  console.log(held ? "held" : "tuning")
  await judge(suggest, build(loadPlaces(), held))
  if (statSync(file).mtimeMs !== revision) throw Error("SDK changed during scoring. Discard this run and retry.")
}
