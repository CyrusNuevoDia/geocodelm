// how the marginal value/bit curve looks, using the real alias pool and simple code
import { loadPlaces, loadAliases } from "../build/data.ts"
import { fold, spellings } from "../src/fold.ts"
const isLatin = (s: string) => !/[^\p{Script=Latin}\p{M}\p{N}\p{P}\p{Zs}\p{Lm}\p{S}]/u.test(s)
const places = loadPlaces(), byId = new Map(places.map((p, i) => [p.id, i]))
const nameTo = new Map<string, number>()
places.forEach((p, i) => { for (const s of spellings(p.name)) if (!nameTo.has(s)) nameTo.set(s, i) })
const claim = new Map<string, number>()
const al = loadAliases().map((a) => ({ i: byId.get(a.id)!, f: fold(a.text), latin: isLatin(a.text) })).filter((a) => a.f)
for (const a of [...al].sort((x, y) => x.i - y.i)) if (!claim.has(a.f)) claim.set(a.f, a.i)
places.forEach((p, i) => { for (const s of [fold(p.name), fold(p.ascii)]) if ((claim.get(s) ?? Infinity) > i) claim.set(s, i) })
for (const latin of [true, false]) {
  const pool = al.filter((a) => a.latin === latin && a.f.length >= 3 && claim.get(a.f) === a.i)
  const total = pool.reduce((s, a) => s + places[a.i].population + 1, 0)
  let already = 0, blocked = 0
  for (const a of pool) { const n = nameTo.get(a.f); if (n === a.i) already += places[a.i].population; else if (n !== undefined) blocked += places[a.i].population }
  console.log(latin, pool.length, "resolved by name", already / total, "hidden by a smaller place's name", blocked / total)
}
// rank distribution among stored
const seen = new Set<string>(), hist = new Float64Array(20); let n = 0
for (const a of al.filter((a) => claim.get(a.f) === a.i && a.f.length >= 3 && a.i < 20000)) { if (seen.has(a.f)) continue; seen.add(a.f); hist[Math.floor(Math.log2(a.i + 8))]++; n++ }
let H = 0; hist.forEach((c, b) => { if (c) H += (c / n) * (-Math.log2(c / n) + b) }); console.log(n, "bits per value", H)
const cnt = new Map<number, number>(); seen.clear(); for (const a of al) if (a.i < 20000 && !seen.has(a.f) && claim.get(a.f) === a.i && a.f.length >= 3) { seen.add(a.f); cnt.set(a.i, (cnt.get(a.i) ?? 0) + 1) }
let E = 0; for (const c of cnt.values()) E -= (c / n) * Math.log2(c / n); console.log("empirical entropy", E)
