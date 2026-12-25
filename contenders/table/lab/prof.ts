import { readFileSync } from "node:fs"
import { places } from "./common.ts"
import { formSet, open, priors } from "./engine.ts"
import { letterModel } from "../src/letters.ts"
import { symbols } from "../src/symbols.ts"
const { engine, views } = open("lab/r-K1-A2.json")
const { forms } = formSet(0)
const make = (lo: number, hi: number) => { const f: string[] = [], o: number[] = []; for (let i = lo; i < hi; i++) for (const s of forms[i]) { f.push(s); o.push(i) } return engine.lexicon(f, o, priors(0.8, 1)) }
const TIERS = [0, 1000, 4000, 12000, 40000, 100000, places.length]
const tiers = TIERS.slice(1).map((hi, t) => make(TIERS[t], hi))
console.log("least", tiers.map((t) => t.least.map((x) => x / 4).join("/")).join(" "))
const lm = letterModel(places.map((p) => p.ascii.toLowerCase()))
const cpu = () => process.cpuUsage().user / 1000
for (let r = 0; r < 3; r++) for (const s of ["mulonatadle gorio", "devarnis", "podston villy", "citni", "shehn jan", "zawzhwang"]) {
  const model = 0.8 * lm(s), out: string[] = []
  engine.begin(3, model + 1)
  for (const [q, c, plus, prior] of views(s)) {
    let t = cpu(); let n = 0
    for (let i = 0; i < 50; i++) n = engine.prepare(q, c, plus)
    out.push("prep " + ((cpu() - t) / 50).toFixed(3))
    for (const tier of tiers) { t = cpu(); engine.search(tier, prior, n); out.push((cpu() - t).toFixed(2) + "ms/" + engine.nodes?.()) }
  }
  if (r === 2) console.log(s, "limit", (model + 1).toFixed(1), out.join(" "), engine.matches().map((m) => places[m.place].name + m.cost))
}
