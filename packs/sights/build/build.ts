// node packs/sights/build/build.ts [worth=50] [most=600000] [index=900000] [only=US,MX] [out=packs/sights/dist]
//
// Makes the sights of every country (<out>/FR.bin), two indexes that say which country a name is in (<out>/index.bin for famous names, <out>/rare.bin) and the words that names are read with (<out>/words.bin).
//   worth  page views a year that every byte has to earn. A sight with its name takes about 14 bytes. A further name takes 3.6, and earns the views of the people who would type it
//   most   bytes a country's sights may take after brotli, if its pack leaves that much of 1,000,000. Where they don't fit, every byte has to earn more.
//          The pack is <out>/packs/FR.bin if there is one, made smaller for this, or else packs/dist/FR.bin
//   only   makes these countries and no index
//          The sights of the countries in APART are a file of their own, <out>/apart/US.bin, because their packs are full of hamlets that every byte would cost
//   index  bytes both indexes may take after brotli. The most viewed names go in, without those whose country the router finds by itself
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { createInterface } from "node:readline"
import { brotliCompressSync, constants } from "node:zlib"
import { hash, INDEX_BITS, packViews, printOf, STEP, KINDS } from "../format.ts"
import { keyMaker } from "../key.ts"
import { openRouter } from "../../router/src/index.ts"
import { countriesFor } from "../../join/choose.ts"
import { marked, openCities } from "../../join/marks.ts"
import { ALIAS, OTHER, SHARE, spoken } from "./share.ts"

const option = (name: string, otherwise: string) => process.argv.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1) ?? otherwise
const WORTH = +option("worth", "50"), MOST = +option("most", "600000"), INDEX_ROOM = +option("index", "900000"), ONLY = option("only", "").split(",").filter(Boolean), OUT = option("out", "packs/sights/dist")
// A country that moved to apart/ must not keep its old file.
if (!ONLY.length) for (const f of existsSync(OUT) ? readdirSync(OUT, { recursive: true }) as string[] : []) if (/^(apart\/)?\w+\.bin$/.test(f)) rmSync(`${OUT}/${f}`)
mkdirSync(`${OUT}/apart`, { recursive: true })
const squeeze = (bytes: Uint8Array) => brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length } })

/** Bytes that a sight and a further name take, after brotli. */
const SIGHT = 14, NAME = 3.6
/** Names with fewer views than this don't get into the index anyway. */
const LEAST_INDEX = 2500
/** The packs with the most to lose, in countries where people look up the most sights. */
const APART = ["US", "IN", "RU"], MOST_APART = 500_000
/** Views from which a name goes into the index that is always loaded. */
const FAMOUS = 30_000
/** The wrapper of format.ts, and what brotli loses by packing two unlike things as one. */
const SPARE = 3000
const words = JSON.parse(readFileSync("data/sights/words.json", "utf8"))
const keyOf = keyMaker(words)
const kinds = new Set(Object.values(words.words as Record<string, string>).map(keyOf))
type Sight = { lat: number; lng: number; views: number; country: string; statue: boolean; town: boolean; kind: number; name: string; rank: number; keys: Map<string, number>; written: Map<string, string> }
const sights = new Map<string, Sight>()
/** The names of towns and areas that the packs don't know. Famous ones are stored by all their names: Paris has to be weighed against what else is called パリ. */
const unknown = new Map<string, Set<string>>()
for (const l of readFileSync("data/sights/unknown.tsv", "utf8").trimEnd().split("\n")) { const [id, name] = l.split("\t"); (unknown.get(id) ?? unknown.set(id, new Set()).get(id)!).add(name) }
for (const l of readFileSync("data/sights/placed.tsv", "utf8").trimEnd().split("\n")) {
  const [id, lat, lng, views, group, country] = l.split("\t")
  const isTown = group === "town" || group.startsWith("area ")
  if (+views >= WORTH * SIGHT && (!isTown || +views >= FAMOUS || unknown.has(id))) sights.set(id, { lat: +lat, lng: +lng, views: +views, country, statue: group === "statue", town: isTown, kind: KINDS.indexOf(isTown ? (group === "town" ? "town" : "area") : group === "airport" || group === "station" ? "stop" : group === "nature" ? "nature" : "sight"), name: "", rank: 9, keys: new Map(), written: new Map() })
}
for await (const l of createInterface({ input: createReadStream("data/sights/names.tsv") })) {
  const [id, lang, alias, ...rest] = l.split("\t"), s = sights.get(id), name = rest.join(" ")
  if (!s || !name || name.length > 90) continue
  const base = lang.split("-")[0], own = !!spoken.get(s.country)?.has(base)
  if (alias === "0") {
    // Shown in English, else as written where it stands, else in any Latin script.
    const rank = lang === "en" ? 0 : lang === "mul" ? 1 : own && /\p{Script=Latin}/u.test(name) ? 2 : own ? 4 : /\p{Script=Latin}/u.test(name) ? 3 : 5
    if (rank < s.rank) [s.rank, s.name] = [rank, name.replace(/ \([^)]*\)$/, "")]
  }
  const share = (own ? 1 : (SHARE[base] ?? OTHER)) * (alias === "1" ? ALIAS : 1)
  if (s.town && s.views * share < FAMOUS && !unknown.get(id)?.has(name.replace(/ \([^)]*\)$/, ""))) continue
  const key = keyOf(name)
  if (key.replace(/[^\p{L}\p{N}]/gu, "").length < 2) continue
  // A statue isn't what the name of the person means: "Abraham Lincoln".
  if (s.statue && !key.split(" ").some((w) => kinds.has(w))) continue
  if (!s.written.has(key)) s.written.set(key, name)
  s.keys.set(key, Math.min(1, (s.keys.get(key) ?? 0) + share))
}

