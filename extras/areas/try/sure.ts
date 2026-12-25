// How often invented names and real other names of areas hit a key, by its length and by how it was matched. For setting confidences.
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { areas } from "../build/names.ts"
import { fold } from "../src/sound.ts"
const index = await (await import(resolve(process.argv[2], "index.js"))).open()
const fakes = readFileSync("data/bench/dev.jsonl", "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)).filter((r) => r.kind === "fake").map((r) => r.query as string)
const real = areas.flatMap((a, i) => a.folds.filter((_, n) => (n + i) % 25 === 0))
const hits = new Map<string, [number, number]>()
const sets: string[][] = [fakes, real]
for (const [side, texts] of sets.entries()) for (const text of texts) {
  const found = index.find(text)
  const { key, full, dropped } = index.keysOf(fold(text))
  const how = !found ? "nothing" : `${found.confidence >= 0.97 ? "exact" : found.confidence === 0.9 || found.confidence === 0.75 ? "stored" : found.confidence <= 0.5 ? "close" : "own"} ${dropped.length > 3 ? "with kind" : ""} ${/\p{Script=Han}/u.test(key) ? "Han" : ""} ${key === full ? "short" : ""} ${Math.min(9, key.length)}`
  const n = hits.get(how) ?? hits.set(how, [0, 0]).get(how)!
  n[side]++
}
console.log(`${fakes.length} fakes, ${real.length} real names`)
for (const [how, [f, r]] of [...hits].sort()) console.log(how.padEnd(34), `fakes ${((100 * f) / fakes.length).toFixed(1)}%`.padEnd(14), `real ${((100 * r) / real.length).toFixed(1)}%`)
