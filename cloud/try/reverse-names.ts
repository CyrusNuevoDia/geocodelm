// node cloud/try/reverse-names.ts <reverse package> <another>   At the centre of every city of 100,000 or more in GeoNames, which package says the city's own name?
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")
const cities = readFileSync("data/geonames/cities500.txt", "utf8").trimEnd().split("\n").map((l) => l.split("\t")).filter((c) => +c[14] >= 1e5 && c[7] !== "PPLX")
  .map((c) => ({ name: c[1], lat: +c[4], lng: +c[5], country: c[8], people: +c[14], names: new Set([c[1], c[2], ...c[3].split(",")].map(plain).filter(Boolean)) }))
for (const folder of process.argv.slice(2)) {
  const map = await (await import(resolve(folder, "dist/index.js"))).open(), missed: string[] = []
  let own = 0, country = 0
  for (const c of cities) {
    const hit = map.reverse(c.lat, c.lng)
    if (hit?.country === c.country) country++
    if (hit && c.names.has(plain(hit.name))) own++
    else missed.push(`${c.name} ${c.country} > ${hit?.name ?? "nothing"}`)
  }
  console.log(folder, `own name ${((own / cities.length) * 100).toFixed(1)}%, right country ${((country / cities.length) * 100).toFixed(1)}% of ${cities.length};`, missed.filter((_, i) => i % Math.ceil(missed.length / 12) === 0).join("; "))
  console.log("  ", [[35.6595, 139.7005], [-22.95, -43.21], [48.8584, 2.2945], [-16.92, 145.77], [40.7306, -73.9866], [51.4412, 4.9292], [41.9022, 12.4533], [0, -30], [-85.5, 0]].map(([a, b]) => { const h = map.reverse(a, b); return h ? `${h.name}, ${h.region}, ${h.country} (${h.match})` : "sea" }).join(" | "))
}
