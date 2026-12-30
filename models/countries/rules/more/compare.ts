// node models/countries/rules/more/compare.ts <before folder> <after folder> <ISO>... [--lists] [--final]
//
// Asks two folders of packs the same tuning searches, with the country given, and counts what each country gains and loses.
// The sets are those of models/countries/engine/others.ts, evals/countries/test, and written.txt here. Real addresses are only scored by evals/countries/judge/score.ts.
// --final scores the other half of written.txt, once, at the end.
import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { cases, isHeld, moreCases } from "../../../../evals/cases.ts"
import { distanceKm, loadPlaces } from "../../../../evals/places.ts"
import { percent, wilson } from "../../../../evals/stats.ts"
import { openPack, type Found, type Pack } from "../../engine/index.ts"
import { isHeld as isHeldRow, rows } from "../../../../evals/countries/test/rows.ts"

const [before, after, ...rest] = process.argv.slice(2)
const wanted = new Set(rest.filter((a) => !a.startsWith("--")))
const [lists, final] = [rest.includes("--lists"), rest.includes("--final")]
type Row = { set: string; query: string; lat: number; lng: number; km: number; country: string }

const cells = new Map<string, { lat: number; lng: number; country: string }[]>()
for (const p of loadPlaces()) { const at = `${Math.round(p.lat)},${Math.round(p.lng)}`; cells.get(at)?.push(p) ?? cells.set(at, [p]) }
const countryAt = (lat: number, lng: number) => {
  let best = { far: Infinity, country: "" }
  for (const y of [-1, 0, 1]) for (const x of [-1, 0, 1]) for (const p of cells.get(`${Math.round(lat) + y},${Math.round(lng) + x}`) ?? []) {
    const far = distanceKm(lat, lng, p.lat, p.lng)
    if (far < best.far) best = { far, country: p.country }
  }
  return best.country
}
/** One place's searches are all in one half, so that a fix for one can't show in the other. */
export const isFinal = (country: string, at: string) => createHash("sha256").update(`written:${country}:${at}`).digest()[0] % 2 === 1
const written: Row[] = []
let country = ""
for (const line of readFileSync(new URL("written.txt", import.meta.url), "utf8").split("\n")) {
  if (/^[A-Z]{2}$/.test(line)) country = line
  const [at, ...queries] = line.split("|")
  if (queries.length && isFinal(country, at) === final) for (const query of queries) written.push({ set: "written here", query, lat: +at.split(",")[0], lng: +at.split(",")[1], km: 25, country })
}
const made = readFileSync("datasets/bench/dev.jsonl", "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)).filter((r) => Number.isFinite(r.lat) && r.query && r.kind !== "reverse").map((r) => ({ set: r.kind as string, query: r.query as string, lat: r.lat as number, lng: r.lng as number, km: 25 }))
const real = [...cases, ...moreCases()].filter((c) => !isHeld(c.query) && !c.kind.startsWith("reverse")).map((c) => ({ set: "real searches", query: c.query, ...c.truth }))
const regional = rows.filter((r) => !isHeldRow(r)).map((r) => ({ set: "evals/countries/test", query: r.query, lat: r.lat, lng: r.lng, km: r.km, country: r.country }))
const asked: Row[] = (final ? written : [...[...made, ...real].map((r) => ({ ...r, country: countryAt(r.lat, r.lng) })), ...regional, ...written]).filter((r) => wanted.has(r.country))

const opened = new Map<string, Pack | null>()
const packOf = (folder: string, country: string) => {
  const path = `${folder}/${country}.bin`
  if (!opened.has(path)) {
    const file = existsSync(path) && readFileSync(path)
    opened.set(path, file ? openPack(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer) : null)
  }
  return opened.get(path)
}
const judge = (folder: string, r: Row) => {
  const hit = packOf(folder, r.country)?.find(r.query, 1)[0]
  return { hit, right: !!hit && distanceKm(hit.lat, hit.lng, r.lat, r.lng) <= r.km }
}
const show = (h?: Found) => (h ? `${h.name}, ${h.region} ${h.lat},${h.lng} (${h.confidence})` : "nothing")
for (const country of wanted) {
  if (!packOf(before, country) || !packOf(after, country)) { console.log(`${country}: no pack`); continue }
  const judged = asked.filter((r) => r.country === country).map((r) => ({ ...r, a: judge(before, r), b: judge(after, r) }))
  console.log(`\n${country}${" ".repeat(21)}searches  before                  after                  gained  lost`)
  const line = (label: string, of: typeof judged) => {
    const [a, b] = [of.filter((r) => r.a.right).length, of.filter((r) => r.b.right).length]
    const cell = (n: number) => `${percent(n / of.length).toFixed(1).padStart(5)} (${wilson(n, of.length)})`.padEnd(24)
    console.log(`  ${label.padEnd(20)}${`${of.length}`.padStart(7)}   ${cell(a)}${cell(b)}${`${of.filter((r) => r.b.right && !r.a.right).length}`.padStart(5)}${`${of.filter((r) => r.a.right && !r.b.right).length}`.padStart(6)}`)
  }
  for (const [set, of] of Map.groupBy(judged, (r) => r.set)) line(set, of)
  if (!final) line("all but evals/countries/test", judged.filter((r) => r.set !== "evals/countries/test" && r.set !== "written here"))
  if (!lists) continue
  for (const r of judged.filter((r) => !r.b.right)) console.log(`    ${r.a.right ? "LOST" : "wrong"} ${r.set.slice(0, 18)} | ${r.query} (${r.lat.toFixed(2)},${r.lng.toFixed(2)}) -> ${show(r.b.hit)}${r.a.right ? `, before ${show(r.a.hit)}` : ""}`)
}
