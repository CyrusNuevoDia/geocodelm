// node --expose-gc models/countries/rules/asia/try/cost.ts: memory and time to open each pack through the engine, and the size of our reader's code.
import { readFileSync } from "node:fs"
import { stripTypeScriptTypes } from "node:module"
import { brotliCompressSync } from "node:zlib"
import { openPack } from "../../../engine/index.ts"
const code = ["open", "read", "format", "kinds", "sound"].map((f) => stripTypeScriptTypes(readFileSync(new URL(`../${f}.ts`, import.meta.url), "utf8"))).join("\n")
console.log(`reader's code: ${code.length} bytes without types, ${brotliCompressSync(code).length} after brotli, not minified`)
const used = () => { globalThis.gc?.(); const m = process.memoryUsage(); return (m.heapUsed + m.arrayBuffers) / 1e6 }
for (const [c, text] of [["CN", "广东省深圳市南山区"], ["JP", "東京都渋谷区"], ["TW", "高雄市左營區"], ["HK", "Mong Kok"], ["MO", "氹仔"], ["KR", "부산 해운대구"]]) {
  const file = readFileSync(`models/countries/dist/${c}.bin`), bytes = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer
  const before = used(), began = performance.now(), pack = openPack(bytes), opened = performance.now()
  const [hit] = pack.find(text), first = performance.now()
  pack.find("Shenzhn Guangdng"); const typo = performance.now()
  console.log(`${c}: ${file.length} bytes, ${brotliCompressSync(file).length} after brotli, opens in ${(opened - began).toFixed(0)} ms, first search ${(first - opened).toFixed(1)}, first misspelt one ${(typo - first).toFixed(0)}, ${(used() - before).toFixed(0)} MB more in use -> ${JSON.stringify(hit)}`)
}
