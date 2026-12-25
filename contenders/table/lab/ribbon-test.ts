import { hashKey, ribbon } from "../src/ribbon.ts"
import { solve } from "../build/solve.ts"
for (const load of [0.95, 0.98, 0.99, 1.0, 1.02]) {
  const n = 100000, len = 20, words = Math.ceil((n * len) / load / 32)
  const entries = Array.from({ length: n }, (_, i) => ({ key: hashKey("key" + i), bits: Array.from({ length: len }, () => +(Math.random() < 0.5)) }))
  let t = performance.now()
  const { solution, kept } = solve(entries, words)
  const built = performance.now() - t
  const get = ribbon(solution)
  t = performance.now()
  let bad = 0
  entries.forEach((e, i) => { if (kept[i] && e.bits.some((b, k) => get(e.key, k) !== b)) bad++ })
  console.log(load, "kept", kept.filter(Boolean).length / n, "bad", bad, "build ms", built | 0, "us/key", ((performance.now() - t) * 1000 / n).toFixed(2), "bits/kept", (words * 32 / kept.filter(Boolean).length).toFixed(3))
}
