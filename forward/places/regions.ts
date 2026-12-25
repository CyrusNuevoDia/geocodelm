// node forward/places/regions.ts
//
// Could a village's region and country come from the nearest place in cities500 instead of being stored? One name in ten.
import { createReadStream } from "node:fs"
import { createInterface } from "node:readline"
import { resolve } from "node:path"
import { distanceKm, loadPlaces, loadRegions, type Place } from "../../bench/places.ts"

const names = loadRegions()
const squares = new Map<string, Place[]>()
const square = (lat: number, lng: number) => `${Math.floor(lat)},${((Math.floor(lng) + 540) % 360) - 180}`
const held = new Set<string>()
for (const p of loadPlaces()) {
  const key = square(p.lat, p.lng)
  squares.get(key)?.push(p) ?? squares.set(key, [p])
  held.add(`${p.country}.${p.region}`)
}
function nearest(lat: number, lng: number) {
  let [best, km] = [undefined as Place | undefined, Infinity]
  // Beyond 60 degrees or past two squares this can miss a nearer one, which is rare enough here.
  for (let r = 0; r < 12 && (!best || r < 3); r++)
    for (let a = -r; a <= r; a++)
      for (let b = -r; b <= r; b++) {
        if (Math.max(Math.abs(a), Math.abs(b)) !== r) continue
        for (const p of squares.get(square(lat + a, lng + b)) ?? []) {
          const d = distanceKm(lat, lng, p.lat, p.lng)
          if (d < km) [best, km] = [p, d]
        }
      }
  return best
}
const t = { names: 0, country: 0, region: 0, blurredCountry: 0, blurredRegion: 0, named: 0, held: 0 }
let i = 0
for await (const line of createInterface({ input: createReadStream(resolve(import.meta.dirname, "../../data/villages/release.tsv")) })) {
  if (i++ % 10) continue
  const [, lat, lng, region] = line.split("\t")
  const country = region.slice(0, region.indexOf("."))
  t.names++
  const p = nearest(+lat, +lng)
  t.country += +(p?.country === country)
  t.region += +(`${p?.country}.${p?.region}` === region)
  // The position a package gives back is up to 20 km off, 13 km at the median.
  const angle = i * 2.4
  const q = nearest(+lat + (13 / 111) * Math.sin(angle), +lng + (13 / 111 / Math.max(0.1, Math.cos((+lat * Math.PI) / 180))) * Math.cos(angle))
  t.blurredCountry += +(q?.country === country)
  t.blurredRegion += +(`${q?.country}.${q?.region}` === region)
  t.named += +names.has(region)
  t.held += +held.has(region)
}
const share = (n: number) => `${((100 * n) / t.names).toFixed(2)}%`
console.log(`${t.names} villages. Nearest cities500 place has the same country ${share(t.country)}, the same region ${share(t.region)}`)
console.log(`from a point 13 km off: country ${share(t.blurredCountry)}, region ${share(t.blurredRegion)}`)
console.log(`region code has a name in admin1CodesASCII.txt ${share(t.named)}, and is one that cities500 uses ${share(t.held)}`)
