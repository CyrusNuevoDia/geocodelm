// node packs/join/build/fit.ts [world=1] [write] : fits weights.ts on what collect.ts saved, five folds by text, for each way to join. `write` puts a new
// weights.ts in data/packs/join-packs.
//
// Only tuning rows. The router and the packs were tuned on most of them as well, so these scores flatter. packs/judge is the check that wasn't fitted on.
import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { choose, countriesFor, type Asked, type World } from "../choose.ts"
import { WORLDS } from "./worlds.ts"

type Row = { set: string; group: string; kind: string; query: string; country: string; lat?: number; km?: number; routes: { country: string; probability: number }[]; passes: number[]; world: (World & { off: number | null })[]; found: Record<string, any[] | null> }
const file = process.argv.find((a) => a.startsWith("from="))?.slice(5) ?? "data/packs/join-packs/seen-1.jsonl"
const rows: Row[] = readFileSync(file, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l))
const foldOf = (text: string) => createHash("sha256").update(`join:${text.toLowerCase()}`).digest()[0] % 5
const folds = rows.map((r) => foldOf(r.query))
const kindOf = (r: Row) => (r.set === "regions" ? `regions ${r.country}` : `${r.set} ${r.kind}`)
const sizes = new Map<string, number>()
for (const r of rows) sizes.set(kindOf(r), (sizes.get(kindOf(r)) ?? 0) + 1)
const weightOf = (r: Row) => 100 / Math.sqrt(Math.max(20, sizes.get(kindOf(r))!)) / 10

type Item = { x: number[]; right: boolean }[]
const isRight = (r: Row, place: any) => r.lat !== undefined && place.off !== null && place.off <= (r.km ?? 25)

/** Gradient steps with momentum on the chance that a right candidate wins. */
function fitRank(items: { item: Item; w: number }[], size: number) {
  let b = new Float64Array(size); const v = new Float64Array(size)
  b[0] = b[1] = 1; b[10] = -3
  const total = items.reduce((s, i) => s + i.w, 0)
  for (let step = 0; step < 600; step++) {
    const g = new Float64Array(size)
    for (const { item, w } of items) {
      let top = -Infinity
      const s = item.map(({ x }) => { let t = 0; for (let k = 0; k < size; k++) t += x[k] * b[k]; if (t > top) top = t; return t })
      let all = 0, good = 0
      for (let i = 0; i < s.length; i++) { s[i] = Math.exp(s[i] - top); all += s[i]; if (item[i].right) good += s[i] }
      for (let i = 0; i < s.length; i++) { const d = w * ((item[i].right ? s[i] / Math.max(good, 1e-12) : 0) - s[i] / all); for (let k = 0; k < size; k++) g[k] += d * item[i].x[k] }
    }
    for (let k = 0; k < size; k++) { v[k] = 0.9 * v[k] + (0.25 * g[k]) / total - 0.0002 * b[k]; b[k] += v[k] }
  }
  return [...b].map((x) => +x.toFixed(3))
}
/** Newton's method with a small ridge, for the chance that the winner is right. */
function fitSure(items: { x: number[]; y: number; w: number }[]) {
  const size = items[0].x.length, b = new Float64Array(size), total = items.reduce((s, i) => s + i.w, 0)
  for (let step = 0; step < 12; step++) {
    const g = new Float64Array(size), h = Array.from({ length: size }, () => new Float64Array(size))
    for (const { x, y, w } of items) {
      let t = 0
      for (let k = 0; k < size; k++) t += x[k] * b[k]
      const p = 1 / (1 + Math.exp(-t)), d = (w * (y - p)) / total, c = (w * p * (1 - p)) / total
      for (let k = 0; k < size; k++) { g[k] += d * x[k]; for (let m = 0; m <= k; m++) h[k][m] += c * x[k] * x[m] }
    }
    for (let k = 0; k < size; k++) { g[k] -= 0.001 * b[k]; h[k][k] += 0.001; for (let m = 0; m < k; m++) h[m][k] = h[k][m] }
    for (let k = 0; k < size; k++) for (let r = k + 1; r < size; r++) { const f = h[r][k] / h[k][k]; for (let m = k; m < size; m++) h[r][m] -= f * h[k][m]; g[r] -= f * g[k] }
    for (let k = size - 1; k >= 0; k--) { for (let m = k + 1; m < size; m++) g[k] -= h[k][m] * g[m]; g[k] /= h[k][k]; b[k] += g[k] }
  }
  return [...b].map((x) => +x.toFixed(3))
}

