// node models/countries/rules/english/named.ts [US,CA,...]
//
// The scores judge positions only. This asks up to 3,000 bare postcodes of each country, and compares the name shown with those the postcode file gives.
import { readFileSync } from "node:fs"
import { fold } from "../../../../evals/noise.ts"
import { packIn } from "./given.ts"

const DATA = new URL("../../../../datasets/packs/english/", import.meta.url)
const rows = (file: string) => readFileSync(new URL(file, DATA), "utf8").split("\n").map((l) => l.split("\t"))

for (const country of (process.argv[2] ?? "US,CA,AU,NZ,GB,IE").split(",")) {
  const names = new Map<string, string[]>()
  for (const c of rows(`postcodes-${country}.tsv`)) if (c[2]) names.get(c[1])?.push(fold(c[2])) ?? names.set(c[1], [fold(c[2])])
  const land = new Set(rows(`places-${country}.tsv`).filter((c) => /^[LST]$/.test(c[6])).map((c) => fold(c[1])))
  const settled = new Set(rows(`places-${country}.tsv`).filter((c) => c[6] === "P").map((c) => fold(c[1])))
  const codes = [...names].filter((_, i, all) => i % Math.ceil(all.length / 3000) === 0)
  const shown = codes.map(([code, own]) => ({ own, hit: packIn(country).find(code, 1)[0] })).filter((s) => s.hit?.kind === "postcode").map((s) => ({ ...s, name: fold(s.hit.name) }))
  const share = (n: number) => `${((100 * n) / shown.length).toFixed(1)}%`
  const same = shown.filter((s) => s.own.some((o) => o.includes(s.name) || s.name.includes(o))).length
  console.log(`${country}: ${shown.length} of ${codes.length} codes are answered with a postcode. Name as in the postcode file ${share(same)}, name of an airport, reserve, island or locality ${share(shown.filter((s) => land.has(s.name) && !settled.has(s.name)).length)}`)
}
