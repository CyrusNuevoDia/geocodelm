// node cloud/try/why-counts.ts   How the web searches go wrong, as counts. Prints no search.
import { readFileSync } from "node:fs"
import { distanceKm } from "../../bench/places.ts"
import { geocode } from "../../packs/join/dist/index.js"
const rows = readFileSync("data/world/searches-held.jsonl", "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)).filter((r) => !r.doubt)
const count: Record<string, Record<string, number>> = {}
for (const r of rows) {
  const h = await geocode(r.query), d = h && distanceKm(h.lat, h.lng, r.lat, r.lng)
  const why = !h ? "nothing" : d! <= r.km ? "right" : h.country !== r.country ? "wrong country" : r.kind === "town" || r.kind === "point" ? (d! < 60 ? "right country, under 60 km" : "right country, further") : !h.region ? "a state or country, further off" : "a town in the right country"
  const c = (count[r.kind] ??= {}); c[why] = (c[why] ?? 0) + 1
}
console.log(count); process.exit()
