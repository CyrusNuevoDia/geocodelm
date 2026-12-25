// node lab/em2.ts <out> K=4 MA=2 pairs=150000 iters=10 forms=0|N
import { readFileSync, writeFileSync } from "node:fs"
import { aliases, claim, evalSet, held, isLatin, places, plainForms, train } from "./common.ts"
import { scriptOf } from "../src/channel.ts"
const args = Object.fromEntries(process.argv.slice(3).map((a) => a.split("=")))
const out = process.argv[2], K = +(args.K ?? 4), MA = +(args.MA ?? 2), MB = 2, S = (MA + 1) * (MB + 1), iters = +(args.iters ?? 10), withForms = +(args.forms ?? 0)
const cn = JSON.parse(readFileSync("lab/cn.json", "utf8")), jp = JSON.parse(readFileSync("lab/jp.json", "utf8"))
const HAN = 12, HANJP = 14, LATIN = 15
const CHANNELS = LATIN + K
const read = (s: string, t: Record<string, string>) => [...s].map((c) => t[c] ?? (/\p{Script=Han}/u.test(c) ? "?" : c)).join("")
export type View = [string, number]
export function views(s: string): View[] {
  const script = scriptOf(s)
  if (script === HAN) return [[read(s, cn), HAN], [read(s, jp), HANJP]]
  if (script === 0) return Array.from({ length: K }, (_, k) => [s, LATIN + k])
  return [[s, script]]
}
let seed = 1
const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff)
const extra = new Map<number, Set<string>>()
if (withForms) for (const a of train) if (a.latin && a.i < withForms && /^[A-Z]/.test(a.text)) { const s = a.s.replace(/[^a-z ]/g, ""); if (s.length > 2) extra.get(a.i)?.add(s) ?? extra.set(a.i, new Set([s])) }
const usable = (a: (typeof train)[number]) => a.i < 60000 && a.s.length > 1 && a.s.length <= 24 && !/^[A-Z]{2,4}$/.test(a.text)
const formsOf = (i: number, self: string) => [...new Set([...plainForms[i], ...(extra.get(i) ?? [])])].filter((f) => f.length <= 24 && (f !== self || plainForms[i].includes(f))).slice(0, 12)
type Pair = { views: View[]; forms: string[]; w: number; n: number; init: number; raw: string }
const make = (a: (typeof train)[number], w: number): Pair => {
  const v = views(a.s)
  const vowels = (a.s.match(/[aeiou]/g) ?? []).length / a.s.length
  const init = v.length > 1 && v[0][1] >= LATIN ? (/^\p{Lu}/u.test(a.text) ? 0 : vowels < 0.25 ? 1 : / /.test(a.s) ? 2 : 3) % K : -1
  return { views: v, forms: formsOf(a.i, a.s), w, n: a.s.length, init, raw: a.text }
}
const pool = train.filter(usable)
const weight = pool.map((a) => (places[a.i].population + 1000) ** 0.4)
const scale = +(args.pairs ?? 150000) / weight.reduce((x, y) => x + y, 0)
const pairs: Pair[] = []
pool.forEach((a, k) => { const p = weight[k] * scale; if (rnd() < p) pairs.push(make(a, Math.max(1, p))) })
const test: Pair[] = [...evalSet(true), ...evalSet(false)].filter((a, k) => usable(a) && a.pi > 3e-5).map((a) => make(a, a.pi))
console.log("pairs", pairs.length, "test", test.length)
const ids = new Map<string, number>()
const groupOf: number[] = [], groups = new Map<string, number>(), names: [string, string][] = []
const ruleId = (a: string, b: string, add: boolean) => {
  const k = `${a}|${b}`
  let id = ids.get(k)
  if (id === undefined) {
    if (!add) return -1
    ids.set(k, (id = ids.size)); names.push([a, b])
    let g = groups.get(b)
    if (g === undefined) groups.set(b, (g = groups.size))
    groupOf.push(g)
  }
  return id
}
const lattice = (q: string, f: string, add: boolean) => {
  const n = q.length, m = f.length, r = new Int32Array((n + 1) * (m + 1) * S).fill(-1)
  for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) for (let a = 0; a <= MA && i + a <= n; a++) for (let b = 0; b <= MB && j + b <= m; b++)
    if (a + b && !(a === 3 && b === 0)) r[(i * (m + 1) + j) * S + a * (MB + 1) + b] = ruleId(q.slice(i, i + a), f.slice(j, j + b), add)
  return r
}
const lattices = (p: Pair, add: boolean) => { const c = new Map<string, Int32Array[]>(); return p.views.map(([q]) => c.get(q) ?? c.set(q, p.forms.map((f) => lattice(q, f, add))).get(q)!) }
const lat = pairs.map((p) => lattices(p, true)), testLat = test.map((p) => lattices(p, false))
console.log("rules", ids.size)
let prob: Float64Array[] = Array.from({ length: CHANNELS }, () => Float64Array.from(names, ([a, b]) => (a === b ? 0.3 : 0.01 ** (0.5 * (a.length + b.length)) * (a && b ? 1 : 0.3))))
let prior = new Float64Array(CHANNELS).fill(1 / K)
prior.fill(1, 0, LATIN)
const alphabet = [0.06, 1 / 25, 1 / 25, 1 / 20, 1 / 20, 1 / 40, 1 / 30, 1 / 60, 1 / 40, 1 / 30, 1 / 25, 1 / 100, 1 / 22, 1 / 50, 1 / 22, ...Array(K).fill(0.06)]
const F = new Float64Array(4000), B = new Float64Array(4000), dA = new Uint8Array(S), dB = new Uint8Array(S)
for (let k = 0; k < S; k++) { dA[k] = (k / (MB + 1)) | 0; dB[k] = k % (MB + 1) }
function run(n: number, m: number, L: Int32Array, P: Float64Array, counts: Float64Array | null, w: number): number {
  const W = m + 1
  F.fill(0, 0, (n + 1) * W); F[0] = 1
  for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
    const v = F[i * W + j]; if (!v) continue
    const base = (i * W + j) * S
    for (let k = 1; k < S; k++) { const r = L[base + k]; if (r >= 0) F[(i + dA[k]) * W + j + dB[k]] += v * P[r] }
  }
  const z = F[n * W + m]
  if (!counts || !z) return z
  B.fill(0, 0, (n + 1) * W); B[n * W + m] = 1
  for (let i = n; i >= 0; i--) for (let j = m; j >= 0; j--) {
    const base = (i * W + j) * S
    let s = B[i * W + j]
    for (let k = 1; k < S; k++) { const r = L[base + k]; if (r >= 0) { const t = P[r] * B[(i + dA[k]) * W + j + dB[k]]; s += t; if (F[i * W + j]) counts[r] += (w * F[i * W + j] * t) / z } }
    B[i * W + j] = s
  }
  return z
}
const best = (p: Pair, L: Int32Array[][], only = -1) => {
  let v = -1, f = -1, z = 0
  p.views.forEach(([q, c], a) => { if (only < 0 || a === only) p.forms.forEach((form, b) => { const x = run(q.length, form.length, L[a][b], prob[c], null, 0) * prior[c]; if (x > z) [v, f, z] = [a, b, x] }) })
  return { v, f, z }
}
const report = () => {
  const by: Record<string, [number, number]> = {}
  test.forEach((p, k) => {
    const { v, z } = best(p, testLat[k])
    const c = v < 0 ? p.views[0][1] : p.views[v][1]
    const noise = 0.5 * alphabet[c] ** p.n
    const t = (by[c >= LATIN ? "latin" : c === HANJP ? HAN : c] ??= [0, 0])
    t[0] -= p.w * Math.log2(z + noise); t[1] += p.w
  })
  return Object.entries(by).map(([k, [a, b]]) => `${k}:${(a / b).toFixed(2)}`).join(" ")
}
for (let it = 0; it < iters; it++) {
  const counts = prob.map(() => new Float64Array(ids.size)), took = new Float64Array(CHANNELS)
  pairs.forEach((p, k) => {
    const { v, f, z } = best(p, lat[k], it < 3 ? p.init : -1)
    if (v < 0) return
    const [q, c] = p.views[v]
    const noise = 0.5 * alphabet[c] ** p.n
    const trust = it < 3 ? 1 : z / (z + noise)
    if (trust > 0.05) { run(q.length, p.forms[f].length, lat[k][v][f], prob[c], counts[c], p.w * trust); took[c] += p.w * trust }
  })
  const less = it < 3 ? 0.02 : 0.4
  counts.forEach((cs, c) => {
    const sums = new Float64Array(groups.size)
    cs.forEach((x, r) => { sums[groupOf[r]] += Math.max(0, x - less) })
    for (let r = 0; r < cs.length; r++) prob[c][r] = Math.max(0, cs[r] - less) / (sums[groupOf[r]] + 0.5)
  })
  if (it >= 2) { const t = took.slice(LATIN).reduce((a, b) => a + b, 0); for (let c = LATIN; c < CHANNELS; c++) prior[c] = took[c] / t }
  if (it > 2 && it % 2 === 1 || it === iters - 1) console.log(it, "alive", prob.reduce((s, p) => s + p.filter((x) => x > 1e-4).length, 0), "prior", [...prior.slice(LATIN)].map((x) => x.toFixed(2)).join(","), "| held-out bits", report())
}
const rules: [number, string, string, number][] = []
prob.forEach((P, c) => P.forEach((x, r) => { if (x > 1e-4) rules.push([c, ...names[r], +(-Math.log2(x)).toFixed(2)]) }))
writeFileSync(out, JSON.stringify({ K, prior: [...prior].map((x) => +(-Math.log2(x)).toFixed(2)), rules }))
if (K > 1) for (let k = 0; k < K; k++) console.log(k, pairs.filter((p, i) => i % 97 === 0 && p.init >= 0 && best(p, lat[i]).v === k).slice(0, 12).map((p) => p.raw + "=" + p.forms[0]).join("; "))
