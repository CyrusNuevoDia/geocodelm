// node extras/postcodes/score/world.ts <data file> [each=200]
//
// "59440 Dourlers" for every country: rows of the postcode file, as many from each, asked with their town and nothing else.
// The test's towns are nearly all French, so this shows whether a rule holds elsewhere. It uses no test row.
import { readFileSync } from "node:fs"
import { brotliDecompressSync } from "node:zlib"
import { distanceKm } from "../../../bench/places.ts"
import { WIDTH } from "../src/written.ts"
import { open } from "./beside.ts"

const [data, each = "200"] = process.argv.slice(2)
const postcodes = open(new Uint8Array(brotliDecompressSync(readFileSync(data))))
const rows = new Map<string, string[][]>()
for (const line of readFileSync("data/geonames-postcodes/allCountries.txt", "utf8").split("\n")) {
  const row = line.split("\t")
  if ((WIDTH.has(row[0]) || row[0] === "GB") && row[2] && /^\p{Script=Latin}/u.test(row[2])) rows.get(row[0])?.push(row) ?? rows.set(row[0], [row])
}
const scores: { country: string; cases: number; right: number; first: number; none: number }[] = []
const sureness = [0, 0.3, 0.5, 0.7, 0.9, 1.01].map((low) => ({ low, cases: 0, right: 0 }))
let seed = 7
const random = () => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x80000000)
for (const [country, all] of rows) {
  if (all.length < 20 || country === "GB") continue
  const score = { country, cases: Math.min(+each, all.length), right: 0, first: 0, none: 0 }
  for (let i = 0; i < score.cases; i++) {
    const [, code, name, , , , , , , lat, lng] = all[Math.floor(random() * all.length)]
    const town = name.replace(/\s*\(.*/, "")
    const [hit] = postcodes.find(i % 2 ? `${code} ${town}` : `${town} ${code}`)
    if (!hit) { score.none++; if (process.env.SHOW?.includes(country) && score.none < 9) console.log(country, code, town); continue }
    const right = hit.country === country && distanceKm(hit.lat, hit.lng, +lat, +lng) <= 50
    if (hit.country === country) score.first++
    if (right) score.right++
    const bin = sureness.findLast((b) => hit.confidence >= b.low)!
    bin.cases++
    if (right) bin.right++
  }
  scores.push(score)
}
const share = (of: typeof scores, what: "right" | "first" | "none") => ((100 * of.reduce((sum, s) => sum + s[what] / s.cases, 0)) / of.length).toFixed(1)
console.log(`${scores.length} countries evenly: right country ${share(scores, "first")}, and within 50 km ${share(scores, "right")}, no answer ${share(scores, "none")}`)
console.log("right by confidence:", sureness.filter((b) => b.cases).map((b) => `${b.low}+ ${((100 * b.right) / b.cases).toFixed(1)} of ${b.cases}`).join(", "))
console.log(scores.sort((a, b) => a.first / a.cases - b.first / b.cases).map((s) => `${s.country} ${Math.round((100 * s.first) / s.cases)}/${Math.round((100 * s.none) / s.cases)}`).join("  "))
// Houses on English streets, written without the word street: "1250 Springfield". None is a postcode, though some do have a town of that name.
const english = [...rows.get("US")!, ...rows.get("GB")!].filter((row) => /^[A-Z][a-z]+(?: [A-Z][a-z]+)?$/.test(row[2]))
let answered = 0
for (let i = 0; i < 2000; i++) if (postcodes.find(`${1000 + Math.floor(random() * 9000)} ${english[Math.floor(random() * english.length)][2]}`).length) answered++
console.log(`four digits and an English name: ${(answered / 20).toFixed(1)}% get a postcode`)
