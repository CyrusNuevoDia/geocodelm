// node models/countries/rules/asia/try/visited.ts: which of the places in test/visited.txt our packs find.
import { readFileSync } from "node:fs"
import { distanceKm } from "../../../../../evals/places.ts"
import { geocode } from "../judge.ts"
const rows = readFileSync(new URL("../test/visited.txt", import.meta.url), "utf8").split("\n").filter((l) => /^[A-Z]{2} \|/.test(l)).map((l) => l.split(" | "))
const right: Record<string, [number, number]> = {}
for (const [country, query, lat, lng] of rows) {
  const hit = geocode(query, { country }), ok = !!hit && distanceKm(hit.lat, hit.lng, +lat, +lng) <= 25
  right[country] ??= [0, 0]; right[country][0] += +ok; right[country][1]++
  if (!ok) console.log(`  ${country} ${query} (${lat},${lng}) -> ${hit ? `${hit.name}, ${hit.region} ${hit.lat},${hit.lng} sure ${hit.confidence}` : "nothing"}`)
}
console.log(Object.entries(right).map(([c, [a, b]]) => `${c} ${a}/${b}`).join(", "))
