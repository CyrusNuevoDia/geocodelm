// node speed.ts <a forward/encoder package>   Time to encode one search in one thread, best of 15: Ettin against the letter-level encoder.
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { openEncoder, openTokenizer } from "./src/ettin.ts"

const read = (name: string) => new Uint8Array(readFileSync(new URL(name, import.meta.url))).buffer
const tokenize = openTokenizer(new Uint16Array(read("work/parity/merges.bin")))
const ettin = openEncoder(read("src/ettin.wasm"), new Float32Array(read("work/parity/pieces.bin")), new Float32Array(read("work/parity/network.bin")))
const { model } = await (await import(resolve(process.argv[2], "dist/index.js"))).open()

const kinds = new Int32Array(read("base/work/validation.kind.bin"))
const texts = readFileSync(new URL("base/work/validation.txt", import.meta.url), "utf8").split("\n")
for (const [name, kind] of Object.entries({ latin: 1, other: 2, typo: 3, messy: 8, long: 9 })) {
  const all = texts.filter((_, i) => kinds[i] === kind)
  const some = all.filter((_, i) => i % Math.floor(all.length / 150) === 0)
  const line = Object.entries({ ettin: (t: string) => ettin(tokenize(t)), letters: (t: string) => model.encode(t) }).map(([who, encode]) => {
    const ms = some.map((t) => { let best = Infinity; for (let i = 0; i < 15; i++) { const from = performance.now(); encode(t); best = Math.min(best, performance.now() - from) } return best }).sort((a, b) => a - b)
    return `${who} p50 ${ms[ms.length >> 1].toFixed(2)} ms, p95 ${ms[Math.floor(ms.length * 0.95)].toFixed(2)} ms`
  })
  console.log(name.padEnd(6), line.join("   "))
}
