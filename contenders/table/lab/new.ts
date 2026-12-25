// node lab/new.ts <rules> <alpha> <stored tiers: 0 names only>
import { readFileSync } from "node:fs"
import { channel } from "../src/search.ts"
import { scriptOf } from "../src/channel.ts"
import { evalSet, places, plainForms, train } from "./common.ts"
import { distanceKm } from "../../../bench/places.ts"
const [file, alpha = "1", top = "0", show = ""] = process.argv.slice(2)
const engine = channel(new WebAssembly.Module(readFileSync("src/search.wasm")), JSON.parse(readFileSync(file, "utf8")), 14)
const known = new Float64Array(places.length)
for (const a of train) known[a.i]++
const [al, be] = alpha.split(",").map(Number)
const penalty = (i: number) => Math.max(0, al * (24.6 - Math.log2(places[i].population + 300)) + (be ?? 0) * (8 - Math.log2(known[i] + 1)))
const forms: Set<string>[] = plainForms.map((f) => new Set(f))
let extra = 0
if (+top) for (const a of train) if (a.latin && a.i < +top) { const s = a.s.replace(/[^a-z ]/g, ""); if (s.length > 2 && !forms[a.i].has(s)) { forms[a.i].add(s); extra++ } }
const make = (lo: number, hi: number) => { const f: string[] = [], o: number[] = []; for (let i = lo; i < hi; i++) for (const s of forms[i]) { f.push(s); o.push(i) } return engine.lexicon(f, o, o.map(penalty)) }
const head = make(0, 40000), all_ = make(0, places.length)
console.log("extra forms", extra, head.count, all_.count)
function find(s: string, script: number) {
  const n = engine.prepare(s, script)
  for (const limit of [16, 26, 40, 60]) {
    const m = engine.search(limit < 20 ? all_ : head, n, KEEP, limit)
    if (m.length) return m
  }
  return []
}
const KEEP = 3
for (const latin of [true, false]) {
  const all = evalSet(latin)
  const set = all.filter((a, k) => k < 700 || k % 6 === 0).map((a, k) => ({ ...a, pi: a.pi * (k < 700 ? 1 : 6) }))
  let right = 0, top5 = 0, tot = 0, ms: number[] = []
  const per: Record<string, [number, number]> = {}
  for (const a of set) {
    const t = performance.now()
    const m = find(a.s, scriptOf(a.s))
    ms.push(performance.now() - t)
    const ok = (i: number) => distanceKm(places[i].lat, places[i].lng, places[a.i].lat, places[a.i].lng) <= 25
    const r = m.length > 0 && ok(m[0].place)
    tot += a.pi; if (r) right += a.pi
    if (m.some((x) => ok(x.place))) top5 += a.pi
    const v = (per[scriptOf(a.s)] ??= [0, 0]); v[0] += r ? a.pi : 0; v[1] += a.pi
    if (show && !r && a.pi > 0.0005 && Math.random() < 0.25) console.log(a.text, a.s, "want", places[a.i].name, "got", m.slice(0, 3).map((x) => places[x.place].name + " " + x.cost.toFixed(1)).join(", "))
  }
  ms.sort((a, b) => a - b)
  console.log(latin ? "latin" : "other", "top1", (right / tot).toFixed(4), "top5", (top5 / tot).toFixed(4), "ms p50", ms[ms.length >> 1].toFixed(1), "p95", ms[Math.floor(ms.length * 0.95)].toFixed(1), Object.entries(per).map(([k, v]) => `${k}:${(v[0] / v[1]).toFixed(2)}/${(v[1] / tot).toFixed(2)}`).join(" "))
}
