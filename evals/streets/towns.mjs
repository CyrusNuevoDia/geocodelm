// Node 24. Build once from the three GeoNames extracts, then serve without them.
// node evals/streets/towns.mjs build datasets/streets/scratch/towns
import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { constants, zstdCompressSync, zstdDecompressSync } from "node:zlib"
import { foldSuggest, matchesRegion } from "../../models/autocomplete/index.ts"
import { isOneEdit, isTransposition } from "../../packages/core/src/spelling.ts"

const key = (text) => foldSuggest(text).replaceAll(" ", "")
const filename = "towns.zst"
const scale = 100000

function build(dir) {
  const sources = {}
  function rows(source) {
    const data = readFileSync(`datasets/geonames/${source}.txt`)
    sources[source] = createHash("sha256").update(data).digest("hex")
    return data
      .toString()
      .trimEnd()
      .split("\n")
      .filter((line) => line && !line.startsWith("#"))
  }

  const countries = {}
  const display = new Map()
  const addCountry = (name, cc) => {
    if (name) countries[key(name)] = cc
  }
  const info = rows("countryInfo").map((row) => row.split("\t"))
  for (const row of info) {
    const cc = row[0]
    for (const language of ["en", ...row[15].split(",").slice(0, 3)]) {
      if (!/^[a-z]{2,3}(-[A-Z]{2})?$/.test(language)) continue
      if (!display.has(language))
        display.set(language, new Intl.DisplayNames(language, { type: "region", fallback: "none" }))
      addCountry(display.get(language).of(cc), cc)
    }
  }
  for (const [cc, iso3, , , name] of info) for (const value of [cc, iso3, name]) addCountry(value, cc)
  Object.assign(countries, { uk: "GB", britain: "GB", greatbritain: "GB", uae: "AE", unitedstatesofamerica: "US" })

  const labels = new Map(rows("admin1CodesASCII").map((line) => line.split("\t").slice(0, 2)))
  const regions = [],
    regionIds = new Map()
  const towns = rows("cities500")
    .map((line) => {
      const [, name, ascii, alt, lat, lon, , kind, cc, , state, , , , people] = line.split("\t")
      const code = cc + "." + state
      if (!regionIds.has(code)) {
        regionIds.set(code, regions.length)
        regions.push({ cc, region: labels.get(code) ?? null })
      }
      return {
        name,
        ascii,
        alt,
        lat: Math.round(lat * scale),
        lon: Math.round(lon * scale),
        population: +people,
        region: regionIds.get(code),
        kind,
      }
    })
    .sort((a, b) => a.lat - b.lat)

  const entries = []
  for (const [id, { name, ascii, alt }] of towns.entries()) {
    const primary = key(name)
    const words = new Set([primary, key(ascii), ...alt.split(",").map(key)])
    words.delete("")
    for (const word of words) entries.push({ word, ref: word === primary ? id : ~id })
  }
  entries.sort((a, b) => (a.word < b.word ? -1 : a.word > b.word ? 1 : 0))

  // Keep fixed-width columns aligned. A negative reference identifies an alias.
  const header = Buffer.from(JSON.stringify({ countries, regions, sources }))
  const parts = [
    Uint32Array.of(towns.length, entries.length, header.length),
    Int32Array.from(entries, (e) => e.ref),
    Int32Array.from(towns, (t) => t.lat),
    Int32Array.from(towns, (t) => t.lon),
    Uint32Array.from(towns, (t) => t.population),
    Uint16Array.from(towns, (t) => t.region),
    Int8Array.from(towns, (t) => ({ PPLC: 4, PPLA: 2, PPLX: -4 })[t.kind] ?? 0),
  ].map((column) => Buffer.from(column.buffer))
  const raw = Buffer.concat([
    ...parts,
    header,
    Buffer.from(towns.map((t) => t.name).join("\n") + "\n"),
    Buffer.from(entries.map((e) => e.word).join("\n") + "\n"),
  ])
  const packed = zstdCompressSync(raw, { params: { [constants.ZSTD_c_compressionLevel]: 15 } })
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, filename), packed)
  console.log(
    JSON.stringify(
      {
        sources,
        countries: new Set(regions.map((r) => r.cc)).size,
        towns: towns.length,
        keys: entries.length,
        bytes: packed.length,
        raw: raw.length,
      },
      null,
      2,
    ),
  )
}

