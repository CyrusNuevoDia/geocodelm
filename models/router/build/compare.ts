// node models/router/build/compare.ts <router.bin>... : routers side by side on the tuning searches, at the bar that refuses at most 1% of the real places of the whole set.
// Everything counts as in build/fit.ts: kinds inside a group the same, however many searches they have.
import { readFileSync } from "node:fs"
import { brotliCompressSync, constants } from "node:zlib"
import { openRouter } from "../src/index.ts"

type Row = { set: string; group: string; kind: string; query: string; country: string }
const rows: Row[] = readFileSync("datasets/packs/router/tuning.jsonl", "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)).filter((r: Row) => r.kind !== "fake" && r.query.trim())
const groupOf = (r: Row) => (r.set === "blanks" ? `blanks ${r.country ? "real" : "nothing"}` : r.set === "dev" ? "dev" : `${r.set} ${r.group}`)
const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length
for (const path of process.argv.slice(2)) {
  const file = readFileSync(path)
  // The chance of "no place" isn't told, so the file is opened at many bars.
  const BARS = [0.02, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.7]
  const open = (bar: number) => { const bytes = new Uint8Array(file).buffer; new Float32Array(bytes, 48, 1)[0] = bar; return openRouter(bytes) }
  const all = open(1), routed = rows.map((r) => all.route(r.query, 3).findIndex((x) => x.country === r.country))
  const groups = Map.groupBy(rows.keys(), (i) => groupOf(rows[i]))
  const over = (of: number[], value: (i: number) => number) => 100 * mean([...Map.groupBy(of, (i) => rows[i].kind).values()].map((k) => mean(k.map(value))))
  const real = [...groups].filter(([g]) => g !== "blanks nothing").map(([, of]) => of), nothing = groups.get("blanks nothing")!
  const table = BARS.map((bar) => { const r = open(bar), silent = rows.map((x) => +!r.route(x.query, 1).length); return { bar, answered: 100 - over(nothing, (i) => silent[i]), refused: mean(real.map((of) => over(of, (i) => silent[i]))) } })
  const at = table.find((t) => t.refused <= 1) ?? table.at(-1)!
  console.log(`\n${path}: ${brotliCompressSync(file, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24 } }).length} bytes. At a bar of ${at.bar} it answers ${at.answered.toFixed(1)}% of non-places and refuses ${at.refused.toFixed(2)}% of real places`)
  console.log(`  first / in two / in three, nothing refused: ${[...groups].filter(([g]) => g !== "blanks nothing").map(([g, of]) => `${g} ${[0, 1, 2].map((k) => over(of, (i) => +(routed[i] >= 0 && routed[i] <= k)).toFixed(1)).join("/")}`).join(", ")}`)
  console.log(`  bar: non-places answered, real refused: ${table.map((t) => `${t.bar}: ${t.answered.toFixed(1)}, ${t.refused.toFixed(2)}`).join(" | ")}`)
}
