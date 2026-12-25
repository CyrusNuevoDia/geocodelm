// node train/simple.ts <built folder> [--misses]   Simple searches made from public lists, to see what a build gets wrong: countries in
// 32 languages, regions, and towns with words around them. Uses only data/train, so it's safe for either kind of build.
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { distanceKm } from "../../../bench/places.ts"

const { open } = await import(resolve(process.argv[2], "dist/index.js"))
const { forward } = await open()
const LANGUAGES = "en fr de es it pt nl pl ru uk tr ar fa zh zh-Hant ja ko hi sv da fi cs hu ro el he id vi th nb hr bg".split(" ")
type Place = { name: string; country: string; region: string; regionName: string; lat: number; lng: number; population: number }
const places: Place[] = readFileSync(new URL("../../../data/train/places.jsonl", import.meta.url), "utf8").trimEnd().split("\n").map((l) => JSON.parse(l))
const near = (p: Place) => (hit: any) => hit && distanceKm(p.lat, p.lng, hit.lat, hit.lng) <= 25
const some = (list: Place[], count: number) => list.filter((_, i) => i % Math.ceil(list.length / count) === 0)

const groups: Record<string, [string, (hit: any) => boolean][]> = {}
const countries = [...new Set(places.map((p) => p.country))]
// A few countries share their name with a town elsewhere, or a territory's name holds its country's, so 100% isn't possible.
groups["country, alone"] = countries.flatMap((code) => [...new Set(LANGUAGES.map((l) => new Intl.DisplayNames(l, { type: "region" }).of(code)!))].map((name) => [name, (hit: any) => hit?.country === code] as [string, any]))
const regions = new Map(places.filter((p) => p.regionName).map((p) => [`${p.country}.${p.region}`, p]))
groups["region and country"] = [...regions.values()].filter((_, i) => i % 5 === 0).map((p) => [`${p.regionName}, ${new Intl.DisplayNames("en", { type: "region" }).of(p.country)}`, (hit) => hit?.country === p.country && (hit.region === p.regionName || hit.name === p.regionName)])
const us = some(places.filter((p) => p.country === "US" && p.population > 5000), 300)
for (const words of ["City of X, ST", "Town of X, ST", "X city ST", "Greater X Area, ST", "downtown X ST", "X, ST 12345", "X, ST, USA"]) groups[words] = us.map((p) => [words.replace("ST", p.region).replace("X", p.name), near(p)])
const large = some(places.filter((p) => p.population > 300_000), 300)
for (const words of ["X", "X city centre", "hotel X", "X airport", "The X", "Stadt X", "ville de X", "ciudad de X", "X (remote)", "near X"]) groups[words] = large.map((p) => [words.replace("X", p.name), near(p)])

for (const [name, searches] of Object.entries(groups)) {
  const wrong = searches.map(([text, right]) => [text, forward(text), right] as const).filter(([, hit, right]) => !right(hit))
  console.log(`${name.padEnd(22)} ${(100 - (wrong.length / searches.length) * 100).toFixed(1).padStart(5)}%  of ${searches.length}`)
  if (process.argv.includes("--misses")) for (const [text, hit] of wrong.filter((_, i) => i % Math.ceil(wrong.length / 25) === 0)) console.log(`      ${text} -> ${hit ? `${hit.name}, ${hit.region}, ${hit.country} ${hit.confidence.toFixed(2)}` : "nothing"}`)
}
