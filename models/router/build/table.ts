// node --max-old-space-size=30000 models/router/build/table.ts [rows=310000] : how well a router does with names and rules alone, no network.
// It never becomes a file. `rows` is how many name and country pairs fit in 1 MB: 12 bits of print, about 1 for the bucket, 6 for the
// country and 1 for its share make 2.5 bytes, and the rest goes to the same postcodes as the router's. Scripts and the looks of postcodes are kept whole here.
// evals/countries/judge/score.ts can ask it too: MODULE=models/router/build/table.ts bash models/router/build/judge.sh
import { createHash } from "node:crypto"
import { createReadStream, readFileSync } from "node:fs"
import { createInterface } from "node:readline"
import { openKnown, words, type Word } from "../src/text.ts"

const most = +(process.argv.find((a) => a.startsWith("rows="))?.slice(5) ?? 310_000)
const codes = readFileSync("datasets/geonames/countryInfo.txt", "utf8").split("\n").filter((l) => l && l[0] !== "#").map((l) => l.split("\t")[0]).sort()
const idOf = new Map(codes.map((c, i) => [c, i]))
const lines = (path: string) => createInterface({ input: createReadStream(path) })

const TRUST: Record<string, number> = { C: 3, R: 1, D: 0.7, P: 1, A: 0.6, S: 0.05, X: 1 }
const small = new Map<string, Map<number, number>>()
for await (const line of lines("datasets/packs/router/names.tsv")) {
  const [name, kind, list] = line.split("\t")
  const pairs = list.split(" ").map((p) => [idOf.get(p.slice(0, 2)), 2 ** (+p.slice(3) / 4) * TRUST[kind]] as const)
  if (kind !== "C" && kind !== "R" && kind !== "X" && pairs.reduce((s, p) => s + p[1], 0) < 400) continue
  const key = kind === "X" ? `code ${name}` : name
  const people = small.get(key) ?? small.set(key, new Map()).get(key)!
  for (const [c, n] of pairs) if (c !== undefined) people.set(c, (people.get(c) ?? 0) + n)
}
const total = (m: Map<number, number>) => [...m.values()].reduce((a, b) => a + b, 0)
const ordered = [...small].map(([name, m]) => [name, m, total(m)] as const).sort((a, b) => b[2] ** 0.6 / (1 + b[1].size) - a[2] ** 0.6 / (1 + a[1].size))
const names = new Map<string, Map<number, number>>()
let pairs = 0
for (const [name, m, sum] of ordered) {
  const kept = new Map([...m].map(([c, n]) => [c, n / sum] as const).filter(([, q]) => q > 0.02).sort((a, b) => b[1] - a[1]).slice(0, 5))
  if ((pairs += kept.size) > most) break
  names.set(name, kept)
}
console.log(`${names.size} names of ${small.size} considered`)

// Postcodes: how each country's look, as a share of its codes. Scripts: whose places carry names in them.
const shape = (s: string) => s.replace(/\p{Nd}/gu, "9").replace(/\p{L}/gu, "a")
const shapes = new Map<string, Map<number, number>>(), codesIn = new Map<number, number>()
for await (const line of lines("datasets/geonames-postcodes/allCountries.txt")) {
  const [country, code] = line.split("\t", 2)
  const c = idOf.get(country)!
  codesIn.set(c, (codesIn.get(c) ?? 0) + 1)
  for (const w of words(code)) { const s = shape(w.text); const m = shapes.get(s) ?? shapes.set(s, new Map()).get(s)!; m.set(c, (m.get(c) ?? 0) + 1) }
}
for (const m of shapes.values()) { for (const [c, n] of m) m.set(c, n / codesIn.get(c)!); const s = total(m); for (const [c, n] of m) m.set(c, n / s) }
const scripts = new Map<number, Map<number, number>>()
const block = (s: string) => { const c = /[^\x00-\u024f\u1e00-\u206f]/u.exec(s); return c ? c[0].codePointAt(0)! >> 7 : -1 }
const people = new Map<number, number>()
for (const line of readFileSync("datasets/geonames/cities500.txt", "utf8").split("\n")) {
  const c = line.split("\t")
  if (!c[8]) continue
  const id = idOf.get(c[8])!
  people.set(id, (people.get(id) ?? 0) + Number(c[14]) ** 0.75)
}
const OWN: Record<string, string> = { "8": "RU UA BY BG RS MK KZ KG", "9": "RU", "7": "GR CY", "11": "IL", "12": "EG SA IR IQ SY JO LB AE PK MA DZ", "13": "PK IR", "96": "JP", "97": "JP KR", "28": "TH", "18": "IN NP" }
for (let b = 104; b < 320; b++) OWN[b] = "CN JP TW HK MO"
for (let b = 344; b < 432; b++) OWN[b] = "KR KP"
for (let b = 32; b < 36; b++) OWN[b] = "KR KP"
for (const [b, list] of Object.entries(OWN)) { const m = new Map(list.split(" ").map((c) => [idOf.get(c)!, people.get(idOf.get(c)!) ?? 1])); const s = total(m); scripts.set(+b, new Map([...m].map(([c, n]) => [c, n / s]))) }
const everyone = total(people)
const prior = Float64Array.from(codes, (_, c) => (people.get(c) ?? 1) / everyone)

