// node train/parity.ts <folder>   Compares the packaged engine with work/parity.json.
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
const { open } = await import(resolve(process.argv[2], "dist/index.js"))
const { model } = await open()
const cases = JSON.parse(readFileSync(new URL("../work/parity.json", import.meta.url), "utf8"))
let [none, near, read, found, top] = [0, 0, 0, 0, 0]
for (const c of cases) {
  none = Math.max(none, Math.abs(model.encode(c.text) - c.none))
  const own = model.search(32).map((x: any) => x.place)
  found += c.places.filter((p: number) => own.includes(p)).length / 32 / cases.length
  const scored = model.read(c.places)
  scored.forEach((s: any, i: number) => { near = Math.max(near, Math.abs(s.near - c.near[i])); read = Math.max(read, Math.abs(s.score - c.read[i])) })
  const argmax = (values: number[]) => values.indexOf(Math.max(...values))
  top += +(argmax(scored.map((s: any) => s.score)) === argmax(c.read)) / cases.length
}
console.log({ cases: cases.length, "largest difference": { none, near, read }, "shortlist shared": found, "same answer": top })
