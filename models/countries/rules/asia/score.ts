// node models/countries/rules/asia/score.ts [packs=datasets/packs/asia/dist] [country=<ISO>] [--misses | --held]
//
// Scores our packs with the country given, on everything we have: the regional test, the same searches misspelt, Korea's own test,
// the searches in evals/forward/outside.ts that lie in our countries, and text that names no place there. --held gives totals only.
import { existsSync, readFileSync } from "node:fs"
import { isHeld as isHeldOutside } from "../../../../evals/cases.ts"
import { distanceKm } from "../../../../evals/places.ts"
import { bootstrap, meanOfGroups, percent, wilson } from "../../../../evals/stats.ts"
import { isHeld, rows } from "../../../../evals/countries/test/regional/rows.ts"
import { openPack, type Pack } from "./open.ts"
import { tuningRows, type Row } from "./try/rows.ts"

const option = (name: string) => process.argv.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1)
const [held, misses] = ["--held", "--misses"].map((f) => process.argv.includes(f))
const folder = option("packs") ?? "datasets/packs/asia/dist"
const wanted = (option("country") ?? "CN,JP,TW,HK,MO,KR").split(",")
const packs = new Map<string, Pack>()
for (const c of wanted) {
  const path = `${folder}/${c}.bin`
  if (!existsSync(path)) { console.log(`no pack for ${c}`); continue }
  const b = readFileSync(path), bytes = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
  const began = performance.now()
  packs.set(c, openPack(bytes))
  console.log(`${c} opens in ${(performance.now() - began).toFixed(0)} ms`)
}

const all: Row[] = tuningRows([...packs.keys()], held)

const times: number[] = []
const judged = all.map((r) => {
  const began = performance.now()
  const hits = packs.get(r.country)!.find(r.query)
  times.push(performance.now() - began)
  const right = hits.map((h) => distanceKm(h.lat, h.lng, r.lat, r.lng) <= r.km)
  return { ...r, hits, right: !!right[0], among: right.includes(true) }
})
type Judged = (typeof judged)[number]
const line = (label: string, of: Judged[]) => {
  const right = of.filter((r) => r.right).length
  console.log(`  ${label.slice(0, 46).padEnd(48)}${percent(right / of.length).toFixed(1).padStart(6)}%  ${`(${right}/${of.length})`.padEnd(12)}${wilson(right, of.length).padEnd(15)} among five ${percent(of.filter((r) => r.among).length / of.length).toFixed(1)}`)
}
for (const country of packs.keys()) for (const test of ["regional", "misspelt", "outside"]) {
  const of = judged.filter((r) => r.country === country && r.test === test)
  if (!of.length) continue
  console.log(`\n${country}, ${test}`)
  if (!held) for (const kind of new Set(of.map((r) => r.kind))) {
    const these = of.filter((r) => r.kind === kind)
    line(kind, these)
    if (misses) for (const r of these.filter((r) => !r.right)) console.log(`      ${r.query} (${r.lat.toFixed(2)},${r.lng.toFixed(2)} ${Math.round(r.km)}) -> ${r.hits.slice(0, 2).map((h) => `${h.name}, ${h.region} ${h.lat},${h.lng} [${h.kind} sure ${h.confidence} covered ${h.covered}]`).join("; ") || "nothing"}`)
  }
  if (test === "regional") {
    if (!held) for (const source of new Set(of.map((r) => r.source!))) line(`truth: ${source}`, of.filter((r) => r.source === source))
    if (of.length > 12) {
    const scored = of.map((r) => ({ group: r.kind, item: `${r.lat.toFixed(2)},${r.lng.toFixed(2)}`, value: +r.right }))
    console.log(`  ${"mean over kinds".padEnd(48)}${percent(meanOfGroups(scored)).toFixed(1).padStart(6)}%  ${"".padEnd(12)}${bootstrap(scored)}`)
    }
  }
  line("all", of)
}

// Text that isn't a place in the pack's country: other countries' searches and the blanks. The first number should be high, the second low.
const foreign = rows.filter((r) => isHeld(r) === held && !/^(CN|JP|TW|HK|MO|KR)$/.test(r.country)).map((r) => r.query)
const blanks: { blank?: string[] } | any = JSON.parse(readFileSync("evals/forward/blanks-more.json", "utf8"))
const lists = Object.values(blanks).filter(Array.isArray) as any[][]
const nothing = (lists[0] ?? []).map((b) => (typeof b === "string" ? b : b.query ?? b.text)).filter(Boolean).filter((q) => isHeldOutside(q) === held)
const middle = (l: number[], share = 0.5) => l.sort((a, b) => a - b)[Math.floor(share * (l.length - 1))] ?? 0
console.log("\nconfidence            right answers: median, lowest tenth   wrong answers: median   others' searches over 0.5   blanks over 0.5")
for (const [c, pack] of packs) {
  const mine = judged.filter((r) => r.country === c && r.hits.length), sure = (l: Judged[]) => l.map((r) => r.hits[0].confidence)
  const over = (l: string[]) => percent(l.filter((q) => (pack.find(q)[0]?.confidence ?? 0) > 0.5).length / l.length).toFixed(1)
  console.log(`  ${c.padEnd(20)}${middle(sure(mine.filter((r) => r.right))).toFixed(2)}, ${middle(sure(mine.filter((r) => r.right)), 0.1).toFixed(2)}`.padEnd(62), middle(sure(mine.filter((r) => !r.right))).toFixed(2).padEnd(23), `${over(foreign)}%`.padEnd(26), `${over(nothing)}% of ${nothing.length}`)
}
console.log(`\na search takes ${middle(times).toFixed(2)} ms at the median, ${middle(times, 0.95).toFixed(2)} at 95%, ${middle(times, 1).toFixed(1)} at most`)
