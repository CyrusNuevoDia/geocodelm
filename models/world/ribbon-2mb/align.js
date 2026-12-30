// Learn many-to-one romanizations using monotone EM alignment of GeoNames aliases.
import fs from "node:fs"
import { fold } from "./common.js"
const data = "../../../../datasets/train/"
const places = new Map(
  fs
    .readFileSync(data + "places.jsonl", "utf8")
    .trim()
    .split("\n")
    .map((x) => {
      const p = JSON.parse(x)
      return [p.id, fold(p.name)]
    }),
)
const pairs = [],
  chars = new Map()
function id(c) {
  if (!chars.has(c)) chars.set(c, chars.size)
  return chars.get(c)
}
for (
  const line of fs
    .readFileSync(data + "aliases.jsonl", "utf8")
    .trimEnd()
    .split("\n")
) {
  const { text, id: pid } = JSON.parse(line),
    src = fold(text),
    tgt = places.get(pid)
  if (
    !/^[\u0370-\u10ff\u3040-\u30ff]+$/.test(src) ||
    !tgt ||
    !/^[a-z]+$/.test(tgt) ||
    src.length < 3 ||
    src.length > 22 ||
    tgt.length > 22 ||
    tgt.length < 3 ||
    tgt.length > src.length * 2.7 ||
    src.length > tgt.length * 2
  ) {
    continue
  }
  pairs.push([Array.from(src, id), tgt])
}
console.log(pairs.length, chars.size)
const count = chars.size,
  W = 24,
  D = 18300
const prior = [0.12, 0.64 / 26, 0.21 / 676, 0.03 / 17576]
let weights = new Float32Array(count * D)
const f = new Float64Array(W * W),
  g = new Float64Array(W * W),
  t = new Uint32Array(W * 4)
for (let epoch = 0; epoch < 6; epoch++) {
  const sums = new Float32Array(count * D),
    tot = new Float32Array(count)
  for (const [src, tgt] of pairs) {
    const n = src.length,
      m = tgt.length
    for (let j = 0; j <= m; j++) {
      let a = 0
      for (let k = 1; k <= 3 && j + k <= m; k++) {
        a = 26 * a + tgt.charCodeAt(j + k - 1) - 96
        t[4 * j + k] = a
      }
    }
    f.fill(0)
    g.fill(0)
    f[0] = 1
    g[n * W + m] = 1
    for (let i = 0; i < n; i++) {
      const h = src[i] * D
      for (let j = 0; j <= m; j++) {
        let prob = f[i * W + j]
        if (!prob) continue
        for (let k = 0; k <= 3 && k + j <= m; k++) {
          f[(i + 1) * W + j + k] += prob * (weights[h + t[j * 4 + k]] + prior[k] * (epoch ? 0.003 : 1))
        }
      }
    }
    const z = f[n * W + m]
    if (!z) continue
    for (let i = n - 1; i >= 0; i--) {
      const c = src[i],
        h = c * D
      for (let j = 0; j <= m; j++) {
        let p = 0
        for (let k = 0; k <= 3 && k + j <= m; k++) {
          const index = h + t[4 * j + k]
          const b = g[(i + 1) * W + j + k] * (weights[index] + prior[k] * (epoch ? 0.003 : 1))
          p += b
          const v = (b * f[i * W + j]) / z
          sums[index] += v
          tot[c] += v
        }
        g[i * W + j] = p
      }
    }
  }
  for (let c = 0; c < count; c++) {
    for (let i = 0; i < D; i++) weights[c * D + i] = sums[c * D + i] / (tot[c] + 0.001)
  }
}
function decode(a) {
  let s = ""
  while (a) {
    a--
    s = String.fromCharCode(97 + (a % 26)) + s
    a = Math.floor(a / 26)
  }
  return s
}
const out = {},
  freq = new Uint32Array(count)
for (const [src] of pairs) for (const c of src) freq[c]++
for (const [c, u] of chars) {
  const opts = []
  for (let j = 0; j < D; j++) {
    if (weights[D * u + j] > 0.025) opts.push([decode(j), Math.round(-Math.log(weights[D * u + j]) * 10)])
  }
  opts.sort((a, b) => a[1] - b[1])
  if (opts.length && freq[u] >= 40) out[c] = opts.slice(0, 7)
}
fs.writeFileSync("roman.json", JSON.stringify(out))
