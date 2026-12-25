// node extras/text/test/score.ts <module or package> [--held] [--misses]
//
// Scores places(), candidates() and forward(text, { near, country }). The module exports open(), and a package has it in dist/index.js.
// What a package doesn't offer is skipped. --misses lists what went wrong, on the tuning half only. See README.md for what counts.
import { readFileSync, statSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { random } from "../../../bench/noise.ts"
import { distanceKm } from "../../../bench/places.ts"

const KM = 25
const args = process.argv.slice(2)
const [target] = args.filter((a) => !a.startsWith("--"))
const [held, misses] = ["--held", "--misses"].map((flag) => args.includes(flag))
if (!target || (held && misses)) {
  console.error("usage: node extras/text/test/score.ts <module or package> [--held | --misses]")
  process.exit(2)
}

type Stretch = { start: number; end: number }
type Mention = Stretch & { also: [number, number][]; name: string; country: string; lat: number; lng: number }
type TextRow = { test: "text"; kind: string; language: string; sample: string; frame: string; text: string; places: Mention[]; areas: (Stretch & { country: string })[] }
type SharedRow = { test: "shared"; kind: string; sample: string; frame: string; text: string; options: object; km: number; country: string; lat: number; lng: number }
type Answer = { name: string; country: string; lat: number; lng: number }
type Found = Stretch & Answer & { text: string }
type Geocoder = {
  forward?(text: string, options?: object): Answer | null
  candidates?(text: string, options?: object): Answer[]
  places?(text: string, options?: object): Found[]
}

const rows: (TextRow | SharedRow)[] = readFileSync(resolve(import.meta.dirname, `../../../data/text-test/${held ? "held" : "tuning"}.jsonl`), "utf8")
  .trimEnd().split("\n").map((line) => JSON.parse(line))
const path = resolve(target)
const { open } = await import(pathToFileURL(statSync(path).isDirectory() ? resolve(path, "dist/index.js") : path).href)
const geocoder: Geocoder = await open()

/** 95% range of a ratio, drawing whole wordings again and again: texts made from one wording stand or fall together. */
function range(parts: { frame: string; right: number; of: number }[]) {
  const groups = Object.values(Object.groupBy(parts, (p) => p.frame)).map((ps) => [ps!.reduce((n, p) => n + p.right, 0), ps!.reduce((n, p) => n + p.of, 0)])
  const next = random("range")
  const ratios: number[] = []
  for (let i = 0; i < 1000; i++) {
    let [right, of] = [0, 0]
    for (let j = 0; j < groups.length; j++) {
      const group = groups[Math.floor(next() * groups.length)]
      right += group[0]
      of += group[1]
    }
    if (of) ratios.push(right / of)
  }
  ratios.sort((a, b) => a - b)
  return [ratios[Math.floor(ratios.length * 0.025)], ratios[Math.floor(ratios.length * 0.975)]]
}
const percent = (n: number) => (100 * n).toFixed(1)
function rate(parts: { frame: string; right: number; of: number }[]) {
  const [right, of] = [parts.reduce((n, p) => n + p.right, 0), parts.reduce((n, p) => n + p.of, 0)]
  if (!of) return "     -              "
  const [low, high] = range(parts)
  return `${percent(right / of).padStart(5)} (${percent(low)}-${percent(high)})`.padEnd(20)
}
const by = <T>(list: T[], key: (t: T) => string) => Object.entries(Object.groupBy(list, key)) as [string, T[]][]

// ---- Several places in one text ----
const overlap = (a: Stretch, b: Stretch) => Math.min(a.end, b.end) - Math.max(a.start, b.start)

function judge(row: TextRow) {
  const all = geocoder.places!(row.text, {})
  for (const f of all)
    if (!(f.start >= 0 && f.end > f.start) || row.text.slice(f.start, f.end) !== f.text) throw new Error(`start, end and text don't agree: ${JSON.stringify({ start: f.start, end: f.end, text: f.text })}`)
  // Countries and regions are neither asked for nor held against anyone.
  const found = all.filter((f) => row.places.some((p) => overlap(f, p) > 0) || !row.areas.some((a) => overlap(f, a) > 0))
  const pairs = row.places.flatMap((p) => found.map((f) => ({ p, f, size: overlap(p, f) / Math.max(p.end - p.start, f.end - f.start) }))).filter((x) => x.size > 0).sort((a, b) => b.size - a.size)
  const matched = new Map<Mention, Found>()
  const taken = new Set<Found>()
  for (const { p, f } of pairs) if (!matched.has(p) && !taken.has(f)) { matched.set(p, f); taken.add(f) }
  const hits = [...matched]
  const exact = hits.filter(([p, f]) => [[p.start, p.end], ...p.also].some(([start, end]) => f.start === start && f.end === end)).length
  const located = hits.filter(([p, f]) => distanceKm(p.lat, p.lng, f.lat, f.lng) <= KM)
  return {
    row, frame: row.frame, asked: row.places.length, given: found.length, exact, overlapping: hits.length, located: located.length,
    areas: row.areas.filter((a) => all.some((f) => overlap(f, a) > 0 && f.country === a.country)).length,
    missed: row.places.filter((p) => !located.some(([q]) => p === q)).map((p) => {
      const f = matched.get(p)
      return `${row.text.slice(p.start, p.end)} -> ${f ? `${f.text}: ${f.name}, ${f.country}` : "nothing"}`
    }),
    extra: found.filter((f) => !taken.has(f)).map((f) => `${f.text}: ${f.name}, ${f.country}`),
  }
}

if (typeof geocoder.places === "function") {
  const judged = rows.filter((r) => r.test === "text").map((r) => judge(r as TextRow))
  const line = (name: string, of: typeof judged) => {
    const part = (right: "exact" | "overlapping" | "located", asked: "asked" | "given") => rate(of.map((j) => ({ frame: j.frame, right: j[right], of: j[asked] })))
    const whole = rate(of.map((j) => ({ frame: j.frame, right: +(j.located === j.asked && j.given === j.asked), of: 1 })))
    console.log(`${name.padEnd(16)}${String(of.length).padStart(5)}  ${whole}  ${(["located", "exact", "overlapping"] as const).map((k) => `${part(k, "given")} ${part(k, "asked")}`).join("  ")}`)
  }
  console.log(`Places in a text, ${held ? "held" : "tuning"} half. Percent, with the 95% range.`)
  console.log(`${"".padEnd(16)}texts  ${"whole text right".padEnd(20)}  ${["right place", "exact stretch", "any overlap"].map((s) => `${`${s}: precision`.padEnd(20).slice(0, 25)} ${"recall".padEnd(16)}`).join(" ")}`)
  line("all", judged)
  const [none, some] = [judged.filter((j) => !j.asked), judged.filter((j) => j.asked)]
  line("with places", some)
  console.log()
  for (const [kind, of] of by(some, (j) => j.row.kind)) line(kind, of)
  console.log()
  for (const [language, of] of by(judged, (j) => j.row.language)) line(language, of)
  console.log()
  for (const [sample, of] of by(some, (j) => j.row.sample)) line(sample, of)
  console.log(`\nTexts without a place that got an answer: ${rate(none.map((j) => ({ frame: j.frame, right: +(j.given > 0), of: 1 })))} of ${none.length}`)
  console.log(`Countries and regions also found, not part of any score above: ${rate(judged.map((j) => ({ frame: j.frame, right: j.areas, of: j.row.areas.length })))}`)
  if (misses) for (const j of judged) if (j.missed.length || j.extra.length) console.log(`\n[${j.row.language} ${j.row.kind}] ${j.row.text.replaceAll("\n", " / ")}\n   missed: ${j.missed.join("; ") || "-"}\n   extra: ${j.extra.join("; ") || "-"}`)
} else console.log("No places(), so nothing to score on texts.")

// ---- Shared names ----
const shared = rows.filter((r) => r.test === "shared") as SharedRow[]
const right = (row: SharedRow, a: Answer | null | undefined) => !!a && distanceKm(row.lat, row.lng, a.lat, a.lng) <= row.km
const ranked = shared.map((row) => {
  const list = geocoder.candidates?.(row.text, { ...row.options, limit: 5 })
  if (list && list.length > 5) throw new Error("candidates() went past its limit")
  const first = geocoder.forward ? geocoder.forward(row.text, row.options) : list?.[0]
  return { row, frame: row.frame, first: +right(row, first), five: list && +list.some((a) => right(row, a)), differs: list && +(first?.lat !== list[0]?.lat || first?.lng !== list[0]?.lng), answer: first }
})
console.log(`\nShared names, ${held ? "held" : "tuning"} half. Percent, with the 95% range.\n${"".padEnd(36)} rows  ${"first answer".padEnd(20)}  in the first five`)
// A few names are in the US list for several towns, with nothing to tell them apart, so one first answer can't suit every row.
const ceiling = (of: typeof ranked) => {
  const same = by(of, (r) => r.row.text + JSON.stringify(r.row.options)).map(([, rs]) => Math.max(...rs.map((r) => rs.filter((o) => right(r.row, o.row)).length)))
  const best = same.reduce((a, b) => a + b, 0)
  return best < of.length ? `   at most ${percent(best / of.length)} on the first answer` : ""
}
const lineShared = (name: string, of: typeof ranked) =>
  console.log(`${name.padEnd(36)}${String(of.length).padStart(5)}  ${rate(of.map((r) => ({ frame: r.frame, right: r.first, of: 1 })))}  ${geocoder.candidates ? rate(of.map((r) => ({ frame: r.frame, right: r.five!, of: 1 }))) : "no candidates()"}${ceiling(of)}`)
for (const [kind, of] of by(ranked, (r) => r.row.kind).sort()) lineShared(kind, of)
if (geocoder.candidates && geocoder.forward) console.log(`forward() and the first of candidates() differ on ${ranked.reduce((n, r) => n + r.differs!, 0)} of ${ranked.length}`)
if (misses) for (const r of ranked) if (!r.first) console.log(`[${r.row.kind}] ${r.row.text} ${JSON.stringify(r.row.options)} -> ${r.answer ? `${r.answer.name}, ${r.answer.country}` : "nothing"}`)
