// node evals/countries/judge/traps.ts <module or folder with geocode(text, { country })> [--all]
// node evals/countries/judge/traps.ts <router.bin> [--all]     for the router alone: is the right country among its first 3, or is the answer [] for text that is no place?
// Numbers that postcode search got wrong when it was attacked on 24 December (extras/postcodes). Everyone may read these: they show faults, and don't measure how common they are.
import { existsSync, readFileSync, statSync } from "node:fs"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { distanceKm } from "../../places.ts"

const NOWHERE = `555-0199
John Smith 555-0199
4155550132
(415) 555-0132
Call Maria at 2125550187
20241105
2024-11-05
241105
1731024000
Audi 80331
Password 90210
Client 75008
P51 1944
T34 1942
1024 MB
order 100243 shipped
invoice 60311
SKU 94043
SGN
MRS
PTA`.split("\n")

// Coordinates from general knowledge, good to a few km. `country` is given where the text alone can't tell.
const PLACES: [text: string, home: string, lat: number, lng: number, country?: string][] = [
  ["Cairo 11511", "EG", 30.04, 31.24],
  ["Athens 10557", "GR", 37.98, 23.73],
  ["Taipei 100", "TW", 25.04, 121.56],
  ["Riyadh 11564", "SA", 24.71, 46.68],
  ["Tel Aviv 6100000", "IL", 32.08, 34.78],
  ["Kathmandu 44600", "NP", 27.71, 85.32],
  ["深圳市南山区 518057", "CN", 22.53, 113.95],
  ["北京市朝阳区 100020", "CN", 39.92, 116.44],
  ["上海市浦东新区 200120", "CN", 31.22, 121.54],
  ["西安市雁塔区 710061", "CN", 34.22, 108.95],
  ["南京市鼓楼区 210009", "CN", 32.07, 118.77],
  ["518057", "CN", 22.53, 113.95, "CN"],
  ["Av. Paulista 1578, São Paulo 01310-200", "BR", -23.56, -46.66],
  ["Rio de Janeiro 22070-900", "BR", -22.97, -43.18],
  ["Manaus 69005-010", "BR", -3.12, -60.02],
  ["MG Road, Bengaluru, Karnataka 560001", "IN", 12.97, 77.6],
  ["MG Road, Pune, Maharashtra 411001", "IN", 18.52, 73.86],
  ["Triester Straße 1100 Wien", "AT", 48.17, 16.36],
  ["Grote Markt 1, 2000 Antwerpen", "BE", 51.22, 4.4],
  ["Hauptstraße 5, 1010 Wien", "AT", 48.21, 16.37],
  ["Bath BA1", "GB", 51.38, -2.36],
  ["Durness IV27 4PN", "GB", 58.57, -4.74],
  ["Iqaluit NU X0A 0H0", "CA", 63.75, -68.52],
  ["90210", "US", 34.09, -118.41, "US"],
  ["94043", "US", 37.41, -122.08, "US"],
  ["75008 Paris", "FR", 48.87, 2.31],
  ["62550 Marest", "FR", 50.47, 2.41],
  ["10115 Berlin", "DE", 52.53, 13.38],
  ["420111 Казань", "RU", 55.79, 49.12],
  ["San Juan", "PR", 18.47, -66.11, "US"],
]

const [target, ...flags] = process.argv.slice(2)
const all = flags.includes("--all")
let right = 0
const show = (ok: boolean, text: string, got: string) => {
  if (ok) right++
  if (all || !ok) console.log(`${ok ? "  ok  " : "WRONG "} ${text}  ->  ${got}`)
}
if (target.endsWith("router.bin")) {
  const { openRouter } = await import("../../../models/router/src/index.ts")
  const router = openRouter(new Uint8Array(readFileSync(target)).buffer)
  const say = (routes: { country: string; probability: number }[]) => routes.map((r) => `${r.country} ${r.probability.toFixed(2)}`).join(", ") || "no place"
  for (const text of NOWHERE) { const routes = router.route(text, 3); show(!routes.length, text, say(routes)) }
  for (const [text, home, , , country] of PLACES.filter((p) => !p[4])) { const routes = router.route(text, 3); show(routes.some((r) => r.country === home), text, say(routes)) }
  console.log(`${right} of ${NOWHERE.length + PLACES.filter((p) => !p[4]).length}`)
} else {
  let path = resolve(target)
  if (statSync(path).isDirectory()) path = ["dist/index.js", "index.js"].map((f) => join(path, f)).find(existsSync)!
  const { geocode } = await import(pathToFileURL(path).href)
  const say = (p: any) => (p ? `${p.name}, ${p.country} (${p.lat}, ${p.lng}) ${p.confidence}` : "null")
  for (const text of NOWHERE) { const p = await geocode(text); show(!p, text, say(p)) }
  for (const [text, , lat, lng, country] of PLACES) { const p = await geocode(text, country ? { country } : undefined); show(!!p && distanceKm(p.lat, p.lng, lat, lng) <= 25, text + (country ? ` [${country}]` : ""), say(p)) }
  console.log(`${right} of ${NOWHERE.length + PLACES.length}`)
}
