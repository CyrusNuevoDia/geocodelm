// node cloud/try/landmarks.ts [--misses]   GeoQueryCA's landmarks typed as "name" and as "name, city". For tuning.
import { readFileSync } from "node:fs"
import { distanceKm } from "../../bench/places.ts"
import { geocode } from "../../packs/join/index.ts"
const rows = readFileSync("data/world/landmarks.jsonl", "utf8").trimEnd().split("\n").map((l) => JSON.parse(l))
const count = [0, 0, 0], miss: string[] = []
for (const r of rows) {
  const near = (h: any) => !!h && distanceKm(h.lat, h.lng, r.lat, r.lng) <= 25
  const alone = await geocode(r.name), both = await geocode(`${r.name}, ${r.city}`)
  if (near(alone)) count[0]++; else miss.push(`${r.kind} | ${r.name}, ${r.city}, ${r.country} -> ${alone ? `${alone.name}, ${alone.country} ${alone.confidence}` : "nothing"}`)
  if (near(both)) count[1]++
  if (!alone) count[2]++
}
console.log(`${rows.length} landmarks: ${count[0]} by name (${((100 * count[0]) / rows.length).toFixed(1)}%), ${count[1]} with the city (${((100 * count[1]) / rows.length).toFixed(1)}%), ${count[2]} not answered by name`)
if (process.argv.includes("--misses")) console.log(miss.filter((_, i) => i % 14 === 0).join("\n"))
process.exit()
