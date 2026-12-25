// Writes the index and bundles it with the code.
//
//     cloud/run cpu=4 memory=12 minutes=6 note=build-areas -- 'node extras/areas/build/build.ts <folder> <keys>'
import { execFileSync } from "node:child_process"
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { brotliCompressSync, constants } from "node:zlib"
import { GROWTH, openAreas, weigh } from "../src/index.ts"
import { fold } from "../src/sound.ts"
import { areas, learnParts, learnWords, towns } from "./names.ts"

const [dist = "extras/areas/dist", most = "30000"] = process.argv.slice(2)
const HERE = new URL("..", import.meta.url).pathname
/** A town is what people mean if it has this share of the area's people. New York has 45%, Québec 7%. */
const SHARE = 0.1
/** A town's other names count this much of its own. An area's count by how many of its names come down to the same key. */
const OTHER_TOWN = 0.1
const OFTEN = 5
/** How often a place is asked for grows more slowly than its people. */
const FAME = 0.25
/** An area with less than this share of a key's best one is left out. */
const FAINT = 0.02
/** A town that only sounds like the area matters from this size. */
const SIZEABLE = 3000

const boxes: Record<string, number[]> = JSON.parse(readFileSync("data/areas/boxes.json", "utf8"))
const codes = [...new Set(areas.map((a) => a.country))].sort()
const sorted = codes.flatMap((c) => {
  const own = areas.filter((a) => a.country === c)
  return [...own.filter((a) => a.kind === "country"), ...own.filter((a) => a.kind === "region").sort((a, b) => (a.name < b.name ? -1 : 1))]
})
const indexOf = new Map(sorted.map((a, i) => [a.id, i]))
const words = learnWords()
const parts = learnParts(words)
const wordList = [[...words].sort().join(" "), ...[...Map.groupBy(parts, ([, part]) => part)].map(([part, list]) => `${part} ${list.map(([w]) => w).sort().join(" ")}`)].join("\n")

const aliases = new Map<number, string[]>()
for (const line of readFileSync(`${HERE}build/aliases.txt`, "utf8").trim().split("\n")) {
  const [, code, name, list] = /^(\S+) (.+?): (.+)$/.exec(line)!
  const [country, region] = code.split(".")
  const same = (a: string) => fold(a) === fold(name)
  // Region codes differ between lists, so the name decides and the code only says which country.
  const i = sorted.findIndex((a) => a.country === country && (region ? a.kind === "region" && (same(a.name) || a.folds.includes(fold(name))) : a.kind === "country"))
  if (i < 0) throw Error(`no area called ${name} in ${country}`)
  aliases.set(i, list.split(", ").filter((a) => !a.includes(" ")).map((a) => fold(a).replaceAll(" ", "")))
}

function geometry() {
  const columns = Array.from({ length: 9 }, () => new Uint8Array(sorted.length))
  sorted.forEach((a, i) => {
    const [lat, lng, south, west, north, east] = boxes[a.id]
    const across = (x: number) => (((x % 360) + 540) % 360) - 180
    // A big area's middle needn't be exact, and rounder numbers pack better.
    const step = 2 ** Math.max(0, Math.floor(Math.log2(Math.min(north - south, (east - west + 360) % 360) / 0.0055 / 24)))
    const [y, x] = [lat, lng].map((v) => Math.round((v / 360) * 65536 / step) * step)
    const far = (d: number) => Math.min(255, Math.ceil(Math.log(Math.max(0, d) / 0.002 + 1) / Math.log(GROWTH)))
    const [yy, xx] = [(y / 65536) * 360, (x / 65536) * 360]
    const whole = ((east - west + 360) % 360) || 360
    const left = Math.max(0, (((lng - west) % 360) + 360) % 360)
    const values = [Math.round(4 * Math.log2(a.population + 1)), (y >> 8) & 255, y & 255, (x >> 8) & 255, x & 255, far(yy - south), far(left + across(xx - lng)), far(north - yy), far(whole - left - across(xx - lng))]
    values.forEach((v, c) => (columns[c][i] = v))
  })
  return Buffer.concat(columns)
}
const shape = geometry()
const letters = new Set("aiuptksfmnrl")
/** The rows of keys: how an area's own name relates to towns, then each other key behind its mark. */
function pack(own: string[], keys: Map<string, string>[]) {
  const names = sorted.map((a) => (a.kind === "country" ? `${a.country}${a.iso3}${a.name}` : a.name)).join("\n")
  const lists = sorted.map((_, i) => (own[i] === " " ? "." : own[i]) + [...keys[i]].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, mark]) => mark + k).join("") + (aliases.get(i) ?? []).map((a) => `=${a}`).join("")).join("\n")
  const text = Buffer.from([names, lists, wordList].join("\n\n"))
  const size = Buffer.alloc(4)
  size.writeUInt32LE(text.length)
  return Buffer.concat([size, text, shape])
}
const load = (bytes: Buffer) => openAreas(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer)
const none = sorted.map(() => " ")
const { keysOf } = load(pack(none, sorted.map(() => new Map())))
const keyOf = (name: string) => keysOf(name).key

