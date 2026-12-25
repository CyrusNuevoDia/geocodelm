// node lab/latency.ts <size> : milliseconds per query over a sample of dev, taking the best of several runs of each
import { readFileSync } from "node:fs"
const rows = readFileSync(new URL("../../../data/bench/dev.jsonl", import.meta.url), "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)).filter((r) => r.kind !== "reverse")
const { open } = await import(`../${process.argv[2]}/dist/index.js`)
const { forward } = await open()
const some = rows.filter((_, i) => i % 23 === 0)
const best = some.map(() => Infinity)
for (let round = 0; round < 6; round++) some.forEach((r, i) => { const t = performance.now(); forward(r.query); best[i] = Math.min(best[i], performance.now() - t) })
const sorted = [...best].sort((a, b) => a - b)
const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))].toFixed(1)
console.log(process.argv[2], some.length, "queries, ms p50", at(0.5), "p95", at(0.95), "max", at(1), "slowest", some[best.indexOf(sorted.at(-1)!)].query)
