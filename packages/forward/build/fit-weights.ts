// node packages/forward/build/fit-weights.ts [write]
// Run from the repository root with the compiled router, packs, sights and Ribbon.
// Candidate collection starts from neutral weights, never the model being replaced.
import { readFileSync, writeFileSync } from "node:fs"
import { random } from "../../../evals/noise.ts"
import { choose, type Asked, type Doubt, type World } from "../src/ranking.ts"
import { kilometres } from "../../core/src/places.ts"
import { open } from "../src/local.ts"
import { BOTH } from "../src/weights.ts"
import { examples, fitAbstention, type Example } from "./fit-abstention.ts"

const args = process.argv.slice(2)
if (args.length && (args.length !== 1 || args[0] !== "write")) throw Error("Expected [write]")
const sdk = await open()
type Input = { asked: Asked[]; world: World; doubt: Doubt; row: Example }
const inputs: Input[] = []
const rows = examples()
const neutral = { rank: [], sure: [] }
for (const row of rows) {
  if (!row.truth || row.country) continue
  let last: Input | undefined
  sdk.inspect(row.text, {}, (asked, world, doubt) => {
    last = { asked, world, doubt, row }
    return choose(asked, world, doubt, neutral)
  })
  if (last) inputs.push(last)
  if (inputs.length % 2000 === 0) console.log("Collected", inputs.length)
}
console.log("Candidate sets", inputs.length)

// Fit conditional likelihood over all correct candidates, so two nearby
// representations of the same town never compete for a single positive label.
type Candidate = { x: number[]; right: boolean }
function fit(groups: Candidate[][], units: number) {
  const rand = random("join:rank:" + units)
  const width = groups[0][0].x.length, stride = width + 2
  const w = Float64Array.from({ length: width + units * stride }, (_, i) => i < width ? 0 : (rand() - 0.5) * 0.3)
  const m = new Float64Array(w.length), v = m.slice(), g = m.slice()
  const size = Math.max(...groups.map(group => group.length))
  const scores = new Float64Array(size), h = new Float64Array(units * size)
  let step = 0
  const epochs = 35
  for (let epoch = 0; epoch < epochs; epoch++) {
    for (let i = groups.length - 1; i; i--) {
      const j = Math.floor(rand() * (i + 1))
      ;[groups[i], groups[j]] = [groups[j], groups[i]]
    }
    for (let start = 0; start < groups.length; start += 128) {
      g.fill(0)
      const end = Math.min(groups.length, start + 128)
      for (let k = start; k < end; k++) {
        const group = groups[k]
        // A single candidate competes against a fixed logit of zero (binary confidence).
        let total = group.length === 1 ? 1 : 0, correct = 0
        for (let i = 0; i < group.length; i++) {
          const { x, right } = group[i]
          let score = 0
          for (let j = 0; j < width; j++) score += w[j] * x[j]
          for (let u = 0; u < units; u++) {
            const base = width + u * stride
            let z = w[base]
            for (let j = 0; j < width; j++) z += w[base + 1 + j] * x[j]
            const value = h[i * units + u] = Math.tanh(z)
            score += w[base + width + 1] * value
          }
          total += scores[i] = Math.exp(score)
          if (right) correct += scores[i]
        }
        for (let i = 0; i < group.length; i++) {
          const { x, right } = group[i]
          const d = (right ? scores[i] / correct : 0) - scores[i] / total
          for (let j = 0; j < width; j++) g[j] += d * x[j]
          for (let u = 0; u < units; u++) {
            const base = width + u * stride, value = h[i * units + u]
            const delta = d * w[base + width + 1] * (1 - value * value)
            g[base + width + 1] += d * value
            g[base] += delta
            for (let j = 0; j < width; j++) g[base + 1 + j] += delta * x[j]
          }
        }
      }
      step++
      const rate = 0.025 * (1 + Math.cos(Math.PI * epoch / epochs)) / 2 * Math.sqrt(1 - 0.999 ** step) / (1 - 0.9 ** step)
      for (let j = 0; j < w.length; j++) {
        const grad = g[j] / (end - start) - 0.0005 * w[j]
        m[j] = 0.9 * m[j] + 0.1 * grad
        v[j] = 0.999 * v[j] + 0.001 * grad * grad
        w[j] += rate * m[j] / (Math.sqrt(v[j]) + 1e-8)
      }
    }
  }
  return [...w].map(n => +n.toFixed(4))
}

// Mask the world for a subset of examples so a failed download still has
// calibrated pack-only predictions. Fit confidence after freezing rank.
function candidates(rank: number[]) {
  return inputs.flatMap(({ asked, world, doubt, row }, i) => {
    const truth = row.truth!
    const score = (hit: World) => choose(asked, hit, doubt, { rank, sure: [] }).map(c => ({
      x: rank.length ? c.sure : c.features, right: kilometres(c.place, truth) <= (truth.km ?? 25),
    }))
    return world && i % 5 === 0 ? [score(world), score(null)] : [score(world)]
  })
}
const rank = fit(candidates([]).filter(group => group.some(c => c.right) && group.some(c => !c.right)), 4)
const sure = fit(candidates(rank).flatMap(group => group.slice(0, 3).map(c => [c])), 0)
console.log("Fitted rank and confidence", rank.length, sure.length)
Object.assign(BOTH, { rank, sure })
const abstention = fitAbstention(rows, sdk)
const source = `// Generated by node packages/forward/build/fit-weights.ts write. Feature order lives in ranking.ts.
export type Weights = { rank: number[]; sure: number[] }
export const BOTH: Weights = {
  rank: [${rank.join(", ")}],
  sure: [${sure.join(", ")}],
}

// Fixed caller proximity prior, independent of model training.
export const NEAR = { gain: 2.3, km: 100 }

export const ABSTENTION: number[] = [${abstention.join(", ")}]
`
const path = new URL("../src/weights.ts", import.meta.url)
if (args.length) writeFileSync(path, source)
else if (source !== readFileSync(path, "utf8")) throw Error("weights.ts differs from fitted weights")
console.log(args.length ? "Wrote weights.ts" : "Reproduced weights.ts byte for byte")
