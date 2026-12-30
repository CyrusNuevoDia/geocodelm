// node evals/countries/judge/cities.ts <module or folder with geocode(text)> [how many, 3000]
// The world's largest cities typed by name alone, where no larger city has that name. The truth is cities500, which every package holds: this shows whether the right
// namesake wins, and nothing about coverage. Misses are listed by size.
import { existsSync, readFileSync, statSync } from "node:fs"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { distanceKm } from "../../places.ts"

let path = resolve(process.argv[2])
if (statSync(path).isDirectory()) path = ["dist/index.js", "index.js"].map((f) => join(path, f)).find(existsSync)!
const module = await import(pathToFileURL(path).href)
const ask = module.geocode ?? (await module.open()).forward
type City = { name: string; lat: number; lng: number; country: string; people: number }
const seen = new Set<string>()
const cities: City[] = readFileSync("datasets/geonames/cities500.txt", "utf8").trimEnd().split("\n")
  .map((line) => line.split("\t"))
  // PPLX is part of a city, and often carries the population of the whole.
  .filter((c) => c[7] !== "PPLX")
  .map((c) => ({ name: c[1], lat: +c[4], lng: +c[5], country: c[8], people: +c[14] }))
  .sort((a, b) => b.people - a.people)
  .filter((c) => !seen.has(c.name.toLowerCase()) && seen.add(c.name.toLowerCase()))
  .slice(0, +(process.argv[3] ?? 3000))

const by = new Map<string, [right: number, all: number]>(), misses: string[] = []
let right = 0, people = 0, peopleRight = 0
for (const city of cities) {
  const hit = await ask(city.name)
  const ok = !!hit && distanceKm(hit.lat, hit.lng, city.lat, city.lng) <= 25
  const row = by.get(city.country) ?? by.set(city.country, [0, 0]).get(city.country)!
  row[1]++, (people += city.people)
  if (ok) row[0]++, right++, (peopleRight += city.people)
  else misses.push(`${city.name}, ${city.country} (${(city.people / 1e6).toFixed(1)}M) -> ${hit ? `${hit.name}, ${hit.country} ${hit.confidence.toFixed(2)}` : "null"}`)
}
console.log(`${process.argv[2]}: ${((100 * right) / cities.length).toFixed(1)}% of ${cities.length} cities, ${((100 * peopleRight) / people).toFixed(1)}% by population`)
console.log([...by].filter(([, [r, n]]) => r < n && n >= 5).sort((a, b) => b[1][1] - b[1][0] - (a[1][1] - a[1][0])).slice(0, 15).map(([c, [r, n]]) => `${c} ${r}/${n}`).join(", "))
console.log(misses.slice(0, 40).join("\n"))
