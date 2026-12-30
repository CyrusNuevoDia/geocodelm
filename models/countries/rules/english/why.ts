// PACKS=<folder> node models/countries/rules/english/why.ts "NZ:Manaia" "US:Custer MT" … : what each search finds, and the features behind it.
import { FEATURES } from "../../engine/index.ts"
import { packIn } from "./given.ts"

for (const arg of process.argv.slice(2)) {
  const [country, query] = [arg.slice(0, 2), arg.slice(3)]
  const pack = packIn(country)
  console.log(`## ${arg}`)
  for (const r of pack.find(query, 3)) console.log(`   ${JSON.stringify(r).slice(0, 220)}`)
  for (const c of pack.explain(query, 3)) console.log(`      ${c.score.toFixed(2)} ${c.features.map((v, i) => (v ? `${FEATURES[i]} ${v.toFixed(2)}` : "")).filter(Boolean).join(", ")}`)
}
