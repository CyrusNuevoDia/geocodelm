// node models/countries/rules/latin/lab/check.ts: which lines of names.ts and regions.ts match nothing in GeoNames, and the regions as they'll be shown.
import { readFileSync } from "node:fs"
import { ALSO } from "../names.ts"
import type { Source } from "../../../engine/rules.ts"
import { REGIONS } from "../regions.ts"
import { rules } from "../index.ts"
const read = (c: string) => readFileSync(`datasets/packs/engine/source/${c}.tsv`, "utf8").trimEnd().split("\n").map((l) => l.split("\t"))
const by = new Map<string, string[][]>()
const of = (c: string) => by.get(c) ?? by.set(c, read(c)).get(c)!
for (const key of ALSO.keys()) {
  const [country, name] = key.split("|")
  const places = of(country).filter((c) => c[6] === "P" && (+c[14] > 1000 || /^PPL[AC]/.test(c[7])))
  if (places.some((c) => c[1] === name)) continue
  const plain = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
  const near = places.filter((c) => [c[1], c[2], ...c[3].split(",")].some((n) => plain(n) === plain(name))).sort((a, b) => +b[14] - +a[14]).slice(0, 3)
  console.log(key, "->", near.map((c) => `${c[1]} (${c[14]})`).join("; ") || "NOTHING")
}
for (const [country, regions] of Object.entries(REGIONS)) {
  const codes = new Set(of(country).filter((c) => c[7] === "ADM1").map((c) => c[10]))
  const missing = Object.keys(regions).filter((c) => !codes.has(c)), rest = [...codes].filter((c) => !regions[c])
  if (missing.length || rest.length) console.log(country, "in regions.ts only:", missing.join(" "), "in GeoNames only:", rest.join(" "))
}

for (const country of Object.keys(rules))
  console.log(country, of(country).filter((c) => c[7] === "ADM1").map((c) => {
    const place: Source = { id: +c[0], kind: "area", level: 1, code: c[7], name: c[1], names: [], others: [], lat: +c[4], lng: +c[5], codes: c.slice(10, 14), population: +c[14] || 0 }
    rules[country].change!(place)
    return `${place.name} (${place.names.join(" ")})`
  }).join(", ").slice(0, 700))
