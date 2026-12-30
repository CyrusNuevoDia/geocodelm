// node models/countries/names/prove.ts <folder before> <folder after> [ISO codes, or all there are] [--raw]
// Asks both packs every tuning search of evals/countries/test and evals/countries/judge of their country, the country's 300 largest places, and the old and new names of its
// regions, for five answers each, and counts the answers that differ in anything but the region. --raw reads East Asian packs without the names in their header.
import { readdirSync, readFileSync } from "node:fs"
import { openPack, type Pack } from "../engine/index.ts"
import { isHeld, rows } from "../../../evals/countries/test/rows.ts"
import { rename } from "./apply.ts"
import { withRegions } from "./asia.ts"

const [before, after, ...asked] = process.argv.slice(2).filter((a) => !a.startsWith("--"))
const read = (path: string): Pack => {
  const file = readFileSync(path)
  const buffer = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer
  return process.argv.includes("--raw") ? openPack(buffer) : withRegions(buffer, openPack(buffer))
}
const searches = new Map<string, string[]>()
const add = (country: string, text: string) => searches.get(country)?.push(text) ?? searches.set(country, [text])
for (const r of rows) if (!isHeld(r)) add(r.country, r.query)
for (const line of readFileSync("datasets/addresses/tuning.jsonl", "utf8").trimEnd().split("\n")) { const r = JSON.parse(line); add(r.country, r.query) }
const tuning = new Map([...searches].map(([c, list]) => [c, list.length]))
const cities = readFileSync("datasets/geonames/cities500.txt", "utf8").trimEnd().split("\n").map((l) => l.split("\t")).sort((a, b) => +b[14] - +a[14])
for (const [country, list] of Map.groupBy(cities, (c) => c[8])) for (const c of list.slice(0, 300)) add(country, c[1])

for (const country of asked.length ? asked : readdirSync(after).flatMap((f) => f.match(/^([A-Z]{2})\.bin$/)?.[1] ?? [])) {
  const [old, now] = [read(`${before}/${country}.bin`), read(`${after}/${country}.bin`)]
  const out = { country, tuning: tuning.get(country) ?? 0, searches: 0, answers: 0, region: 0, "own name": 0, "own name, first answer to a tuning search": 0, "old names found": 0, "new names found": 0, renamed: 0, other: 0, examples: [] as string[] }
  const renamed = rename(readFileSync(`${before}/${country}.bin`)).changed
  for (const [from, to] of renamed) {
    out.renamed++
    for (const [name, count] of [[from, "old names found"], [to, "new names found"]] as const) if (now.find(name, 5).some((f) => f.region === to || (!f.region && [from, to].includes(f.name)))) out[count]++
  }
  for (const [i, text] of [...(searches.get(country) ?? []), ...renamed.flat()].entries()) {
    const tuned = i < out.tuning
    out.searches++
    const [a, b] = [old.find(text, 5), now.find(text, 5)]
    if (a.length !== b.length) { out.other++; continue }
    a.forEach((x, i) => {
      const y = b[i]
      out.answers++
      if (x.region !== y.region) out.region++
      if (JSON.stringify({ ...x, region: 0, name: 0 }) !== JSON.stringify({ ...y, region: 0, name: 0 }) || !x.region !== !y.region) { out.other++; out.examples.push(`${text}: ${JSON.stringify(x)} ${JSON.stringify(y)}`) }
      else if (x.name !== y.name) {
        // The answer is the region itself.
        if (x.kind === "area" && !x.region) { out["own name"]++; if (i === 0 && tuned) out["own name, first answer to a tuning search"]++; if (i === 0 && out.examples.length < 3) out.examples.push(`${text}: ${x.name} > ${y.name}`) }
        else { out.other++; out.examples.push(`${text}: ${x.name} > ${y.name}`) }
      }
    })
  }
  out.examples = out.examples.slice(0, 5)
  console.log(JSON.stringify(out))
}
