// node models/landmarks/build/build.ts [worth=50] [most=600000] [index=combined-byte-limit] [only=US,MX] [out=models/landmarks/dist]
//
// Makes the sights of every country (<out>/FR.bin), two indexes that say which country a name is in (<out>/index.bin for famous names, <out>/rare.bin) and the words that names are read with (<out>/words.bin).
//   worth  page views a year that every byte has to earn. A sight with its name takes about 14 bytes. A further name takes 3.6, and earns the views of the people who would type it
//   most   bytes a country's sights may take after brotli, if its pack leaves that much of 1,000,000. Where they don't fit, every byte has to earn more.
//          The pack is <out>/packs/FR.bin if there is one, made smaller for this, or else models/countries/dist/FR.bin
//   only   makes these countries and no index
//          The sights of the countries in APART are a file of their own, <out>/apart/US.bin, because their packs are full of hamlets that every byte would cost
//   index  optional combined Brotli limit. The front index uses one sixth, the rest goes to whole-name retrieval.
import { execFileSync } from "node:child_process"
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { createInterface } from "node:readline"
import { brotliCompressSync, constants } from "node:zlib"
import { packViews, printOf, STEP, KINDS } from "../format.ts"
import { keyMaker } from "../key.ts"
import { ALIAS, OTHER, SHARE, spoken } from "./share.ts"

const option = (name: string, otherwise: string) => process.argv.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1) ?? otherwise
const WORTH = +option("worth", "50"), MOST = +option("most", "600000"), INDEX_ROOM = +option("index", "1080000"), ONLY = option("only", "").split(",").filter(Boolean), OUT = option("out", "models/landmarks/dist")
// A country that moved to apart/ must not keep its old file.
if (!ONLY.length) for (const f of existsSync(OUT) ? readdirSync(OUT, { recursive: true, encoding: "utf8" }).sort() : []) if (/^(apart\/)?\w+\.bin$/.test(f)) rmSync(`${OUT}/${f}`)
mkdirSync(`${OUT}/apart`, { recursive: true })
const squeeze = (bytes: Uint8Array) => brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length } })

/** Bytes that a sight and a further name take, after brotli. */
const SIGHT = 14, NAME = 3.6
/** The packs with the most to lose, in countries where people look up the most sights. */
const APART = ["US", "IN", "RU"], MOST_APART = 500_000
/** Keep alternate names of prominent towns even when the town pack already knows them. */
const FAMOUS = 30_000
/** The wrapper of format.ts, and what brotli loses by packing two unlike things as one. */
const SPARE = 3000
const words = JSON.parse(readFileSync("datasets/sights/words.json", "utf8"))
const keyOf = keyMaker(words)
const kinds = new Set(Object.values(words.words as Record<string, string>).map(keyOf))
type Sight = { lat: number; lng: number; views: number; country: string; statue: boolean; town: boolean; kind: number; name: string; rank: number; keys: Map<string, number> }
const sights = new Map<string, Sight>()
/** The names of towns and areas that the packs don't know. Famous ones are stored by all their names: Paris has to be weighed against what else is called パリ. */
const unknown = new Map<string, Set<string>>()
for (const l of readFileSync("datasets/sights/unknown.tsv", "utf8").trimEnd().split("\n")) { const [id, name] = l.split("\t"); (unknown.get(id) ?? unknown.set(id, new Set()).get(id)!).add(name) }
for (const l of readFileSync("datasets/sights/placed.tsv", "utf8").trimEnd().split("\n")) {
  const [id, lat, lng, views, group, country] = l.split("\t")
  const isTown = group === "town" || group.startsWith("area ")
  if (+views >= WORTH * SIGHT && (!isTown || +views >= FAMOUS || unknown.has(id))) sights.set(id, { lat: +lat, lng: +lng, views: +views, country, statue: group === "statue", town: isTown, kind: KINDS.indexOf(isTown ? (group === "town" ? "town" : "area") : group === "airport" || group === "station" ? "stop" : group === "nature" ? "nature" : "sight"), name: "", rank: 9, keys: new Map() })
}
for await (const l of createInterface({ input: createReadStream("datasets/sights/names.tsv") })) {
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
  s.keys.set(key, Math.min(1, (s.keys.get(key) ?? 0) + share))
}

const varint = (out: number[], n: number) => { for (; n > 127; n = Math.floor(n / 128)) out.push((n % 128) | 128); out.push(n) }
const zigzag = (n: number) => (n < 0 ? -2 * n - 1 : 2 * n)
const byCountry = Map.groupBy([...sights.values()].filter((s) => s.name && (!s.town || s.keys.size)), (s) => s.country)
const report: [string, number, number, number][] = []
const utf8 = new TextEncoder()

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
  const apart = APART.includes(country), own = [`${OUT}/packs/${country}.bin`, `models/countries/dist/${country}.bin`].find((f) => existsSync(f))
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
}

report.sort((a, b) => b[3] - a[3])
if (ONLY.length) {
  console.log(report.map(([c, n, m, b]) => `${c} ${n}/${m} ${Math.round(b / 1000)}k`).join("  "))
  process.exit()
}

const table = utf8.encode(JSON.stringify(words))
writeFileSync(`${OUT}/words.bin`, table)
execFileSync(process.execPath, [`${import.meta.dirname}/rare-index.ts`, `dir=${OUT}`, `budget=${INDEX_ROOM}`], { stdio: "inherit" })
const sum = (i: 1 | 2 | 3) => report.reduce((t, r) => t + r[i], 0)
console.log(`${[...sights.values()].filter((s) => s.town && s.keys.size).length} towns and areas have names that the packs don't know`)
console.log(`${sum(1)} sights with ${sum(2)} names in ${report.length} countries, ${sum(3)} bytes after brotli`)
console.log(`Words: ${squeeze(table).length} bytes after brotli`)
console.log(report.slice(0, 30).map(([c, n, m, b]) => `${c} ${n}/${m} ${Math.round(b / 1000)}k`).join("  "))
