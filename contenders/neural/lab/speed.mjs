import { readFileSync } from "node:fs"
const memory = new WebAssembly.Memory({ initial: 2048 })
const { exports: E } = (await WebAssembly.instantiate(readFileSync(new URL("../src/engine.wasm", import.meta.url)), { env: { memory } })).instance
let at = E.__heap_base.value
const f32 = (n) => { at = (at + 15) & ~15; const a = new Float32Array(memory.buffer, at, n); at += 4 * n; for (let i = 0; i < n; i++) a[i] = (Math.random() - 0.5) * 0.1; return a }
const T = 12, c = 24, D = 128, N = 238000
const tokens = new Uint16Array(memory.buffer, at, 48).map((_, i) => i + 2); at += 96
const letters = f32(4000 * c)
const bench = (name, f, n = 200) => { for (let i = 0; i < 50; i++) f(); const s = []; for (let i = 0; i < n; i++) { const t = performance.now(); f(); s.push(performance.now() - t) } s.sort((a, b) => a - b); console.log(name.padEnd(20), "min", s[0].toFixed(2), "p50", s[n >> 1].toFixed(2), "p95", s[Math.floor(n * 0.95)].toFixed(2), "ms") }
const h = f32(48 * 256), e = f32(256)
for (const [d, wide, blocks, label] of [[128, 256, 0b10101, "128 x4"], [192, 384, 0b10101, "192 x4"], [256, 512, 0b10101, "256 x4"], [256, 512, 0b1010101, "256 x6"]]) {
  const w = f32(4_000_000)
  bench(`query ${label}`, () => E.query(tokens.byteOffset, T, d, wide, 4, blocks, c, D, letters.byteOffset, w.byteOffset, h.byteOffset, e.byteOffset))
}
const vectors = new Int8Array(memory.buffer, (at = (at + 15) & ~15), N * D); at += N * D
for (let i = 0; i < vectors.length; i++) vectors[i] = i * 31
const bucket = new Uint8Array(memory.buffer, at, N); at += N; at = (at + 15) & ~15
const best = new Uint32Array(memory.buffer, at, 64); at += 256; const scores = f32(64), prior = f32(26)
for (let i = 0; i < 128; i++) e[i] = Math.random() - 0.5
bench("search", () => E.search(e.byteOffset, vectors.byteOffset, bucket.byteOffset, N, D, prior.byteOffset, 100, 320, 32, best.byteOffset, scores.byteOffset))
const ids = new Uint16Array(memory.buffer, at, N * 11); at += N * 22; at = (at + 15) & ~15
const starts = new Uint32Array(memory.buffer, at, N + 1); at += 4 * (N + 1); starts.forEach((_, i) => (starts[i] = i * 11))
const country = new Uint16Array(memory.buffer, at, N); at += 2 * N
const w = f32(500000), tri = f32(13000 * 128), countries = f32(250 * 128)
for (const [d, k, blocks] of [[64, 32, 2], [64, 24, 2], [64, 16, 2], [96, 16, 2], [64, 32, 1]])
  bench(`rerank d${d} k${k} x${blocks}`, () => E.rerank(h.byteOffset, T, d, 4, blocks, best.byteOffset, scores.byteOffset, k, ids.byteOffset, starts.byteOffset, country.byteOffset, bucket.byteOffset, tri.byteOffset, countries.byteOffset, w.byteOffset))
const spelled = new Uint16Array(memory.buffer, at, 13200 * 3); at += 13200 * 6
const out = f32(13200 * 128), gate = f32(64)
bench("trigrams", () => E.trigrams(spelled.byteOffset, 13200, c, 128, D, letters.byteOffset, w.byteOffset, out.byteOffset), 5)
bench("places", () => E.places(ids.byteOffset, starts.byteOffset, country.byteOffset, N, D, tri.byteOffset, gate.byteOffset, countries.byteOffset, 320, vectors.byteOffset), 5)
console.log("memory", (at / 1e6).toFixed(0), "MB", process.arch)