// Store all keys in one string. An array of a million short JS strings costs
// several times as much as their offsets, particularly in mixed scripts.
// Horizontal and diagonal neighbors on a QWERTY layout for substitution plausibility.
const adjacent = {
  q: "wa",
  w: "qeas",
  e: "wrsd",
  r: "etdf",
  t: "ryfg",
  y: "tugh",
  u: "yihj",
  i: "uojk",
  o: "ipkl",
  p: "ol",
  a: "qwsz",
  s: "weadzx",
  d: "ersfxc",
  f: "rtdgcv",
  g: "tyfhvb",
  h: "yugjbn",
  j: "uihknm",
  k: "iojlm",
  l: "opk",
  z: "asx",
  x: "sdzc",
  c: "dfxv",
  v: "fgcb",
  b: "ghvn",
  n: "hjbm",
  m: "jkn",
}

function strings(text, count) {
  const offsets = new Uint32Array(count + 1)
  for (let i = 0; i < count; i++) offsets[i + 1] = text.indexOf("\n", offsets[i]) + 1
  const get = (i) => text.slice(offsets[i], offsets[i + 1] - 1)
  get.len = (i) => offsets[i + 1] - offsets[i] - 1
  return get
}

function lowerBound(n, before) {
  let lo = 0
  while (lo < n) {
    const mid = (lo + n) >>> 1
    if (before(mid)) lo = mid + 1
    else n = mid
  }
  return lo
}

// Score a verified 1-edit match by edit mechanism and position.
function typoValue(q, target) {
  const d = target.length - q.length
  let i = 0
  while (i < q.length && i < target.length && q[i] === target[i]) i++
  let v
  if (d === 0) {
    v = isTransposition(q, target) ? 2.8 : adjacent[q[i]]?.includes(target[i]) ? 1.8 : 1.2
  } else if (d === 1) {
    const doubled =
      (i > 0 && target[i] === target[i - 1]) || (i + 1 < target.length && target[i] === target[i + 1])
    v = doubled ? 2.9 : 2.5
  } else {
    v = 1.0
  }
  return i === 0 ? v - 1.3 : v
}

