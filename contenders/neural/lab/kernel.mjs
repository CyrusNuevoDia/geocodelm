import { readFileSync } from "node:fs"
const memory = new WebAssembly.Memory({ initial: 2048 })
const { exports: E } = (await WebAssembly.instantiate(readFileSync(new URL("../src/engine.wasm", import.meta.url)), { env: { memory } })).instance
const base = (E.__heap_base.value + 15) & ~15
const all = new Float32Array(memory.buffer, base); for (let i = 0; i < 4e6; i++) all[i] = Math.random() - 0.5
for (const [n, a, b] of [[24, 64, 64], [24, 64, 128], [24, 64, 192], [24, 128, 64], [24, 16, 24], [12, 256, 512], [1, 128, 128]]) {
  const x = base, w = base + 4 * 65536, y = w + 4 * a * b + 64, s = []
  for (let r = 0; r < 300; r++) { const t = performance.now(); for (let i = 0; i < 200; i++) E.project(x, n, a, b, w, w, y); s.push((performance.now() - t) / 200) }
  s.sort((p, q) => p - q); console.log(`${n}x${a}x${b}`, (n * a * b / s[0] / 1e6).toFixed(1), "GMAC/s best", (n * a * b / s[150] / 1e6).toFixed(1), "median")
}
