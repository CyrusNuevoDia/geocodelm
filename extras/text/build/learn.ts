// node extras/text/build/learn.ts <package> <small package> [--misses]   ->   src/made/weights.ts
//
// The small one is any that can't tell Chinese characters of one sound apart. Chinese and Japanese are learned once with each.
// Learns what each fact in src/spans.ts is worth, from the tuning half of the test and from Chromium messages, which name no place.
// Everything printed is out of fold: a wording is judged by weights that never saw it.
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { random } from "../../../bench/noise.ts"
import { distanceKm } from "../../../bench/places.ts"
import { biggest, readNames } from "../src/names.ts"
import { FEATURES, heed, judge, keepCompany, pick, propose, score, type Span, WORTH_ASKING, WRITINGS } from "../src/spans.ts"
import { read } from "./files.ts"
import { messages } from "./messages.ts"

const [FOLDS, PULL, MESSAGES, SHOWN] = [5, 1, 300, -0.5]
/** A wrong place is worse than a missed one, and most text people have names no place at all. */
const WRONG = 2
const [names, small] = process.argv.slice(2, 4).map((folder) => readNames(read(folder)))
if (small.tells) throw Error("the second package is meant to be one without spellings")
type Row = { language: string; kind: string; frame: string; text: string; places: any[]; areas: any[]; flat?: boolean; small?: boolean }
const rows: Row[] = readFileSync("data/text-test/tuning.jsonl", "utf8").trimEnd().split("\n").map((line) => JSON.parse(line)).filter((r) => r.test === "text")
/** Nothing is learned from these, because the test has no texts in them: they only show how often ordinary words are taken for places. */
const UNSEEN = ["sv", "da", "nb", "fi", "cs", "hu", "ro", "uk", "el", "id", "vi", "ko", "hi", "he"]
for (const language of [...new Set(rows.map((r) => r.language)), ...UNSEEN]) {
  const next = random(`messages:${language}`)
  const plain = messages(language).filter((m, i) => i % 2 === 0 && m.length > 15 && m.length < 250 && !/[$<>{}|&]|Chrom|Google/.test(m))
  for (let i = 0; i < MESSAGES; i++) rows.push({ language, kind: "message", frame: `message ${language} ${i}`, text: plain[Math.floor(next() * plain.length)], places: [], areas: [] })
}
/** A third of the rows with capitals also come all small, and another third all in capitals, where that keeps every letter in its place. */
for (const [i, row] of rows.slice().entries()) {
  if (["ja", "zh", "ar", "ko", "hi", "tr"].includes(row.language) || i % 3 === 2) continue
  const text = i % 3 ? row.text.toUpperCase() : row.text.toLowerCase()
  if (text.length === row.text.length) rows.push({ ...row, text, flat: true })
}
for (const row of rows.slice()) if (["ja", "zh"].includes(row.language)) rows.push({ ...row, small: true })
const frames = [...new Set(rows.map((r) => r.frame))]
const next = random("folds")
const foldOf = new Map(frames.map((frame) => [frame, Math.floor(next() * FOLDS)]))

const near = ({ town }: Span, p: any) => !!town && distanceKm(town.lat, town.lng, p.lat, p.lng) <= 25
const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }) => a.start < b.end && b.start < a.end
const exact = (s: Span, p: any) => [[p.start, p.end], ...p.also].some(([start, end]) => s.start === start && (s.end === end || s.bare === end))
const started = performance.now()
const texts = rows.map((row) => ({ row, spans: propose(row.text, row.small ? small : names, biggest).spans, fold: foldOf.get(row.frame)! }))
type Text = (typeof texts)[number]
console.log(`${texts.length} texts, ${texts.reduce((n, t) => n + t.spans.length, 0)} spans in ${Math.round(performance.now() - started)} ms`)
const right = (t: Text, s: Span) => t.row.places.some((p) => exact(s, p) && (!s.town || near(s, p)))
console.log(`${texts.reduce((n, t) => n + t.row.places.length, 0)} places, of which ${texts.reduce((n, t) => n + t.row.places.filter((p) => t.spans.some((s) => overlaps(s, p) && (near(s, p) || (!s.town && exact(s, p))))).length, 0)} are among the spans`)