const varint = (out: number[], n: number) => { for (; n > 127; n = Math.floor(n / 128)) out.push((n % 128) | 128); out.push(n) }
const zigzag = (n: number) => (n < 0 ? -2 * n - 1 : 2 * n)
const byCountry = Map.groupBy([...sights.values()].filter((s) => s.name && (!s.town || s.keys.size)), (s) => s.country)
const router = openRouter(new Uint8Array(readFileSync("packs/router/dist/router.bin")).buffer)
const cities = openCities(new Uint8Array(readFileSync("packs/join/dist/cities.bin")).buffer)
/** For each name in the index, the countries that have a sight of this name, and the views it gets there. */
const index = new Map<number, Map<string, number>>()
const report: [string, number, number, number][] = []
const utf8 = new TextEncoder()
let asked = 0, knows = 0

/** Names of a sight that earn their bytes, most typed first. */
const further = (s: Sight, main: string, worth: number) => [...s.keys].filter(([key, share]) => key !== main && s.views * share >= worth * NAME).sort((a, b) => b[1] - a[1]).slice(0, 255).map(([key]) => key)
function pack(all: Sight[], worth: number) {
  const list = all.filter((s) => s.views >= worth * SIGHT).sort(byName)
  const lat: number[] = [], lng: number[] = [], views: number[] = [], sorts: number[] = [], counts: number[] = [], prints: number[] = [], halves: number[] = []
  let printed = 0
  for (const s of list) {
    varint(lat, Math.round((s.lat + 90) / STEP)); varint(lng, Math.round((s.lng + 180) / STEP))
    views.push(packViews(s.views))
    sorts.push(s.kind)
    const kept = further(s, keyOf(s.name), worth)
    counts.push(kept.length)
    for (const key of kept) {
      const print = printOf(key)
      prints.push(print & 255, (print >>> 8) & 255, (print >>> 16) & 255)
      if (printed++ & 1) halves[halves.length - 1] |= (print >>> 24) << 4
      else halves.push(print >>> 24)
    }
  }
  const streams = [utf8.encode(list.map((s) => s.name).join("\n")), ...[lat, lng, views, sorts, counts, prints, halves].map((s) => Uint8Array.from(s))]
  return { bytes: Buffer.concat([new Uint8Array(new Uint32Array([list.length, ...streams.map((s) => s.length)]).buffer), ...streams]), list, names: list.length + printed }
}
const byName = (a: Sight, b: Sight) => (a.name < b.name ? -1 : a.name > b.name ? 1 : b.views - a.views)
for (const [country, all] of byCountry) {
  if (ONLY.length && !ONLY.includes(country)) continue
  const apart = APART.includes(country), own = [`${OUT}/packs/${country}.bin`, `packs/dist/${country}.bin`].find((f) => existsSync(f))
  const room = apart ? MOST_APART : Math.min(MOST, 1_000_000 - SPARE - (own ? squeeze(readFileSync(own)).length : 0))
  if (room < 5000) throw Error(`${country}'s pack leaves no room`)
  let worth = WORTH, made = pack(all, worth), size = squeeze(made.bytes).length
  for (let tries = 0; size > room && tries < 14; tries++) {
    worth *= Math.max(1.03, (size / room) ** 1.2)
    made = pack(all, worth)
    size = squeeze(made.bytes).length
  }
  const { list } = made
  writeFileSync(`${OUT}/${apart ? "apart/" : ""}${country}.bin`, made.bytes)
  report.push([country, list.length, made.names, size])
  if (!ONLY.length) for (const s of list) {
    const main = keyOf(s.name)
    // The router is asked with a name as somebody writes it, not with its key.
    for (const [key, { share, name }] of new Map([[main, { share: 1, name: s.name }], ...[...s.keys].map(([k, share]) => [k, { share, name: s.written.get(k)! }] as const)])) {
      if (s.views * share < LEAST_INDEX) continue
      asked++
      // A famous name of a country in APART has to say that the second file is wanted, even if the router finds the country.
      if (!(apart && s.views * share >= FAMOUS) && countriesFor(router.route(name, 6), null, undefined, undefined, marked(name, cities).named).some((r) => r.country === country)) { knows++; continue }
      if (s.town && key === main && !s.keys.has(key)) continue
      const at = hash(key)[0] >>> (32 - INDEX_BITS), known = index.get(at) ?? index.set(at, new Map()).get(at)!
      known.set(country, Math.max(known.get(country) ?? 0, s.views * share))
    }
  }
}