type Row = { set: string; group: string; kind: string; query: string; country: string; lat?: number; lng?: number }
const rows: Row[] = readFileSync("datasets/packs/router/tuning.jsonl", "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)).filter((r: Row) => r.country)
const first = rows.map((r) => createHash("sha256").update(`router ${r.lat!.toFixed(2)},${r.lng!.toFixed(2)}`).digest()[0] % 2 === 0)
const { codes: haveCode } = openKnown(readFileSync("datasets/packs/router/known-0.bin"))
type Clue = [kind: number, share: Map<number, number>]
function clues(text: string): Clue[] {
  const list = words(text)
  const found: Clue[] = []
  const used = list.map((w) => new Uint8Array(w.cjk ? w.text.length : 1))
  const letters = list.reduce((s, w) => s + w.text.length, 0)
  for (let n = Math.min(6, list.length); n > 0; n--) for (let i = 0; i + n <= list.length; i++) {
    const run: Word[] = list.slice(i, i + n)
    if (run.some((_, k) => used[i + k].some((u) => u))) continue
    const w = run[0]
    const code = n === 1 && w.raw.length <= 4 && w.raw === w.raw.toUpperCase() ? names.get(`code ${w.text}`) : undefined
    const hit = code ?? names.get(run.map((x) => x.text).join(" "))
    if (!hit) continue
    found.push([run.map((x) => x.text).join("").length >= letters ? 0 : i + n === list.length ? 1 : 2, hit])
    for (let k = 0; k < n; k++) used[i + k].fill(1)
  }
  for (const [i, w] of list.entries()) if (w.cjk) for (let n = Math.min(8, w.text.length - 1); n > 1; n--) for (let at = 0; at + n <= w.text.length; at++) {
    const hit = used[i].subarray(at, at + n).every((u) => !u) && names.get(w.text.slice(at, at + n))
    if (hit) { found.push([2, hit]); used[i].fill(1, at, at + n) }
  }
  for (const w of list) if (/\p{Nd}/u.test(w.text) && w.text.length > 3) { const m = shapes.get(shape(w.text)); if (m) found.push([3, m]) }
  for (const [i, w] of list.entries()) {
    const joined = `${w.text}${list[i + 1]?.text}`
    for (const code of [w.text, w.text.length < 4 ? joined : ""]) if (/^[0-9]{3,5}$/.test(code)) { const have = haveCode(code); if (have.length) found.push([6, new Map(have.map((c) => [c, 1 / have.length]))]) }
  }
  const script = scripts.get(block(text))
  if (script) found.push([4, script])
  return found
}
const seen = rows.map((r) => clues(r.query))
const groupOf = (r: Row) => `${r.set} ${r.group}`
const w1 = [first, first.map((f) => !f)].map((half) => {
  const w = new Float64Array(rows.length)
  for (const these of Map.groupBy([...rows.keys()].filter((i) => half[i]), (i) => groupOf(rows[i])).values()) { const kinds = Map.groupBy(these, (i) => rows[i].kind); for (const k of kinds.values()) for (const i of k) w[i] = 1 / kinds.size / k.length }
  return w
})
const s = new Float64Array(codes.length)
function chances(clues: Clue[], w: number[]) {
  for (let c = 0; c < s.length; c++) s[c] = w[5] * Math.log(prior[c])
  for (const [kind, share] of clues) for (const [c, q] of share) s[c] += w[kind] * Math.log(1 + q / 0.01)
  let top = -Infinity, sum = 0
  for (const x of s) if (x > top) top = x
  for (let c = 0; c < s.length; c++) sum += s[c] = Math.exp(s[c] - top)
  for (let c = 0; c < s.length; c++) s[c] /= sum
  return s
}
const right = rows.map((r) => idOf.get(r.country)!)
const loss = (w: number[]) => rows.reduce((sum, _, i) => (w1[0][i] ? sum - w1[0][i] * Math.log(Math.max(1e-7, chances(seen[i], w)[right[i]])) : sum), 0)
let best = [1.5, 1.2, 0.8, 0.5, 1, 0.5, 1], low = loss(best)
for (const step of [0.4, 0.2, 0.1]) for (let moved = true; moved; ) { moved = false; for (let k = 0; k < best.length; k++) for (const sign of [-1, 1]) { const next = best.with(k, best[k] * (1 + sign * step)); const l = loss(next); if (l < low - 1e-5) { best = next; low = l; moved = true } } }
console.log("weights", best.map((x) => x.toFixed(2)).join(" "))
const ranks = rows.map((_, i) => { const p = chances(seen[i], best); return p.filter((x) => x > p[right[i]]).length })
for (const [label, half] of [["fitted on", 0], ["the other half", 1]] as const) {
  console.log(label.padEnd(40), "  first  in two in three")
  for (const group of new Set(rows.map(groupOf))) {
    const share = (n: number) => { let a = 0, b = 0; rows.forEach((r, i) => { if (groupOf(r) === group) { a += w1[half][i] * +(ranks[i] < n); b += w1[half][i] } }); return ((100 * a) / b).toFixed(1).padStart(8) }
    console.log(group.padEnd(40), share(1), share(2), share(3))
  }
}
const rank = Number(process.env.RANK ?? 1)
export const geocode = (text: string) => { const p = chances(clues(text), best); return { lat: 0, lng: 0, country: codes[[...p.keys()].sort((a, b) => p[b] - p[a])[rank - 1]] } }
