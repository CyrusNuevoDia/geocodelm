// EM for a chunk channel P(query chunk | name chunk, script). node lab/em.ts <out> [pairs] [iterations]
import { writeFileSync } from "node:fs"
import { places, plainForms, train } from "./common.ts"
import { scriptOf } from "../src/channel.ts"
const [out, wantPairs = "150000", iters = "8"] = process.argv.slice(2)
const MA = 2, MB = 2
let seed = 1
const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff)
const latinForms = new Map<number, Set<string>>()
for (const a of train) if (a.latin && a.i < 60000) { const s = a.s.replace(/[^a-z ]/g, ""); if (s) latinForms.get(a.i)?.add(s) ?? latinForms.set(a.i, new Set([s])) }
const pool = train.filter((a) => a.i < 60000 && !/\p{Script=Han}/u.test(a.text) && a.s.length > 2 && a.s.length <= 24 && !/^[A-Z]{2,4}$/.test(a.text))
const weight = pool.map((a) => (places[a.i].population + 1000) ** 0.4)
const scale = +wantPairs / weight.reduce((x, y) => x + y, 0)
type Pair = { q: string; script: number; forms: string[]; w: number }
const pairs: Pair[] = []
pool.forEach((a, k) => {
  const p = weight[k] * scale
  if (rnd() < p) pairs.push({ q: a.s, script: scriptOf(a.s), forms: plainForms[a.i].filter((f) => f.length <= 24), w: Math.max(1, p) })
})
console.log("pairs", pairs.length)
const ids = new Map<string, number>()
const scriptBeta: number[] = [] // normaliser group of each rule
const groups = new Map<string, number>()
const ruleId = (script: number, a: string, b: string) => {
  const k = `${script}|${a}|${b}`
  let id = ids.get(k)
  if (id === undefined) {
    ids.set(k, (id = ids.size))
    const g = `${script}|${b}`
    let gid = groups.get(g)
    if (gid === undefined) groups.set(g, (gid = groups.size))
    scriptBeta.push(gid)
  }
  return id
}
const lattice = (p: Pair, f: string) => {
  const n = p.q.length, m = f.length
  const r = new Int32Array((n + 1) * (m + 1) * 9).fill(-1)
  for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) for (let a = 0; a <= MA && i + a <= n; a++) for (let b = 0; b <= MB && j + b <= m; b++)
    if (a + b) r[(i * (m + 1) + j) * 9 + a * 3 + b] = ruleId(p.script, p.q.slice(i, i + a), f.slice(j, j + b))
  return r
}
let prob = new Float64Array(0)
const init = () => {
  // start from a flat-ish guess that favours one-to-one chunks
  prob = new Float64Array(ids.size)
  for (const [k, id] of ids) { const [, a, b] = k.split("|"); prob[id] = a === b ? 0.3 : 0.01 ** (0.5 * (a.length + b.length)) * (a && b ? 1 : 0.3) }
}
const F = new Float64Array(4000), B = new Float64Array(4000)
function run(p: Pair, f: string, L: Int32Array, counts: Float64Array | null, w: number): number {
  const n = p.q.length, m = f.length, W = m + 1
  F.fill(0, 0, (n + 1) * W); F[0] = 1
  for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
    const v = F[i * W + j]; if (!v) continue
    const base = (i * W + j) * 9
    for (let k = 1; k < 9; k++) { const r = L[base + k]; if (r >= 0) F[(i + ((k / 3) | 0)) * W + j + (k % 3)] += v * prob[r] }
  }
  const z = F[n * W + m]
  if (!counts || !z) return z
  B.fill(0, 0, (n + 1) * W); B[n * W + m] = 1
  for (let i = n; i >= 0; i--) for (let j = m; j >= 0; j--) {
    const base = (i * W + j) * 9
    let s = B[i * W + j]
    for (let k = 1; k < 9; k++) { const r = L[base + k]; if (r >= 0) { const t = prob[r] * B[(i + ((k / 3) | 0)) * W + j + (k % 3)]; s += t; if (F[i * W + j]) counts[r] += (w * F[i * W + j] * t) / z } }
    B[i * W + j] = s
  }
  return z
}
const lat = pairs.map((p) => p.forms.map((f) => lattice(p, f)))
console.log("rules", ids.size, "groups", groups.size)
init()
for (let it = 0; it < +iters; it++) {
  const counts = new Float64Array(ids.size)
  let ll = 0, used = 0
  pairs.forEach((p, k) => {
    let best = -1, bz = 0
    p.forms.forEach((f, j) => { const z = run(p, f, lat[k][j], null, 0) / 1; if (z > bz) [best, bz] = [j, z] })
    if (best < 0) return
    // a pair that is no better than noise (about 1/12 a letter) is a translation, not a respelling
    const noise = 0.06 ** p.q.length
    const trust = bz / (bz + noise * 0.5)
    ll += Math.log2(bz + noise * 0.5) * p.w; used += trust * p.w
    if (trust > 0.05) run(p, p.forms[best], lat[k][best], counts, p.w * trust)
  })
  const sums = new Float64Array(groups.size)
  counts.forEach((c, r) => { sums[scriptBeta[r]] += Math.max(0, c - 0.3) })
  for (let r = 0; r < counts.length; r++) prob[r] = Math.max(0, counts[r] - 0.3) / (sums[scriptBeta[r]] + 0.5)
  console.log(it, "ll", (ll / pairs.length).toFixed(3), "trusted", (used / pairs.reduce((s, p) => s + p.w, 0)).toFixed(3), "alive", prob.filter((x) => x > 0).length)
}
// how often each name chunk is used at all is folded into the cost: P(chunk length) stays implicit
const rules = [...ids].filter(([, id]) => prob[id] > 1e-4).map(([k, id]) => { const [s, a, b] = k.split("|"); return [+s, a, b, +(-Math.log2(prob[id])).toFixed(2)] })
console.log("rules kept", rules.length)
writeFileSync(out, JSON.stringify(rules))
