// Learns one reading per Han character from (Han alias, romanised name) pairs. node lab/han-em.ts <CN|JP> <out>
import { writeFileSync } from "node:fs"
import { places, plainForms, train } from "./common.ts"
const [zone, out] = process.argv.slice(2)
const zones = zone === "CN" ? ["CN", "TW", "HK", "MO", "SG", "MY"] : ["JP"]
const LONGEST = 6
const latin = new Map<number, Set<string>>()
for (const a of train) if (a.latin && zones.includes(places[a.i].country)) { const s = a.s.replace(/[^a-z]/g, ""); if (s.length > 1) latin.get(a.i)?.add(s) ?? latin.set(a.i, new Set([s])) }
const pairs: { chars: string[]; forms: string[] }[] = []
for (const a of train) {
  if (!zones.includes(places[a.i].country)) continue
  const chars = [...a.text.normalize("NFKC").replace(/[\s・·]/g, "")]
  if (!chars.every((c) => /\p{Script=Han}/u.test(c)) || chars.length > 8) continue
  const forms = [...new Set([...plainForms[a.i].map((f) => f.replace(/ /g, "")), ...(zone === "CN" ? [] : []), ...(latin.get(a.i) ?? [])])].filter((f) => f.length >= chars.length && f.length <= 28)
  if (forms.length) pairs.push({ chars, forms })
}
console.log(zone, "pairs", pairs.length)
let prob = new Map<string, number>()
const get = (c: string, s: string) => prob.get(c + s) ?? 0
for (let it = 0; it < 12; it++) {
  const counts = new Map<string, Map<string, number>>()
  let ll = 0
  for (const { chars, forms } of pairs) {
    // soft choice among the spellings known for the place
    const runs = forms.map((f) => {
      const n = chars.length, m = f.length, F = Array.from({ length: n + 1 }, () => new Float64Array(m + 1)), B = Array.from({ length: n + 1 }, () => new Float64Array(m + 1))
      const p = (i: number, j: number, l: number) => (it === 0 ? 1 / 6 / 26 ** Math.min(l, 3) : get(chars[i], f.slice(j, j + l)) + 1e-7 / 26 ** l)
      F[0][0] = 1
      for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) if (F[i][j]) for (let l = 1; l <= LONGEST && j + l <= m; l++) F[i + 1][j + l] += F[i][j] * p(i, j, l)
      B[n][m] = 1
      for (let i = n - 1; i >= 0; i--) for (let j = 0; j < m; j++) for (let l = 1; l <= LONGEST && j + l <= m; l++) B[i][j] += B[i + 1][j + l] * p(i, j, l)
      return { f, F, B, p, z: F[n][m] }
    })
    const z = runs.reduce((s, r) => s + r.z, 0)
    if (!z) continue
    ll += Math.log2(z)
    for (const r of runs) for (let i = 0; i < chars.length; i++) for (let j = 0; j < r.f.length; j++) if (r.F[i][j]) for (let l = 1; l <= LONGEST && j + l <= r.f.length; l++) {
      const w = (r.F[i][j] * r.p(i, j, l) * r.B[i + 1][j + l]) / z
      if (w < 1e-4) continue
      const t = counts.get(chars[i]) ?? counts.set(chars[i], new Map()).get(chars[i])!
      const s = r.f.slice(j, j + l)
      t.set(s, (t.get(s) ?? 0) + w)
    }
  }
  prob = new Map()
  // syllables common across characters are likelier readings
  const common = new Map<string, number>()
  for (const t of counts.values()) { const n = [...t.values()].reduce((a, b) => a + b, 0); for (const [s, w] of t) common.set(s, (common.get(s) ?? 0) + w / n) }
  const all = [...common.values()].reduce((a, b) => a + b, 0)
  for (const [c, t] of counts) { const n = [...t.values()].reduce((a, b) => a + b, 0); for (const [s, w] of t) prob.set(c + s, (w + (2 * common.get(s)!) / all) / (n + 2)) }
  console.log(it, (ll / pairs.length).toFixed(2))
}
const best = new Map<string, [string, number]>()
for (const [k, p] of prob) { const c = [...k][0], s = k.slice(c.length); if (p > (best.get(c)?.[1] ?? 0)) best.set(c, [s, p]) }
writeFileSync(out, JSON.stringify(Object.fromEntries([...best].map(([c, [s]]) => [c, s]))))
console.log(best.size, [..."北京市上海东京都大阪广州深圳川山田島岛縣县沙加緬度旧金洛杉磯纽約德里伯克利区鎮"].map((c) => c + (best.get(c)?.[0] ?? "?")).join(" "))
console.log("distinct", new Set([...best.values()].map((x) => x[0])).size)