type Example = { x: number[]; y: number; w: number; script: number }
const dot = (x: number[], w: number[]) => x.reduce((sum, v, i) => sum + v * w[i], 0)
const fit = (examples: Example[]) => Array.from({ length: WRITINGS }, (_, script) => fitOne(examples.filter((e) => e.script === script)))
/** Logistic regression by Newton's method, pulled towards zero. */
function fitOne(examples: Example[]) {
  const D = FEATURES.length
  const weights = new Array<number>(D).fill(0)
  const loss = (weights: number[]) => examples.reduce((sum, { x, y, w }) => sum + w * Math.log1p(Math.exp(y ? -dot(x, weights) : dot(x, weights))), 0) + weights.reduce((sum, v, i) => sum + ((i ? PULL : 0.1) * v * v) / 2, 0)
  for (let round = 0, now = loss(weights); round < 30; round++) {
    const slope = weights.map((v, i) => -(i ? PULL : 0.1) * v)
    const curve = weights.map((_, i) => weights.map((_, j) => (i === j ? (i ? PULL : 0.1) : 0)))
    for (const { x, y, w } of examples) {
      const p = 1 / (1 + Math.exp(-dot(x, weights)))
      for (let i = 0; i < D; i++) {
        if (!x[i]) continue
        slope[i] += w * (y - p) * x[i]
        for (let j = 0; j < D; j++) curve[i][j] += w * p * (1 - p) * x[i] * x[j]
      }
    }
    for (let i = 0; i < D; i++) {
      const pivot = curve[i][i]
      for (let k = i + 1; k < D; k++) {
        const by = curve[k][i] / pivot
        if (!by) continue
        for (let j = i; j < D; j++) curve[k][j] -= by * curve[i][j]
        slope[k] -= by * slope[i]
      }
    }
    for (let i = D - 1; i >= 0; i--) {
      for (let j = i + 1; j < D; j++) slope[i] -= curve[i][j] * slope[j]
      slope[i] /= curve[i][i]
    }
    let size = 1
    const moved = () => weights.map((v, i) => v + size * slope[i])
    while (size > 1e-4 && loss(moved()) > now) size /= 2
    const next = moved()
    const then = loss(next)
    if (then > now - 1e-6) break
    weights.splice(0, D, ...next)
    now = then
  }
  return weights
}
const example = (t: Text, s: Span): Example => ({ x: s.features.slice(), y: +right(t, s), w: right(t, s) ? 1 : WRONG, script: s.script })
const examples = (of: Text[]) => of.flatMap((t) => t.spans.map((s) => example(t, s)))
/** First what each span is worth alone, then again with the company it keeps, and then what's left to decide once the package was asked. */
function train(of: Text[]) {
  for (const t of of) keepCompany(t.spans, t.spans.map(() => -1))
  const alone = fit(examples(of))
  for (const t of of) keepCompany(t.spans, t.spans.map((s) => score(s, alone)))
  const together = fit(examples(of))
  const asked: Example[] = []
  for (const t of of) for (const s of t.spans) {
    const answer = answersFor(t)[t.row.text.slice(s.start, s.bare)]
    if (answer === undefined || score(s, together) < WORTH_ASKING) continue
    const copy = { ...s, features: s.features.slice() }
    heed(copy, answer)
    asked.push({ ...example(t, copy), y: +(right(t, copy) && !!copy.town) })
  }
  return { alone, together, asked: fit(asked) }
}
const [answers, smallAnswers] = ["full", "small"].map((name): Record<string, any> => (existsSync(`data/text/answers-${name}.json`) ? JSON.parse(readFileSync(`data/text/answers-${name}.json`, "utf8")) : {}))
const answersFor = (t: Text) => (t.row.small ? smallAnswers : answers)
let [asks, unanswered] = [0, 0]
function use(weights: ReturnType<typeof train>, t: Text) {
  const spans = t.spans.map((s) => ({ ...s, features: s.features.slice() }))
  const scores = judge(t.row.text, spans, weights, (stretch) => {
    asks++
    const answer = answersFor(t)[stretch]
    if (answer === undefined) unanswered++
    return answer ?? null
  })
  return { spans, scores }
}
if (process.argv.includes("--list")) {
  const weights = train(texts.filter((t) => !UNSEEN.includes(t.row.language)))
  for (const name of ["full", "small"]) {
    const wanted = new Set(texts.filter((t) => !!t.row.small === (name === "small")).flatMap((t) => t.spans.filter((s) => score(s, weights.together) > WORTH_ASKING - 1).map((s) => t.row.text.slice(s.start, s.bare))))
    writeFileSync(`data/text/ask-${name}.json`, JSON.stringify([...wanted]))
  }
  process.exit()
}
const judged = new Map<Text, ReturnType<typeof use>>()
for (let fold = 0; fold < FOLDS; fold++) {
  const learned = train(texts.filter((t) => t.fold !== fold && !UNSEEN.includes(t.row.language)))
  for (const t of texts.filter((t) => t.fold === fold)) judged.set(t, use(learned, t))
}
console.log(`${(asks / texts.length).toFixed(2)} questions a text, ${unanswered} of ${asks} not in the file`)