export function openTowns(dir) {
  const data = zstdDecompressSync(readFileSync(join(dir, filename)))
  let at = data.byteOffset
  function take(Type, count) {
    const column = new Type(data.buffer, at, count)
    at += column.byteLength
    return column
  }
  const [count, size, headerBytes] = take(Uint32Array, 3)
  const refs = take(Int32Array, size)
  const lat = take(Int32Array, count),
    lon = take(Int32Array, count)
  const population = take(Uint32Array, count),
    region = take(Uint16Array, count),
    rank = take(Int8Array, count)
  const { countries, regions } = JSON.parse(
    data.toString("utf8", at - data.byteOffset, at - data.byteOffset + headerBytes),
  )
  const countryNames = new Map(Object.entries(countries))
  const country = (text) => countryNames.get(key(text))
  const text = data.toString("utf8", at - data.byteOffset + headerBytes)
  let end = 0
  for (let i = 0; i < count; i++) end = text.indexOf("\n", end) + 1
  const name = strings(text.slice(0, end), count),
    word = strings(text.slice(end), size)
  function place(id) {
    return {
      name: name(id),
      ...regions[region[id]],
      lon: lon[id] / scale,
      lat: lat[id] / scale,
      population: population[id],
    }
  }

  const heads = new Int32Array(1 << 18).fill(-1),
    links = new Int32Array(count * 2)
  const primary = new Uint32Array(count)
  function bucket(s, length, side) {
    const k = length >= 9 ? 4 : length >= 7 ? 3 : 2
    const start = side ? s.length - k : 0
    let h = length * 2 + side
    for (let i = start; i < start + k; i++) h = h * 131 + s.charCodeAt(i)
    return h & (heads.length - 1)
  }
  for (let i = 0; i < size; i++) {
    const id = refs[i]
    if (id < 0) continue
    primary[id] = i
    const s = word(i)
    if (s.length < 4) continue
    for (let side = 0; side <= 1; side++) {
      const b = bucket(s, s.length, side),
        slot = id * 2 + side
      links[slot] = heads[b]
      heads[b] = slot
    }
  }
  const states = new Set(regions.map((r) => foldSuggest(r.region ?? "")))

  function search(input, limit = 5) {
    if (typeof input !== "string" || limit <= 0) return []
    const abbreviation = /^[A-Z]{2,3}([, ]|$)/.test(input)
    const rawChunks = [],
      chunks = []
    for (const part of input.split(/[,،，、]/)) {
      const folded = foldSuggest(part)
      if (folded) {
        rawChunks.push(part)
        chunks.push(folded)
      }
    }
    if (chunks.length === 0 || chunks.length > 4) return []
    const hits = new Map()

    function lookup(
      rawFolded,
      state = "",
      land = "",
      rawOrig = rawFolded,
      isSplit = false,
      isComma = false,
      rawState = "",
    ) {
      const q = key(rawFolded),
        n = q.length
      if (!n || !/\p{L}/u.test(q)) return
      const cc = country(land || state)
      if (land && !cc) return
      const context = Boolean(state || land)
      if (chunks.length === 1 && state.length > 3 && !cc && !states.has(state)) return
      const mustCC = land ? cc : cc && state.length > 3 && !states.has(state) ? cc : null

      const rawLit = rawOrig.trimStart().toLowerCase()
      const rawLitTrim = rawLit.trimEnd()
      const trailSep = /[\s\-''’‘]$/.test(rawLit)
      const hasSep = trailSep || /[\s\-''’‘]/.test(rawLitTrim)
      const marked = /[^\x00-\x7f]/.test(rawLitTrim)
      const sepFolded = rawFolded + (trailSep ? " " : "")
      const localScript = /[^\p{Script=Latin}\p{N}]/u.test(q)
      const ctxBoost = !context
        ? 0
        : isSplit && !land && rawState.length <= 2 && /^[a-z]+$/.test(rawState)
          ? -3.0
          : 0.6

      function offer(i, match, target) {
        const ref = refs[i],
          alias = ref < 0,
          id = alias ? ~ref : ref
        const home = regions[region[id]]
        const countryMatch = cc === home.cc
        if (land && !countryMatch) return
        const regionMatch = Boolean(state && matchesRegion(home.cc, home.region ?? "", state))
        if (state && !regionMatch && !(countryMatch && !land)) return

        const prior = Math.log10(Math.max(500, population[id])) + rank[id] / 10
        const swap = match === "typo" && isTransposition(q, target)
        if (match === "typo" && !swap && !context && n <= 6 && prior < 4) return

        const tName = name(id)
        const tNameLower = tName.toLowerCase()
        let value
        if (match === "exact") {
          if (!alias) {
            if (!trailSep && tNameLower === rawLitTrim) {
              value = 6.5
            } else {
              value = 5
              if (trailSep) value -= 4.0
              else {
                if (marked) value -= 2.4
                if (foldSuggest(tName) !== rawFolded) value -= hasSep ? 2.4 : 1.0
              }
            }
            if (!context && !trailSep && !abbreviation) {
              if (n <= 4) value -= 1.4
              else if (n <= 6) value -= 0.7
              if (population[id] === 0) value -= 0.8
            }
          } else {
            value = trailSep ? 1.0 : 5
          }
        } else if (match === "prefix") {
          const comp = n / target.length
          value = isComma ? 1.0 + comp : 2.4 + comp * 2.0
          if (!alias && !tNameLower.startsWith(rawLit)) {
            if (foldSuggest(tName).startsWith(sepFolded)) {
              value -= marked ? 2.4 : 1.2
            } else {
              value -= (trailSep ? 4.0 : hasSep ? 2.4 : 1.0) + (marked ? 1.7 : 0.6)
            }
          }
        } else {
          value = typoValue(q, target)
          if (!alias) {
            if (isOneEdit(rawLitTrim, tNameLower)) value += 0.9
            else if (marked) value -= 1.0
          }
          if (!context) value -= 1.8
        }

        let aliasCost = abbreviation && n <= 3 ? -1 : n <= 4 && /^[a-z]+$/.test(q) ? 3.5 : 1.5
        if (alias) {
          if (localScript) aliasCost = 0.2
          else if (!context && !abbreviation && hasSep) aliasCost += 2.0
        }

        const score = prior + value - (alias ? aliasCost : 0) + ctxBoost
        if ((hits.get(id)?.score ?? -Infinity) >= score) return
        hits.set(id, { id, score, match, alias, context, countryMatch, regionMatch })
      }

      const start = lowerBound(size, (i) => word(i) < q)
      const allowShortPrefix = trailSep && rawLit.length >= 3
      for (let i = start; i < size; i++) {
        const target = word(i)
        if (!target.startsWith(q)) break
        const ref = refs[i]
        if (mustCC && regions[region[ref < 0 ? ~ref : ref]].cc !== mustCC) continue
        if (target === q) offer(i, "exact", target)
        else if (isSplit || (n < 3 && !allowShortPrefix)) break
        else if (ref >= 0 || localScript) offer(i, "prefix", target)
      }
      const allowTypo = context
        ? n >= 4 && (!/\d/.test(q) || (/[a-z]{3}/i.test(q) && (q.match(/\d/g)?.length ?? 0) <= 2))
        : n >= 5 && !/\d/.test(q)
      if (!allowTypo) return
      for (let length = n - 1; length <= n + 1; length++) {
        if (length < 4) continue
        for (let side = 0; side <= 1; side++) {
          for (let slot = heads[bucket(q, length, side)]; slot >= 0; slot = links[slot]) {
            const id = slot >>> 1
            if (mustCC && regions[region[id]].cc !== mustCC) continue
            const i = primary[id]
            if (word.len(i) !== length) continue
            const target = word(i)
            if (isOneEdit(q, target)) offer(i, "typo", target)
          }
        }
      }
    }

    if (chunks.length === 1) {
      lookup(chunks[0], "", "", rawChunks[0], false, false)
      // Split only on actual whitespace so hyphens/apostrophes stay inside place names.
      const rawTokens = rawChunks[0].trim().split(/\s+/)
      for (let i = 1; i < rawTokens.length; i++) {
        const rawLeft = rawTokens.slice(0, i).join(" ")
        const rawRight = rawTokens.slice(i).join(" ")
        lookup(foldSuggest(rawLeft), foldSuggest(rawRight), "", rawLeft, true, false, rawRight)
        if (i + 1 < rawTokens.length) {
          lookup(
            foldSuggest(rawLeft),
            foldSuggest(rawTokens[i]),
            foldSuggest(rawTokens.slice(i + 1).join(" ")),
            rawLeft,
            true,
            false,
            rawTokens[i],
          )
        }
      }
    } else {
      lookup(chunks[0], chunks[1] ?? "", chunks[2] ?? "", rawChunks[0], false, true)
      if (chunks.length >= 3) {
        lookup(chunks[0], "", chunks.slice(1).join(" "), rawChunks[0], false, true)
        lookup(chunks.slice(0, -1).join(" "), chunks.at(-1), "", rawChunks.slice(0, -1).join(","), false, true)
      }
      if (!country(chunks.at(-1)) && !country(chunks.slice(1).join(" "))) {
        lookup(chunks.join(" "), "", "", input, false, false)
      }
    }
    return [...hits.values()]
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(({ id, ...signals }) => ({ ...place(id), ...signals }))
  }

  function near(x, y) {
    const rad = Math.PI / 180,
      cos = Math.cos(y * rad)
    const start = lowerBound(count, (i) => lat[i] < y * scale)
    let best = Infinity,
      id
    for (const step of [-1, 1]) {
      for (let i = step === 1 ? start : start - 1; i >= 0 && i < count; i += step) {
        const dy = Math.sin(((lat[i] / scale - y) * rad) / 2) ** 2
        if (dy > best) break
        const h = dy + cos * Math.cos((lat[i] / scale) * rad) * Math.sin(((lon[i] / scale - x) * rad) / 2) ** 2
        if (h < best) {
          id = i
          best = h
        }
      }
    }
    return { ...place(id), distanceKm: 12742 * Math.asin(Math.sqrt(best)) }
  }
  return { search, near, country }
}
if (import.meta.main) {
  const [, , command, dir] = process.argv
  if (command !== "build" || !dir) throw Error("Expected build <output-directory>")
  build(dir)
}
