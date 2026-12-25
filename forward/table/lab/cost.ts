// node lab/cost.ts <size> [weights...] : CPU time per query by kind, and the training score.
import { rows, evaluator } from "./evaluate.ts"
const [size, ...trials] = process.argv.slice(2)
const { open, weights } = await import(`../${size}/dist/index.js`)
const evaluate = await evaluator(size, 8)
const base = structuredClone(weights)
for (const trial of trials.length ? trials : ["{}"]) {
  Object.assign(weights, structuredClone(base), JSON.parse(trial))
  const { forward } = await open()
  const out: string[] = []
  for (const [kind, group] of Map.groupBy(rows, (r) => r.kind)) {
    const some = group.filter((_, i) => i % Math.ceil(group.length / 60) === 0)
    for (const r of some.slice(0, 20)) forward(r.query)
    const times = some.map((r) => { const t = process.cpuUsage(); forward(r.query); const u = process.cpuUsage(t); return (u.user + u.system) / 1000 }).sort((a, b) => a - b)
    out.push(`${kind} ${(times.reduce((a, b) => a + b) / times.length).toFixed(1)} (p95 ${times[Math.floor(times.length * 0.95)].toFixed(0)})`)
  }
  console.log(trial, "CPU ms", out.join(", "))
  console.log("   ", evaluate(JSON.parse(trial)).line)
}
