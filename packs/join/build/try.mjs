// node packs/join/build/try.mjs <built package> : a few searches as a caller would make them.
import { resolve } from "node:path"
const { geocode, reverseGeocode } = await import(resolve(process.argv[2], "index.js"))
const asks = [["San Fransisco CA"], ["Paris"], ["Paris, Texas"], ["London, ON"], ["東京都渋谷区"], ["Florenz"], ["Danzig"], ["San José", { country: "CR" }], ["San José", { near: { lat: 9.9, lng: -84.1 } }], ["90210"], ["10115 Berlin"], ["Athens 10557"], ["N/A"], ["asdfgh"], ["San Juan", { country: "US" }], ["San Juan, PR", { country: "us" }], ["Springfield", { near: { lat: 42.1, lng: -72.6 } }], ["Springfield", { country: "US", near: { lat: 42.1, lng: -72.6 } }], ["Fukt", { country: "ZZ" }], [""]]
const started = performance.now()
console.log(JSON.stringify(await Promise.all([geocode("Lisboa"), geocode("Porto"), geocode("Lisboa")])), Math.round(performance.now() - started), "ms for the first three at once")
for (const [text, options] of asks) {
  const at = performance.now()
  const p = await geocode(text, options)
  console.log(text, options ? JSON.stringify(options) : "", "->", p ? `${p.name}, ${p.region}, ${p.country} ${p.lat},${p.lng} ${p.confidence}` : p, `${Math.round(performance.now() - at)} ms`)
}
for (const [lat, lng] of [[48.8584, 2.2945], [-16.92, 145.77], [40.7306, -73.9866], [0, -30], [71.5, -40]]) {
  const at = performance.now()
  console.log(lat, lng, "->", JSON.stringify(await reverseGeocode(lat, lng)), `${Math.round(performance.now() - at)} ms`)
}
