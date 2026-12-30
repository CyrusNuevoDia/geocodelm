// node models/router/build/score.ts <router.bin> [--kinds] [--countries] [--misses=<part of 'group kind'>] [--most=<rows>] [--passed]
// The router on every tuning search, with the weights in the file. --countries and --sources count every search once, over the regional and
// outside searches. --passed lists the non-places it takes for places.
import { readFileSync } from "node:fs"
import { openRouter } from "../src/index.ts"

type Row = { set: string; group: string; kind: string; query: string; country: string; sure?: boolean; lat?: number; lng?: number; source?: string }
const args = process.argv.slice(2)
const path = args.find((a) => !a.startsWith("--"))!
const misses = args.find((a) => a.startsWith("--misses="))?.slice(9)
const listed = Number(args.find((a) => a.startsWith("--most="))?.slice(7) ?? 1e9)
const file = readFileSync(path)
const router = openRouter(new Uint8Array(file).buffer)
const rows: Row[] = readFileSync("datasets/packs/router/tuning.jsonl", "utf8").trimEnd().split("\n").map((l) => JSON.parse(l))
const at = performance.now()
const routed = rows.map((r) => router.route(r.query, 10))
console.log(`${path}, ${file.length} bytes, ${((performance.now() - at) / rows.length).toFixed(3)} ms a search`)

const rank = rows.map((r, i) => routed[i].findIndex((x) => x.country === r.country))
const share = (of: number[], good: (i: number) => boolean) => (100 * of.filter(good).length) / of.length
const tests = [(i: number) => rank[i] === 0, (i: number) => rank[i] >= 0 && rank[i] < 2, (i: number) => rank[i] >= 0 && rank[i] < 3, (i: number) => !routed[i].length]
const show = (label: string, count: number | string, values: number[]) => console.log(label.padEnd(56), String(count).padStart(5), ...values.map((v) => v.toFixed(1).padStart(8)))
console.log("".padEnd(62), "   first   in two in three  nothing")
const real = [...rows.keys()].filter((i) => rows[i].country)
for (const [group, of] of Map.groupBy(real, (i) => `${rows[i].set} ${rows[i].group}`)) {
  const kinds = [...Map.groupBy(of, (i) => rows[i].kind)]
  if (args.includes("--kinds")) for (const [kind, these] of kinds) show(`  ${kind}`, these.length, tests.map((t) => share(these, t)))
  show(`${group}, mean over kinds`, of.length, tests.map((t) => kinds.reduce((sum, [, these]) => sum + share(these, t), 0) / kinds.length))
}
for (const [flag, by] of [["--countries", (r: Row) => r.country], ["--sources", (r: Row) => `${r.set} ${r.source ?? ""}`]] as const)
  if (args.includes(flag)) for (const [label, these] of [...Map.groupBy(real.filter((i) => /regions|outside/.test(rows[i].set)), (i) => by(rows[i]))].sort((a, b) => b[1].length - a[1].length)) show(label, these.length, tests.map((t) => share(these, t)))
for (const [kind, of] of Map.groupBy([...rows.keys()].filter((i) => !rows[i].country && rows[i].query), (i) => `${rows[i].group} ${rows[i].kind}`)) show(`${kind}: answered`, of.length, [100 - share(of, tests[3])])
if (misses) for (const i of real.filter((i) => `${rows[i].group} ${rows[i].kind}`.includes(misses) && rank[i] !== 0).slice(0, listed)) console.log(`  ${rows[i].country} | ${rows[i].query} -> ${routed[i].slice(0, 4).map((x) => `${x.country} ${x.probability.toFixed(2)}`).join(", ") || "nothing"}`)
if (args.includes("--passed")) for (const i of rows.keys()) if (rows[i].kind === "not a place" && routed[i].length) console.log(`  ${rows[i].source} | ${rows[i].query} -> ${routed[i].slice(0, 2).map((x) => `${x.country} ${x.probability.toFixed(2)}`)}`)
