// node lab/new2.ts <rules> top=0 al=0.8 be=1 lm=0.8 typo=0 sample=350
import { evalSet, places } from "./common.ts"
import { formSet, ok, open, priors } from "./engine.ts"
import { letterModel } from "../src/letters.ts"
import { fakeNames, typoSet } from "./fakes.ts"
import { symbols } from "../src/symbols.ts"
const args = Object.fromEntries(process.argv.slice(3).map((a) => a.split("=")))
const al = +(args.al ?? 0.8), be = +(args.be ?? 1), KEEP = +(args.k ?? 3), LM = +(args.lm ?? 0.8), T = +(args.typo ?? 0), FLOOR = +(args.floor ?? -1), N = +(args.sample ?? 350)
const { engine, views, TYPO } = open(process.argv[2])
const { forms, extra, bytes } = formSet(+(args.top ?? 0), (s, raw) => args.keep !== "cap" || /^\p{Lu}/u.test(raw))
const make = (lo: number, hi: number) => { const f: string[] = [], o: number[] = []; for (let i = lo; i < hi; i++) for (const s of forms[i]) { f.push(s); o.push(i) } return engine.lexicon(f, o, priors(al, be)) }
const TIERS = [0, 1000, 4000, 12000, 40000, 100000, places.length]
const tiers = TIERS.slice(1).map((hi, t) => make(TIERS[t], hi))
const lm = letterModel(places.map((p) => p.ascii.toLowerCase()))
/** Bits by which the best match beats the made-up-name model; anything below FLOOR is not worth finding. */
export function find(s: string) {
  const vs = views(s), latin = vs[0][1] >= 15, model = latin ? LM * lm(s.replace(/[^a-z ]/g, "")) : 0
  const prepared = (visit: (tiers: typeof all, prior: number, n: number) => void, all = tiers) => { for (const [q, c, plus, prior] of vs) visit(all, prior, engine.prepare(q, c, plus + (c === TYPO ? T : 0))) }
  for (const limit of latin ? [Math.min(62, model - FLOOR)] : [30, 45, 62]) {
    engine.begin(KEEP, limit)
    prepared((all, prior, n) => { for (const t of latin ? all : all.slice(0, 4)) engine.search(t, prior, n) })
    const got = engine.matches()
    if (got.length) return got.map((m) => ({ ...m, conf: model - m.cost }))
  }
  return []
}
const conf = (m: { conf: number }[]) => m[0]?.conf ?? -1e9
const fakes = fakeNames(1000).map((f) => ({ f, m: find(symbols(f)) })).map((x) => ({ ...x, c: conf(x.m) })).sort((a, b) => b.c - a.c)
const cut = fakes[Math.floor(1000 * 0.045)].c
if (args.show) console.log("cut", cut, fakes.slice(0, 40).map((x) => x.f + "=" + places[x.m[0].place].name + x.c.toFixed(1)).join(" "))
const cpu = process.cpuUsage().user
for (const f of fakes) find(symbols(f.f))
console.log('ms per fake', (process.cpuUsage().user - cpu) / 1e6)
const lines = [`${process.argv.slice(2).join(" ")} extra ${extra} (${bytes >> 10}K) cut ${cut.toFixed(2)}`]
{
  const set = typoSet(700); let r = 0, t = 0
  for (const a of set) { const m = find(a.s); const good = m.length > 0 && ok(m[0].place, a.i); r += +good; const pass = good && conf(m) > cut; t += +pass; if (args.show && !pass) console.log("typo", a.s, places[a.i].name, m[0] && places[m[0].place].name, conf(m).toFixed(1)) }
  lines.push(`  typo top1 ${(r / set.length).toFixed(4)} SURE ${(t / set.length).toFixed(4)}`)
}
for (const latin of [true, false]) {
  const set = evalSet(latin).filter((a, k) => k < N || k % 12 === 0).map((a, k) => ({ ...a, pi: a.pi * (k < N ? 1 : 12) }))
  let right = 0, top = 0, tot = 0, sure = 0
  const ms: number[] = [], per: Record<string, [number, number]> = {}
  for (const a of set) {
    const t = process.cpuUsage().user, m = find(a.s)
    ms.push((process.cpuUsage().user - t) / 1000)
    const r = m.length > 0 && ok(m[0].place, a.i)
    tot += a.pi; if (r) right += a.pi
    if (r && (!latin || conf(m) > cut)) sure += a.pi
    if (m.slice(0, 5).some((x) => ok(x.place, a.i))) top += a.pi
    const s = views(a.s)[0][1], v = (per[s] ??= [0, 0]); v[0] += r ? a.pi : 0; v[1] += a.pi
    if (args.show && !(r && (!latin || conf(m) > cut)) && a.pi > 0.0005) console.log(a.text, a.s, "want", places[a.i].name, "got", m.slice(0, 3).map((x) => places[x.place].name + " " + x.conf.toFixed(1)).join(", "))
  }
  ms.sort((a, b) => a - b)
  lines.push(`  ${latin ? "latin" : "other"} top1 ${(right / tot).toFixed(4)} top5 ${(top / tot).toFixed(4)} SURE ${(sure / tot).toFixed(4)} p50 ${ms[ms.length >> 1].toFixed(1)} p95 ${ms[Math.floor(ms.length * 0.95)].toFixed(1)}${latin ? "" : " " + Object.entries(per).map(([k, v]) => `${k}:${(v[0] / v[1]).toFixed(2)}/${(v[1] / tot).toFixed(2)}`).join(" ")}`)
}
console.log(lines.join("\n"))
