// node models/countries/rules/latin/lab/why.ts <folder> "ES|41002 Sevilla" ...: the features of the best four.
import { readFileSync } from "node:fs"
import { FEATURES, openPack } from "../../../engine/index.ts"
const [dir, ...rest] = process.argv.slice(2)
const short = rest[0] === "--short" // the best answer alone
const asked = short ? rest.slice(1) : rest
for (const one of asked) {
  const [country, text] = one.split("|")
  const { buffer, byteOffset, byteLength } = readFileSync(`${dir}/${country}.bin`)
  const pack = openPack(buffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer)
  if (short) {
    const [h] = pack.find(text, 1)
    console.log(`${one}  ->  ${h ? `${h.name}, ${h.region} [${h.kind}] ${h.lat},${h.lng} ${h.confidence}` : "nothing"}`)
    continue
  }
  console.log(`== ${one}`)
  for (const h of pack.find(text, 4)) console.log(`   ${h.name}, ${h.region} [${h.kind}] ${h.lat},${h.lng} ${h.confidence}`)
  for (const c of pack.explain(text, 4)) console.log(`   #${c.place} ${c.score.toFixed(2)} ${c.lat.toFixed(2)},${c.lng.toFixed(2)} ${c.features.map((v, i) => (v ? `${FEATURES[i]}=${v.toFixed(2)}` : "")).filter(Boolean).join(" ")}`)
}
