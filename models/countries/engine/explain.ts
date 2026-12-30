// node models/countries/engine/explain.ts <ISO> <search>... [packs=models/countries/dist] : the first candidates with their features, and what find() makes of them
import { readFileSync } from "node:fs"
import { FEATURES, openReader } from "./index.ts"

const folder = process.argv.find((a) => a.startsWith("packs="))?.slice(6) ?? "models/countries/dist"
const [country, ...searches] = process.argv.slice(2).filter((a) => !a.startsWith("packs="))
const file = readFileSync(`${folder}/${country}.bin`)
const pack = openReader(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer)
for (const search of searches) {
  console.log(`\n${search}`)
  for (const c of pack.explain(search, 5)) console.log(`  ${c.score.toFixed(2)}  ${c.lat.toFixed(2)},${c.lng.toFixed(2)}  ${FEATURES.flatMap((f, i) => (c.features[i] ? [`${f} ${+c.features[i].toFixed(2)}`] : [])).join(", ")}`)
  for (const f of pack.find(search, 2)) console.log(`  -> ${[f.name, f.region].filter(Boolean).join(", ")} [${f.kind}] ${f.lat},${f.lng} sure ${f.confidence} covered ${f.covered}`)
}
