// node lab/tune.ts <size> <every> <seconds> <seed> : random coordinate search over the weights. Prints every improvement.
import { evaluator } from "./evaluate.ts"
const [size, every, seconds, seed] = process.argv.slice(2)
const evaluate = await evaluator(size, +every)
let a = +seed
const rnd = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32 }
const { weights } = await import(`../${size}/dist/index.js`)
const names = ["joined", "brief", "otherScript", "crossing", "number", "street", "filler", "link", "streetWord", "unknown", "listed", "streetName", "streetLater", "code", "vagueCode", "mention", "hintSlack", "settled", "misspelt", "aliasSlips", "familiar", "bit", "foreign", "abbreviated"]
const slips = ["slip", "neighbour", "alike", "other"]
let trial: any = JSON.parse(process.env.FROM ?? "{}")
const start = { ...structuredClone(weights), ...trial, slips: { ...weights.slips, ...trial.slips } }
let best = evaluate(trial)
console.log(`seed ${seed} start ${best.line}`)
const until = Date.now() + +seconds * 1000
while (Date.now() < until) {
  const change: any = { slips: { ...trial.slips } }
  for (let k = rnd() < 0.5 ? 1 : 2; k > 0; k--) {
    const factor = Math.exp((rnd() - 0.5) * 0.9)
    if (rnd() < 0.25) { const s = slips[Math.floor(rnd() * 4)]; change.slips[s] = +((trial.slips?.[s] ?? start.slips[s]) * factor).toFixed(2) }
    else { const w = names[Math.floor(rnd() * names.length)]; change[w] = +((trial[w] ?? (start as any)[w]) * factor + (rnd() - 0.5) * 0.3).toFixed(2) }
  }
  const tried = evaluate({ ...trial, ...change })
  if (tried.score > best.score) { best = tried; trial = { ...trial, ...change }; console.log(`seed ${seed} ${best.line} ${JSON.stringify(trial)}`) }
}
