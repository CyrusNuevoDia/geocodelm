// node models/countries/rules/europe/score.ts [packs=<folder>] [only=<ISO,ISO>] [--misses[=<text in "set country kind">]] [--held]
//
// Scores each pack with its country given: right means that the first answer is close enough. Three sets (rows.ts), each again with one slip
// of the fingers in a word, and then how sure the packs are of right answers, wrong ones, places of other countries and things that are no place.
import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { fold, random, typo } from "../../../../evals/noise.ts"
import { distanceKm } from "../../../../evals/places.ts"
import { bootstrap, meanOfGroups, percent, wilson } from "../../../../evals/stats.ts"
import { openPack, type Found } from "../../engine/index.ts"
import { OWN } from "./countries.ts"
import { type Row, searches } from "./rows.ts"

const option = (name: string) => process.argv.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1)
const folder = option("packs") ?? "datasets/packs/europe/dist"
const held = process.argv.includes("--held")
const misses = process.argv.find((a) => a.startsWith("--misses"))
if (held && misses) throw new Error("the held half is never listed")
const countries = option("only")?.split(",") ?? OWN
const rows = searches(held).filter((r) => countries.includes(r.country))

/** One slip in a word of four letters or more, as a slip in "ul." or in a postcode is another kind of fault. */
function slip(query: string) {
  const next = random(`packs europe ${query}`)
  const words = [...query.matchAll(/\p{L}{4,}/gu)]
  if (!words.length) return
  const word = words[Math.floor(next() * words.length)]
  return query.slice(0, word.index) + typo(word[0], next) + query.slice(word.index + word[0].length)
}

type Judged = Row & { slipped: boolean; hits: Found[]; right: boolean; among: boolean }
const judged: Judged[] = []
const [others, blanks, times, missing] = [[] as number[], [] as number[], [] as number[], [] as string[]]
const texts = ["blanks", "blanks-more"].flatMap((f) => JSON.parse(readFileSync(`evals/forward/${f}.json`, "utf8")).nonplaces as { text: string }[])
  .map((b) => b.text).filter((t) => (createHash("sha256").update(`blanks:${fold(t) || t}`).digest()[0] % 2 === 1) === held)
for (const country of countries) {
  const path = `${folder}/${country}.bin`
  if (!existsSync(path)) { missing.push(country); continue }
  const file = readFileSync(path)
  const pack = openPack(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer)
  const ask = (query: string) => {
    const began = performance.now()
    const hits = pack.find(query)
    times.push(performance.now() - began)
    return hits
  }
  for (const row of rows.filter((r) => r.country === country))
    for (const query of [row.query, slip(row.query)]) {
      if (!query) continue
      const hits = ask(query)
      const right = hits.map((h) => distanceKm(h.lat, h.lng, row.lat, row.lng) <= row.km)
      judged.push({ ...row, query, slipped: query !== row.query, hits, right: !!right[0], among: right.includes(true) })
    }
  // Every fortieth search about another country, and every fourth thing that is no place.
  const shift = country.charCodeAt(0) + country.charCodeAt(1)
  for (const r of rows.filter((r, i) => r.country !== country && (i + shift) % 40 === 0)) others.push(ask(r.query)[0]?.confidence ?? 0)
  for (const t of texts.filter((_, i) => (i + shift) % 4 === 0)) blanks.push(ask(t)[0]?.confidence ?? 0)
}
if (missing.length) console.log(`no pack for ${missing.join(" ")}`)

function line(label: string, of: Judged[]) {
  const right = of.filter((r) => r.right).length
  console.log(`  ${label.slice(0, 46).padEnd(48)}${percent(right / of.length).toFixed(1).padStart(6)}%  ${`(${right}/${of.length})`.padEnd(13)}${wilson(right, of.length).padEnd(15)} among five ${percent(of.filter((r) => r.among).length / of.length).toFixed(1)}`)
}
const show = (h?: Found) => (h ? `${[h.name, h.region].filter(Boolean).join(", ")} [${h.kind} ${h.lat.toFixed(2)},${h.lng.toFixed(2)} sure ${h.confidence.toFixed(2)} covered ${h.covered}]` : "nothing")
console.log(`${folder}, ${held ? "held" : "tuning"} half, country given`)
for (const slipped of [false, true])
  for (const set of ["regional", "real", "written"]) {
    const of = judged.filter((r) => r.set === set && r.slipped === slipped)
    if (!of.length) continue
    console.log(`\n${set}${slipped ? ", misspelt" : ""}`)
    line("ALL", of)
    const scored = of.map((r) => ({ group: r.kind, item: `${r.lat.toFixed(2)},${r.lng.toFixed(2)}`, value: +r.right }))
    console.log(`  ${"MEAN OVER KINDS".padEnd(48)}${percent(meanOfGroups(scored)).toFixed(1).padStart(6)}%  ${"".padEnd(13)}${bootstrap(scored)}`)
    for (const key of ["kind", "country", "source"] as const) {
      const groups = [...Map.groupBy(of, (r) => r[key])].sort((a, b) => b[1].length - a[1].length)
      if (groups.length > 1) for (const [name, these] of groups) line(name, these)
    }
  }
const above = (label: string, of: number[]) => of.length && console.log(`  ${`${label} (${of.length})`.padEnd(40)}${[0.3, 0.5, 0.7, 0.9].map((c) => percent(of.filter((x) => x >= c).length / of.length).toFixed(1).padStart(7)).join("")}`)
console.log(`\n${"share with a confidence of at least".padEnd(42)}    0.3    0.5    0.7    0.9`)
const sure = (of: Judged[]) => of.map((r) => r.hits[0]?.confidence ?? 0)
above("right", sure(judged.filter((r) => r.right)))
above("wrong", sure(judged.filter((r) => !r.right)))
above("places of other countries here", others)
above("not a place", blanks)
const middle = (share: number) => times.sort((a, b) => a - b)[Math.floor(share * (times.length - 1))]?.toFixed(2)
console.log(`\na search: ${middle(0.5)} ms at the median, ${middle(0.95)} at 95%`)

if (misses) {
  const wanted = misses.split("=")[1] ?? ""
  console.log("\nMISSES")
  for (const r of judged.filter((r) => !r.right && `${r.set}${r.slipped ? " misspelt" : ""} ${r.country} ${r.kind}`.includes(wanted)))
    console.log(`${r.set.slice(0, 4)}${r.slipped ? "~" : ""} ${r.country} [${r.kind.slice(0, 18)}] ${r.query} (${r.lat.toFixed(2)},${r.lng.toFixed(2)}) -> ${show(r.hits[0])}${r.among ? `  | right: ${show(r.hits.find((h) => distanceKm(h.lat, h.lng, r.lat, r.lng) <= r.km))}` : ""}`)
}
