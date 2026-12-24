// node parity.ts   Checks the browser tokenizer and encoder against PyTorch, then times them in one thread.
import { readFileSync } from "node:fs"
import { LONGEST, openEncoder, openTokenizer } from "./src/ettin.ts"

const read = (name: string) => readFileSync(new URL(name, import.meta.url))
const shorts = (name: string) => new Uint16Array(new Uint8Array(read(name)).buffer)
const floats = (name: string) => new Float32Array(new Uint8Array(read(name)).buffer)

const began = performance.now()
const tokenize = openTokenizer(shorts("work/parity/merges.bin"))
const ready = performance.now()
const encode = openEncoder(read("src/ettin.wasm"), floats("work/parity/pieces.bin"), floats("work/parity/network.bin"))
console.log(`tokenizer ready in ${(ready - began).toFixed(1)} ms`)

const texts = read("base/work/validation.txt").toString().split("\n")
const expected = shorts("work/validation.pieces.bin")
const wrong = texts.filter((text, r) => { const ids = tokenize(text); return !expected.subarray(r * LONGEST, (r + 1) * LONGEST).every((id, i) => id === (ids[i] ?? 0)) })
console.log(`tokenizer differs on ${wrong.length} of ${texts.length} searches`, wrong.slice(0, 5))

const rows: number[] = JSON.parse(read("work/parity/rows.json").toString())
const hidden = floats("work/parity/hidden.bin")
let [apart, size] = [0, 0]
rows.forEach((r, i) => encode(tokenize(texts[r])).forEach((x, j) => { apart = Math.max(apart, Math.abs(x - hidden[i * LONGEST * 256 + j])); size = Math.max(size, Math.abs(x)) }))
console.log(`encoder differs by at most ${apart.toExponential(1)} on values up to ${size.toFixed(0)}`)

const times = rows.map((r) => { let ms = Infinity; for (let i = 0; i < 6; i++) { const t = performance.now(); encode(tokenize(texts[r])); ms = Math.min(ms, performance.now() - t) } return ms }).sort((a, b) => a - b)
console.log(`one search: p50 ${times[100].toFixed(2)} ms, p95 ${times[190].toFixed(2)} ms, longest ${times[199].toFixed(2)} ms`)