/** world -1 is none. bar is the index in passes: 0.02, 0.1, 0.2, 0.5, 0.8, or -1 for never refusing. */
type Way = { name: string; world: number; enough: number; most: number; bar: number }
function run(way: Way) {
  const cases = rows.map((r) => {
    const world = way.world < 0 ? null : r.world[way.world]
    const refused = way.bar >= 0 && !r.passes[way.bar]
    const open = countriesFor(refused ? [] : r.routes, refused ? null : world, way.enough, way.most)
    const asked: Asked[] = open.map((o) => ({ ...o, found: r.found[o.country] ?? [] }))
    const used = refused ? null : world
    return { asked, world: used, doubt: { passes: r.passes.reduce((a, b) => a + b, 0) / 5, text: r.query, silent: way.world >= 0 && !world }, packs: open.length }
  })
  const zero = new Array(12).fill(0)
  const items = cases.map(({ asked, world, doubt }, i) => ({ item: choose(asked, world, doubt, { rank: zero, sure: [] }).map((c) => ({ x: c.features, right: isRight(rows[i], c.place) })), w: weightOf(rows[i]) }))
  const usable = (i: number) => items[i].item.some((c) => c.right) && items[i].item.some((c) => !c.right)
  const answers: { right: boolean; confidence: number; answered: boolean }[] = []
  const sureItems = (rank: number[], i: number) => { const best = choose(cases[i].asked, cases[i].world, cases[i].doubt, { rank, sure: [] })[0]; return best && { x: best.sure, y: +isRight(rows[i], best.place), w: weightOf(rows[i]) * (rows[i].lat === undefined ? 3 : 1) } }
  for (let fold = 0; fold < 5; fold++) {
    const others = rows.map((_, i) => i).filter((i) => folds[i] !== fold)
    const rank = fitRank(others.filter(usable).map((i) => items[i]), 12)
    const sure = fitSure(others.map((i) => sureItems(rank, i)).filter((x) => !!x))
    for (let i = 0; i < rows.length; i++) if (folds[i] === fold) { const best = choose(cases[i].asked, cases[i].world, cases[i].doubt, { rank, sure })[0]; answers[i] = { answered: !!best, right: !!best && isRight(rows[i], best.place), confidence: best?.confidence ?? 0 } }
  }
  const packs = cases.reduce((s, c) => s + c.packs, 0) / rows.length
  return { answers, packs, all: () => { const every = rows.map((_, i) => i), rank = fitRank(every.filter(usable).map((i) => items[i]), 12); return { rank, sure: fitSure(every.map((i) => sureItems(rank, i)).filter((x) => !!x)) } } }
}

const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length)
/** Mean over kinds, or over countries for the regional rows. */
const over = (test: (r: Row) => boolean, value: (i: number) => number) => 100 * mean([...Map.groupBy(rows.keys().filter((i) => test(rows[i])), (i) => kindOf(rows[i])).values()].filter((g) => g.length >= 20).map((g) => mean(g.map(value))))
const real = (set: string) => (r: Row) => r.set === set && r.lat !== undefined && !/postcode only|region$/.test(r.kind)
const nothing = (r: Row) => r.set === "blanks" && r.kind === "not a place", fake = (r: Row) => r.kind === "fake"
const share = (test: (r: Row) => boolean, value: (i: number) => number) => 100 * mean(rows.keys().filter((i) => test(rows[i])).map(value).toArray())
function print(name: string, packs: number, a: { right: boolean; confidence: number; answered: boolean }[]) {
  const cut = (c: number) => `${share(nothing, (i) => +(a[i].confidence >= c && a[i].answered)).toFixed(0)}/${share((r) => r.lat !== undefined, (i) => +(a[i].right && a[i].confidence < c)).toFixed(1)}`
  const fakes = rows.keys().filter((i) => fake(rows[i])).map((i) => a[i].confidence).toArray().sort((x, y) => y - x), bar = fakes[Math.floor(fakes.length * 0.05)] ?? 0
  console.log(name.padEnd(44), packs.toFixed(2), ...["regions", "outside", "dev"].map((s) => over(real(s), (i) => +a[i].right).toFixed(1).padStart(6)), share((r) => r.set === "blanks" && r.kind === "real place", (i) => +a[i].right).toFixed(1).padStart(6), " dev over the 5% cut", over(real("dev"), (i) => +(a[i].right && a[i].confidence > bar)).toFixed(1), " non-places answered/real lost at 0.1 0.2 0.3 0.5:", cut(0.1), cut(0.2), cut(0.3), cut(0.5))
}
/** The packs first, and the world package only when they're less sure than `until`. Two sets of weights. */
function late(alone: ReturnType<typeof run>, both: ReturnType<typeof run>, until: number) {
  const asks = alone.answers.map((a) => a.confidence < until)
  return { share: mean(asks.map(Number)), answers: alone.answers.map((a, i) => (asks[i] ? both.answers[i] : a)), asks }
}
if (import.meta.main) {
  const option = (name: string) => process.argv.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1)
  const [chosen, enough, bar] = [Number(option("world") ?? 1), Number(option("enough") ?? 0.8), Number(option("bar") ?? -1)]
  console.log(`${rows.length} rows, ${WORLDS[chosen]}, until ${enough}`.padEnd(44), "packs  regions outside dev  blanks' places")
  print("country given", 1, rows.map((r) => { const f = r.found[r.country]?.[0]; return { answered: !!f, right: !!f && isRight(r, f), confidence: f?.confidence ?? 0 } }))
  WORLDS.forEach((w, i) => print(w, 0, rows.map((r) => ({ answered: !!r.world[i], right: !!r.world[i] && isRight(r, r.world[i]), confidence: r.world[i]?.confidence ?? 0 }))))
  const alone = run({ name: "packs alone", world: -1, enough, most: 3, bar }), both = run({ name: "with the world", world: chosen, enough, most: 3, bar })
  print("packs alone", alone.packs, alone.answers)
  print("both, always", both.packs, both.answers)
  for (const until of [0.5, 0.7, 0.8, 0.9, 0.95, 0.98]) {
    const l = late(alone, both, until)
    print(`world below ${until}: asked for ${(100 * l.share).toFixed(0)}%, real ${(100 * mean(rows.keys().filter((i) => rows[i].lat !== undefined && rows[i].set !== "dev").map((i) => +l.asks[i]).toArray())).toFixed(0)}%`, alone.packs, l.answers)
  }
  if (process.argv.includes("write")) {
    const weights = { ALONE: alone.all(), BOTH: both.all() }
    const fitted = [weights.ALONE.rank, weights.ALONE.sure, weights.BOTH.rank, weights.BOTH.sure]
    writeFileSync("data/packs/join-packs/weights.ts", readFileSync("packs/join/weights.ts", "utf8").replace(/(rank|sure): \[[^\]]*\]/g, (_, name) => `${name}: [${fitted.shift()!.join(", ")}]`))
    console.log(JSON.stringify(weights))
  }
}
