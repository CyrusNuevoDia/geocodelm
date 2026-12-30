// node evals/forward/score.ts <contender dir> [dev|test|dev-large|sealed] [--against <contender dir>] [processes=<n>]
//
// A contender is a dist/ folder whose index.js exports open(): { forward(text), reverse(lat, lng) }.
// Both return { lat, lng, name, region, country, confidence } or null. Everything it needs is in dist/.
// A package for one direction leaves the other method out, and is only scored on what it offers.
//
// The large sets hold ten times the rows and run on every core, so give the cloud job 16. Timings come from the small ones.
// sealed is for the final audit alone: score it once, when nothing will change any more.
import { readFileSync, readdirSync, realpathSync } from "node:fs"
import { resolve } from "node:path"
import { brotliCompressSync } from "node:zlib"
import { ALL_CORES, ask } from "../ask.ts"
import { distanceKm } from "../places.ts"
import { bootstrap, meanOfGroups, percent, printPairs, wilson, type Scored } from "../stats.ts"

const FORWARD_KM = 25
const REVERSE_KM = 3
const FAKES_ALLOWED = 0.05

// The confidence cut-off always comes from a dev set, so the final test never tunes anything.
const SETS: Record<string, { file: string; cutoffFrom: string; processes: number }> = {
  dev: { file: "bench/dev", cutoffFrom: "dev", processes: 1 },
  test: { file: "bench/test", cutoffFrom: "dev", processes: 1 },
  "dev-large": { file: "bench/dev-large", cutoffFrom: "dev-large", processes: ALL_CORES },
  sealed: { file: "sealed/sealed", cutoffFrom: "dev-large", processes: ALL_CORES },
}

type Row = { kind: string; sample?: string; query: string; lat: number; lng: number; weight?: number }
type Hit = { lat: number; lng: number; confidence: number } | null
type Answer = Row & { hit: Hit; ms: number; answered: boolean; right: boolean }

const args = process.argv.slice(2)
const [against] = args.includes("--against") ? args.splice(args.indexOf("--against"), 2).slice(1) : []
const processes = args.find((a) => a.startsWith("processes="))?.split("=")[1]
const [dir, split = "dev"] = args.filter((a) => !a.startsWith("processes="))
if (!dir || !SETS[split]) {
  console.error("usage: node evals/forward/score.ts <contender dir> [dev|test|dev-large|sealed] [--against <contender dir>] [processes=<n>]")
  process.exit(2)
}

async function run(dir: string, split: string) {
  const rows: Row[] = readFileSync(resolve(import.meta.dirname, `../../datasets/${SETS[split].file}.jsonl`), "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line))
  const { startup, results } = await ask<Hit>(dir, rows.map(({ kind, query }) => ({ kind, query })), +(processes ?? SETS[split].processes))
  return { startup, rows: rows.map((row, i) => ({ ...row, ...results[i], hit: results[i].hit ?? null })).filter((r) => !r.skipped) }
}

async function judge(dir: string) {
  const asked = await run(dir, split)
  const { cutoffFrom } = SETS[split]
  const dev = cutoffFrom === split ? asked : await run(dir, cutoffFrom)
  const fakes = dev.rows.filter((r) => r.kind === "fake").map((r) => r.hit?.confidence ?? -Infinity).sort((a, b) => b - a)
  const cutoff = fakes[Math.floor(fakes.length * FAKES_ALLOWED)]
  const rows: Answer[] = asked.rows.map((r) => {
    const answered = r.hit !== null && (r.kind === "reverse" || r.hit.confidence > cutoff)
    return { ...r, answered, right: answered && distanceKm(r.lat, r.lng, r.hit!.lat, r.hit!.lng) <= (r.kind === "reverse" ? REVERSE_KM : FORWARD_KM) }
  })
  return { startup: asked.startup, cutoff, rows }
}

const scored = (rows: Answer[], value = (r: Answer) => +r.right): Scored[] =>
  rows.map((r) => ({ group: `${r.kind}/${r.sample}`, item: `${r.kind}|${r.query}`, value: value(r), weight: r.weight }))
const forwardOf = (rows: Answer[]) => rows.filter((r) => r.kind !== "reverse" && r.kind !== "fake")
const quantile = (values: number[], q: number) => +values.sort((a, b) => a - b)[Math.floor((values.length - 1) * q)].toFixed(2)
const speed = (rs: Answer[]) => (rs.length ? { p50: quantile(rs.map((r) => r.ms), 0.5), p95: quantile(rs.map((r) => r.ms), 0.95) } : undefined)

const { startup, cutoff, rows } = await judge(dir)
const dist = realpathSync(resolve(dir, "dist"))
const sizes = readdirSync(dist, { withFileTypes: true, recursive: true })
  .filter((f) => f.isFile())
  .map((f) => readFileSync(resolve(f.parentPath, f.name)))
  .map((bytes) => Math.min(bytes.length, brotliCompressSync(bytes).length))

const kinds = [...new Set(rows.map((r) => r.kind))].filter((k) => k !== "fake")
const cells = <T>(cell: (of: Answer[]) => T) =>
  Object.fromEntries(kinds.map((k) => [k, Object.fromEntries(["uniform", "weighted"].map((s) => [s, cell(rows.filter((r) => r.kind === k && r.sample === s))]))]))
// Rows with weights aren't a plain share, so Wilson's method doesn't fit them.
const rangeOf = (of: Answer[]) => (of.some((r) => r.weight) ? bootstrap(scored(of)) : wilson(of.filter((r) => r.right).length, of.length))
const forward = scored(forwardOf(rows))
const fakes = rows.filter((r) => r.kind === "fake")
const fakesAnswered = fakes.filter((r) => r.answered).length

console.log(
  JSON.stringify(
    {
      split,
      kilobytes: Math.round(sizes.reduce((a, b) => a + b, 0) / 1000),
      startupMs: Math.round(startup),
      forwardMs: speed(rows.filter((r) => r.kind !== "reverse")),
      reverseMs: speed(rows.filter((r) => r.kind === "reverse")),
      cutoff,
      fakesAnswered: fakes.length ? percent(fakesAnswered / fakes.length) : undefined,
      forwardMean: forward.length ? percent(meanOfGroups(forward)) : undefined,
      correct: cells((of) => percent(meanOfGroups(scored(of)))),
      range95: {
        fakesAnswered: fakes.length ? wilson(fakesAnswered, fakes.length) : undefined,
        forwardMean: forward.length ? bootstrap(forward) : undefined,
        ...cells(rangeOf),
      },
    },
    null,
    2,
  ),
)

if (against) {
  const other = new Map((await judge(against)).rows.map((r) => [`${r.kind}|${r.query}`, r]))
  const both = rows.filter((r) => r.kind !== "fake" && other.has(`${r.kind}|${r.query}`))
  const second = (r: Answer) => other.get(`${r.kind}|${r.query}`)!.right
  printPairs(both.map((r) => ({ kind: r.kind, item: r.query, first: r.right, second: second(r) })), [dir, against])
  const lead = scored(forwardOf(both), (r) => +r.right - +second(r))
  if (lead.length) console.log(`forwardMean, first minus second: ${percent(meanOfGroups(lead))}, 95% range ${bootstrap(lead)}`)
}