// Every key an area could have, with the names that lead to it.
const wanted = sorted.map((a) => {
  const found = new Map<string, Set<string>>()
  for (const name of a.folds) {
    const key = keyOf(name)
    if (key && key !== keyOf(a.folds[0]) && !/[ ,!;=+*\n]/.test(key)) (found.get(key) ?? found.set(key, new Set()).get(key)!).add(name)
  }
  return found
})
// What the countries are called in the languages every browser has, which are the ones most people search in.
const MAIN = "ar bg bn ca cs da de el es et fa fi fr gu he hi hr hu id it ja kn ko lt lv ml mr ms nl no pl pt ro ru sk sl sr sv sw ta te th tr uk ur vi zh zh-Hant".split(" ")
const everyday = new Map(sorted.map((a, i) => [i, new Set(a.kind === "country" ? MAIN.flatMap((l) => { const { key, full } = keysOf(fold(new Intl.DisplayNames(l, { type: "region" }).of(a.country) ?? "")); return [key, full] }) : [])]))
const owners = new Map<string, { i: number; weight: number; own: boolean; spelled: Set<string> }[]>()
const own = (key: string, i: number, weight: number, isOwn: boolean, spelled: Iterable<string>) => (owners.get(key) ?? owners.set(key, []).get(key)!).push({ i, weight, own: isOwn, spelled: new Set(spelled) })
sorted.forEach((a, i) => {
  const people = a.population * (a.kind === "country" ? 3 : 1)
  own(keyOf(a.folds[0]), i, people, true, a.folds.filter((name) => keyOf(name) === keyOf(a.folds[0])))
  for (const [key, names] of wanted[i]) own(key, i, people * (everyday.get(i)!.has(key) ? 1 : Math.min(1, (OFTEN * names.size) / a.folds.length)), false, names)
})
// Keep only areas that someone could mean by the key, and see that the likeliest comes first.
const ahead = new Set<string>()
const finer: { i: number; full: string; names: string[] }[] = []
for (const [key, held] of owners) {
  const asked = (o: (typeof held)[number]) => o.weight * sorted[o.i].population ** (FAME - 1)
  held.sort((x, y) => asked(y) - asked(x))
  const [best] = held
  const others = held.slice(1).filter((o) => o.own || asked(o) >= FAINT * asked(best))
  // Names that lose here get a key of their own, vowels and all, if that tells them apart from everyone else's.
  const fuller = new Map<string, { i: number; score: number; names: string[] }>()
  for (const o of held) for (const [full, names] of Map.groupBy(o.spelled, (name) => keysOf(name).full)) {
    if (full === key || /[ ,!;=+*\n]/.test(full)) continue
    const a = sorted[o.i]
    const sure = everyday.get(o.i)!.has(full) || keysOf(a.folds[0]).full === full
    const score = a.population ** FAME * (a.kind === "country" ? 3 : 1) * (sure ? 1 : Math.min(1, (OFTEN * names.length) / a.folds.length))
    if (score > (fuller.get(full)?.score ?? 0)) fuller.set(full, { i: o.i, score, names })
  }
  for (const [full, { i, names }] of fuller) if (i !== best.i) finer.push({ i, full, names })
  for (const o of held) if (o !== best && !others.includes(o)) wanted[o.i].delete(key)
  const rank = (o: (typeof held)[number]) => weigh(sorted[o.i].population, sorted[o.i].kind === "country", o.own, false)
  if (others.some((o) => rank(o) > rank(best))) ahead.add(`${best.i} ${key}`)
}

for (const { i, full, names } of finer) {
  wanted[i].set(full, new Set(names))
  own(full, i, sorted[i].population * (sorted[i].kind === "country" ? 3 : 1), false, names)
}