report.sort((a, b) => b[3] - a[3])
if (ONLY.length) {
  console.log(report.map(([c, n, m, b]) => `${c} ${n}/${m} ${Math.round(b / 1000)}k`).join("  "))
  process.exit()
}

// The index: names in the order of their bits as gaps, their countries, and a bit for "and another country".
const codes = [...byCountry.keys()].sort((a, b) => byCountry.get(b)!.length - byCountry.get(a)!.length)
const number = new Map(codes.map((c, i) => [c, i]))
// More countries than two with a sight of one name say nothing about where it is.
const entries = [...index].map(([at, countries]) => ({ at, top: [...countries].sort((a, b) => b[1] - a[1]).slice(0, 2) })).sort((a, b) => b.top[0][1] - a.top[0][1])
function indexOf(from: number, to: number) {
  const gaps: number[] = [], who: number[] = [], more: boolean[] = []
  let last = 0
  for (const { at, top } of entries.slice(from, to).sort((a, b) => a.at - b.at)) {
    varint(gaps, at - last)
    last = at
    top.forEach(([c], i) => { who.push(number.get(c)!); more.push(i + 1 < top.length) })
  }
  const flags = new Uint8Array(Math.ceil(more.length / 8))
  more.forEach((m, i) => { if (m) flags[i >> 3] |= 1 << (i & 7) })
  const head = new Uint32Array([codes.length, to - from, gaps.length, who.length, flags.length])
  return Buffer.concat([new Uint8Array(head.buffer), utf8.encode(codes.join("")), Uint8Array.from(gaps), Uint8Array.from(who), flags])
}
const famous = entries.findIndex((e) => e.top[0][1] < FAMOUS)
const [head, headSize] = ((bytes) => [bytes, squeeze(bytes).length] as const)(indexOf(0, famous))
let count = entries.length, rare = indexOf(famous, count)
for (let size = squeeze(rare).length; size > INDEX_ROOM - headSize; size = squeeze(rare).length) rare = indexOf(famous, (count = famous + Math.floor((count - famous) * Math.min(0.995, (INDEX_ROOM - headSize) / size))))
const table = utf8.encode(JSON.stringify(words))
writeFileSync(`${OUT}/index.bin`, head)
writeFileSync(`${OUT}/rare.bin`, rare)
writeFileSync(`${OUT}/words.bin`, table)
const sum = (i: 1 | 2 | 3) => report.reduce((t, r) => t + r[i], 0)
console.log(`${[...sights.values()].filter((s) => s.town && s.keys.size).length} towns and areas have names that the packs don't know`)
console.log(`${sum(1)} sights with ${sum(2)} names in ${report.length} countries, ${sum(3)} bytes after brotli`)
console.log(`index: ${count} of ${entries.length} names, the last with ${Math.round(entries[count - 1].top[0][1])} views, ${headSize} bytes after brotli for the ${famous} famous ones, ${squeeze(rare).length} for the rest, and ${squeeze(table).length} of words. The router knew ${knows} of ${asked} by itself`)
console.log(report.slice(0, 30).map(([c, n, m, b]) => `${c} ${n}/${m} ${Math.round(b / 1000)}k`).join("  "))
