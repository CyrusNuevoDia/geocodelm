// node packs/join/build/near.ts : what a nearby point does for geocode(), on every eighth tuning search of packs/test, for several gains.
// The point is 20 to 150 km from the place, or, for the wrong one, near another search's place.
import { distanceKm } from "../../../bench/places.ts"
import { isHeld, rows } from "../../test/rows.ts"
import { geocode } from "../index.ts"
import { NEAR } from "../weights.ts"

const some = rows.filter((r) => !isHeld(r)).filter((_, i) => i % 8 === 0)
let seed = 7
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
const beside = ({ lat, lng }: { lat: number; lng: number }) => {
  const [km, turn] = [20 + 130 * random(), 2 * Math.PI * random()]
  return { lat: Math.max(-89, Math.min(89, lat + (km / 111) * Math.sin(turn))), lng: ((lng + ((km / 111) * Math.cos(turn)) / Math.max(0.1, Math.cos((lat * Math.PI) / 180)) + 540) % 360) - 180 }
}
const [close, wrong] = [some.map(beside), some.map(() => beside(some[Math.floor(random() * some.length)]))]
const score = async (given: boolean, points?: { lat: number; lng: number }[]) => {
  let right = 0
  for (const [i, r] of some.entries()) {
    const hit = await geocode(r.query, { ...(given && { country: r.country }), ...(points && { near: points[i] }) })
    if (hit && distanceKm(hit.lat, hit.lng, r.lat, r.lng) <= r.km) right++
  }
  return (100 * right) / some.length
}
for (const given of [true, false]) {
  console.log(`country ${given ? "given" : "not given"}, ${some.length} searches, no point: ${(await score(given)).toFixed(1)}`)
  for (const gain of [0, 1.2, 2.3, 3.5, 5]) {
    NEAR.gain = gain
    const [a, b] = [await score(given, close), await score(given, wrong)]
    console.log(`  gain ${gain}: point nearby ${a.toFixed(1)}, elsewhere ${b.toFixed(1)}, four to one ${(0.8 * a + 0.2 * b).toFixed(1)}`)
  }
}