// What towns do with those keys. The share is the largest over all towns with the key.
type Claim = { same: number; home: boolean; people: number }
const claims = new Map<string, Claim>()
for (const t of towns) t.folds.forEach((name, n) => {
  const people = Math.max(t.population, 100) * (n ? OTHER_TOWN : 1)
  const { key: short, full } = keysOf(name)
  for (const key of new Set([short, full])) for (const o of owners.get(key) ?? []) {
    const id = `${o.i} ${key}`
    const c = claims.get(id) ?? claims.set(id, { same: 0, home: false, people: 0 }).get(id)!
    const share = people / o.weight
    if (!o.spelled.has(name)) c.people = Math.max(c.people, people)
    else if (share > c.same) (c.same = share), (c.home = t.country === sorted[o.i].country)
  }
})
/** A country's own name always means the country. */
const markOf = (i: number, key: string, isOwn: boolean) => {
  const c = claims.get(`${i} ${key}`)
  if (!c) return " "
  if (c.same >= SHARE && !(isOwn && sorted[i].kind === "country")) return c.home ? "," : "!"
  return c.people >= SIZEABLE ? ";" : " "
}
const ownMarks = sorted.map((a, i) => markOf(i, keyOf(a.folds[0]), true))

const CHINESE = new Set(["CN", "TW", "HK", "MO", "JP"])
function worth(i: number, key: string, names: number) {
  const a = sorted[i]
  // Chinese characters don't sound like anything here, so each such name has a key to itself, however many people use it.
  const written = /\p{Script=Han}/u.test(key) ? (CHINESE.has(a.country) ? 6 : 2) : 1
  // Chinese characters take three bytes and hardly repeat. The rest shrink to under half.
  const bytes = 1.5 + (written > 1 ? 2.5 : 0.4) * key.length
  return (names * written * (a.kind === "country" ? 3 : 1) + (everyday.get(i)!.has(key) ? 20 : 0)) / bytes
}

// The keys that stand for the most names for their size go in first. A country's names count three times, and ties go to the area with more people.
const queue = wanted.flatMap((found, i) => [...found].map(([key, names]) => ({ i, key, worth: worth(i, key, names.size), people: sorted[i].population })))
queue.sort((a, b) => b.worth - a.worth || b.people - a.people)
const chosen: Map<string, string>[] = sorted.map(() => new Map())
for (const { i, key } of queue.slice(0, +most)) chosen[i].set(key, `${markOf(i, key, false)}${ahead.has(`${i} ${key}`) ? "+" : ""}${everyday.get(i)!.has(key) ? "*" : ""}`)

const bytes = pack(ownMarks, chosen)
mkdirSync(dist, { recursive: true })
writeFileSync(`${dist}/areas.bin`, bytes)
execFileSync("bun", ["build", `${HERE}src/index.ts`, "--minify", "--format=esm", "--target=browser", "--external=node:fs/promises", `--outfile=${dist}/index.js`], { stdio: ["ignore", "ignore", "inherit"] })
const squeeze = (b: Buffer) => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: b.length } }).length
const code = squeeze(readFileSync(`${dist}/index.js`))
const [names, lists] = bytes.subarray(4, 4 + bytes.readUInt32LE()).toString().split("\n\n")
console.log(`${dist}: ${queue.length} keys wanted, ${Math.min(+most, queue.length)} kept, ${words.size} words for sorts of area, ${parts.size} for parts of names. Brotli: code ${code}, data ${squeeze(bytes)} (names ${squeeze(Buffer.from(names))}, keys ${squeeze(Buffer.from(lists))}, words ${squeeze(Buffer.from(wordList))}, shapes ${squeeze(shape)}), together ${((code + squeeze(bytes)) / 1000).toFixed(1)} KB`)
console.log(`own names that mean a town: ${ownMarks.filter((m) => m === ",").length}, that sound like one: ${ownMarks.filter((m) => m === ";").length}`)

// How many of a tenth of all the names lead to their area, whether or not the test asks for them.
const index = load(bytes)
const tally = { right: 0, listed: 0, wrong: 0, none: 0 }
sorted.forEach((a, i) => { for (const name of a.folds.filter((_, n) => (n + i) % 10 === 0)) {
  const found = index.candidates(name, {}, 20)
  const is = (f?: (typeof found)[number]) => f?.country === a.country && f.name === a.name && f.kind === a.kind
  if (is(found[0])) tally.right++
  else if (found.some(is)) tally.listed++
  else if (found.length) tally.wrong++
  else tally.none++
} })
console.log("all names:", JSON.stringify(tally))