const percent = (a: number, b: number) => (b ? ((100 * a) / b).toFixed(1) : "-").padStart(6)
function measure(of: typeof texts, least: number, list?: string[]) {
  let [asked, given, right, none, answered] = [0, 0, 0, 0, 0]
  for (const t of of) {
    const { spans, scores: s } = judged.get(t)!
    const chosen = pick(spans, s, least).map((i) => spans[i]).filter((f) => t.row.places.some((p) => overlaps(f, p)) || !t.row.areas.some((a) => overlaps(f, a)))
    const hits = t.row.places.filter((p) => chosen.some((f) => overlaps(f, p) && near(f, p))).length
    asked += t.row.places.length
    given += chosen.length
    right += hits
    if (!t.row.places.length) { none++; answered += +!!chosen.length }
    if (!list || (hits === t.row.places.length && chosen.length === hits)) continue
    const describe = (f: Span) => `${t.row.text.slice(f.start, f.end)} (${f.town?.name} ${f.town?.country} ${s[spans.indexOf(f)].toFixed(1)}: ${FEATURES.filter((_, k) => k && f.features[k]).join(", ")})`
    list.push(`[${t.row.language} ${t.row.kind}] ${t.row.text.replaceAll("\n", " / ").slice(0, 160)}\n   missed: ${t.row.places.filter((p) => !chosen.some((f) => overlaps(f, p) && near(f, p))).map((p) => { const f = spans.filter((s) => overlaps(s, p)).toSorted((a, b) => +exact(b, p) - +exact(a, p))[0]; return f ? describe(f) : `${t.row.text.slice(p.start, p.end)}, not proposed` }).join("; ") || "-"}\n   wrong: ${chosen.filter((f) => !t.row.places.some((p) => overlaps(f, p) && near(f, p))).map(describe).join("; ") || "-"}`)
  }
  return `precision ${percent(right, given)}  recall ${percent(right, asked)}  answered without a place ${percent(answered, none)} of ${none}`
}
const real = texts.filter((t) => t.row.kind !== "message" && !t.row.flat && !t.row.small)
const smaller = texts.filter((t) => t.row.small)
const flat = texts.filter((t) => t.row.flat && !UNSEEN.includes(t.row.language))
const ui = texts.filter((t) => t.row.kind === "message" && !t.row.flat && !t.row.small && !UNSEEN.includes(t.row.language))
const unseen = texts.filter((t) => UNSEEN.includes(t.row.language))
for (const least of [-2, -1.5, -1, -0.5, 0, 0.5, 1]) console.log(`least ${String(least).padStart(4)}: ${measure(real, least)}   messages ${measure(ui, least).slice(-14)}`)
for (const least of [-1, -0.5, 0]) console.log(`all small or all capitals, least ${least}: ${measure(flat.filter((t) => t.row.kind !== "message"), least)}   messages ${measure(flat.filter((t) => t.row.kind === "message"), least).slice(-14)}`)
for (const language of new Set(real.map((t) => t.row.language))) console.log(`${language}: ${measure(real.filter((t) => t.row.language === language), SHOWN)}   messages ${measure(ui.filter((t) => t.row.language === language), SHOWN).slice(-14)}`)
for (const language of ["ja", "zh"]) for (const least of [-1, -0.5, 0]) console.log(`${language} without spellings, least ${least}: ${measure(smaller.filter((t) => t.row.language === language && t.row.kind !== "message"), least)}   messages ${measure(smaller.filter((t) => t.row.language === language && t.row.kind === "message"), least).slice(-14)}`)
for (const language of UNSEEN) console.log(`${language}: messages ${measure(unseen.filter((t) => t.row.language === language), SHOWN).slice(-14)}`)
if (process.argv.includes("--misses")) { const list: string[] = []; measure(real.filter((t, i) => i % 2 === 0 || !t.row.places.length), SHOWN, list); console.log(list.join("\n")); const wrong: string[] = []; measure([...ui, ...unseen], SHOWN, wrong); console.log(`\nMessages\n${wrong.join("\n")}`) }

const learned = train(texts.filter((t) => !UNSEEN.includes(t.row.language)))
const print = (w: number[][]) => JSON.stringify(w.map((ws) => ws.map((v) => +v.toFixed(2))))
console.log(FEATURES.map((name, i) => `${name} ${learned.together.map((w) => w[i].toFixed(1)).join("/")} | ${learned.asked.map((w) => w[i].toFixed(1)).join("/")}`).join("; "))
writeFileSync("extras/text/src/made/weights.ts", `// Made by build/learn.ts, in the order of FEATURES in spans.ts.\nexport const ALONE = ${print(learned.alone)}\nexport const TOGETHER = ${print(learned.together)}\nexport const ASKED = ${print(learned.asked)}\n`)
