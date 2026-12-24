// node bench/score.ts <contender dir> [dev|test]
//
// A contender is a dist/ folder whose index.js exports open(): { forward(text), reverse(lat, lng) }.
// Both return { lat, lng, name, region, country, confidence } or null. Everything it needs is in dist/.
// A package for one direction leaves the other method out, and is only scored on what it offers.
import { execFileSync } from "node:child_process"
import { readFileSync, readdirSync, realpathSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { brotliCompressSync } from "node:zlib"
import { distanceKm } from "./places.ts"

const FORWARD_KM = 25
const REVERSE_KM = 3
const FAKES_ALLOWED = 0.05

type Row = { kind: string; sample?: string; query: string; lat: number; lng: number }
type Hit = { lat: number; lng: number; confidence: number } | null

const [dir, split = "dev"] = process.argv.slice(2)
if (!dir || !["dev", "test"].includes(split)) {
  console.error("usage: node bench/score.ts <contender dir> [dev|test]")
  process.exit(2)
}
// The permission flag below only matches real paths, and in the cloud dist is a link.
const dist = realpathSync(resolve(dir, "dist"))
const runner = resolve(import.meta.dirname, "runner.ts")

function run(split: string) {
  const rows: Row[] = readFileSync(resolve(import.meta.dirname, `../data/bench/${split}.jsonl`), "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line))
  const output = execFileSync(
    process.execPath,
    ["--permission", `--allow-fs-read=${dist}/*`, `--allow-fs-read=${runner}`, runner, pathToFileURL(resolve(dist, "index.js")).href],
    { input: JSON.stringify(rows.map(({ kind, query }) => ({ kind, query }))), maxBuffer: 1 << 28 },
  )
  const { startup, results } = JSON.parse(output.toString()) as { startup: number; results: { hit: Hit; ms: number; skipped?: boolean }[] }
  return { startup, rows: rows.map((row, i) => ({ ...row, ...results[i] })).filter((r) => !r.skipped) }
}

// The confidence cut-off always comes from dev, so test never tunes anything.
const dev = run("dev")
const fakes = dev.rows.filter((r) => r.kind === "fake").map((r) => r.hit?.confidence ?? -Infinity).sort((a, b) => b - a)
const cutoff = fakes[Math.floor(fakes.length * FAKES_ALLOWED)]
const { startup, rows } = split === "dev" ? dev : run(split)

const answered = (r: (typeof rows)[number]) => r.hit !== null && (r.kind === "reverse" || r.hit.confidence > cutoff)
const right = (r: (typeof rows)[number]) =>
  answered(r) && distanceKm(r.lat, r.lng, r.hit!.lat, r.hit!.lng) <= (r.kind === "reverse" ? REVERSE_KM : FORWARD_KM)
const rate = (rs: typeof rows, test: (r: (typeof rows)[number]) => boolean) => +((100 * rs.filter(test).length) / rs.length).toFixed(1)
const percentile = (values: number[], q: number) => +values.sort((a, b) => a - b)[Math.floor((values.length - 1) * q)].toFixed(2)

const sizes = readdirSync(dist, { withFileTypes: true, recursive: true })
  .filter((f) => f.isFile())
  .map((f) => readFileSync(resolve(f.parentPath, f.name)))
  .map((bytes) => Math.min(bytes.length, brotliCompressSync(bytes).length))
const kinds = [...new Set(rows.map((r) => r.kind))].filter((k) => k !== "fake")
const correct = Object.fromEntries(
  kinds.map((k) => {
    const of = (s: string) => rows.filter((r) => r.kind === k && r.sample === s)
    return [k, { uniform: rate(of("uniform"), right), weighted: rate(of("weighted"), right) }]
  }),
)
const forward = Object.entries(correct).filter(([k]) => k !== "reverse").flatMap(([, c]) => [c.uniform, c.weighted])
const speed = (rs: typeof rows) => rs.length ? { p50: percentile(rs.map((r) => r.ms), 0.5), p95: percentile(rs.map((r) => r.ms), 0.95) } : undefined
const forwardRows = rows.filter((r) => r.kind !== "reverse")

console.log(
  JSON.stringify(
    {
      split,
      kilobytes: Math.round(sizes.reduce((a, b) => a + b, 0) / 1000),
      startupMs: Math.round(startup),
      forwardMs: speed(forwardRows),
      reverseMs: speed(rows.filter((r) => r.kind === "reverse")),
      fakesAnswered: forwardRows.length ? rate(rows.filter((r) => r.kind === "fake"), answered) : undefined,
      forwardMean: forward.length ? +(forward.reduce((a, b) => a + b) / forward.length).toFixed(1) : undefined,
      correct,
    },
    null,
    2,
  ),
)
