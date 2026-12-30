// node --max-old-space-size=8000 models/countries/rules/asia/try/missing.ts: China's misses on the large tuning test. Does GeoNames have the last name near the right point?
import { readFileSync } from "node:fs"
import { distanceKm } from "../../../../../evals/places.ts"
import type { Place } from "../build/places.ts"
import { split } from "../kinds.ts"
const places: Place[] = JSON.parse(readFileSync("datasets/packs/asia/CN.json", "utf8"))
let inAll = 0, all = 0
for (const [, query, lat, lng] of readFileSync("datasets/packs/asia/test-CN.txt", "utf8").matchAll(/^ {6}(.+?) \(([\d.]+),([\d.]+)\) -> /gm)) {
  if (!/[镇乡村]$|街道$/.test(query)) continue
  const near = places.filter((p) => p.level > 3 && Math.abs(p.lat - +lat) < 0.3 && distanceKm(p.lat, p.lng, +lat, +lng) <= 25 && p.local.some((n) => { const { stem } = split(n, "CN"); return stem.length > 1 && split(query, "CN").stem.endsWith(stem) }))
  all++; if (near.length) inAll++
  console.log(" ", query, near.length ? `has ${near[0].local[0]}` : "has nothing")
}
console.log(`${inAll} of ${all} are in GeoNames within 25 km`)
