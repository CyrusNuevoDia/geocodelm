// node bench/services.ts <photon|nominatim> [--tuning]
//
// Asks a public geocoding service the held searches, or the tuning half, once, at under one request a second as its usage policy asks.
// Answers are saved as a contender: node bench/outside.ts data/outside/services/<name> --held
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { setTimeout as sleep } from "node:timers/promises"
import { cases, isHeld } from "./cases.ts"

type Answer = { lat: number; lng: number; name: string; city: string; region: string; country: string } | null
type Service = { search(q: string): string; reverse(lat: string, lng: string): string; read(body: any): Answer }

const services: Record<string, Service> = {
  photon: {
    search: (q) => `https://photon.komoot.io/api/?limit=1&q=${encodeURIComponent(q)}`,
    reverse: (lat, lng) => `https://photon.komoot.io/reverse?limit=1&lat=${lat}&lon=${lng}`,
    read({ features: [f] }) {
      if (!f) return null
      const p = f.properties
      return { lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0], name: p.name ?? "", city: p.city ?? p.name ?? "", region: p.state ?? "", country: p.countrycode ?? "" }
    },
  },
  nominatim: {
    search: (q) => `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&accept-language=en&limit=1&q=${encodeURIComponent(q)}`,
    reverse: (lat, lng) => `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&accept-language=en&lat=${lat}&lon=${lng}`,
    read(body) {
      const r = Array.isArray(body) ? body[0] : body
      if (!r?.lat) return null
      const a = r.address ?? {}
      return { lat: +r.lat, lng: +r.lon, name: r.name, city: a.city ?? a.town ?? a.village ?? a.municipality ?? r.name, region: a.state ?? "", country: (a.country_code ?? "").toUpperCase() }
    },
  },
}

const name = process.argv[2]
const service = services[name]
if (!service) {
  console.error("usage: node bench/services.ts <photon|nominatim> [--tuning]")
  process.exit(2)
}
const dir = new URL(`../data/outside/services/${name}/`, import.meta.url)
const saved = new URL("answers.json", dir)
mkdirSync(new URL("dist/", dir), { recursive: true })
writeFileSync(
  new URL("dist/index.js", dir),
  `import { readFileSync } from "node:fs"
const answers = JSON.parse(readFileSync(new URL("../answers.json", import.meta.url)))
export const open = () => ({ forward: (text) => answers[text], reverse: (lat, lng) => answers[\`\${lat},\${lng}\`] })\n`,
)

const answers: Record<string, Answer> = existsSync(saved) ? JSON.parse(readFileSync(saved, "utf8")) : {}
const key = (c: (typeof cases)[0]) => (c.kind.startsWith("reverse") ? c.query.split(",").map(Number).join(",") : c.query)
const todo = cases.filter((c) => isHeld(c.query) === (process.argv[3] !== "--tuning") && !(key(c) in answers))
console.log(`${name}: ${todo.length} searches to ask`)
for (const c of todo) {
  const [lat, lng] = c.query.split(",")
  const response = await fetch(c.kind.startsWith("reverse") ? service.reverse(lat, lng) : service.search(c.query), { headers: { "User-Agent": "geocoder-benchmark/1.0" } })
  // 400 is an answer: the service can't read that query. Any other refusal means we should stop asking.
  if (!response.ok && response.status !== 400) throw Error(`${name} answered ${response.status} after ${Object.keys(answers).length} searches`)
  answers[key(c)] = response.ok ? service.read(await response.json()) : null
  writeFileSync(saved, JSON.stringify(answers))
  await sleep(1200)
}
console.log(`${name}: finished with ${Object.keys(answers).length} answers`)
