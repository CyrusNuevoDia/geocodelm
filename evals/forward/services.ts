// node evals/forward/services.ts <photon|nominatim> [--tuning | --more]
//
// Asks a public geocoding service the held searches, or the tuning half, once, at under one request a second as its usage policy asks.
// --more asks 1,000 of the held searches that more.ts added, and keeps those answers in a file of their own.
// Answers are saved as a contender: node evals/forward/outside.ts datasets/outside/services/<name> --held
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { setTimeout as sleep } from "node:timers/promises"
import { cases, isHeld, moreCases, type Case } from "../cases.ts"

const MOST = 1000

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
  console.error("usage: node evals/forward/services.ts <photon|nominatim> [--tuning | --more]")
  process.exit(2)
}
const dir = new URL(`../../datasets/outside/services/${name}/`, import.meta.url)
const flag = process.argv[3]
const saved = new URL(flag === "--more" ? "more.json" : "answers.json", dir)
mkdirSync(new URL("dist/", dir), { recursive: true })
writeFileSync(
  new URL("dist/index.js", dir),
  `import { existsSync, readFileSync } from "node:fs"
const files = ["../../answers.json", "../../more.json"].map((file) => new URL(file, import.meta.url)).filter((file) => existsSync(file))
const answers = Object.assign({}, ...files.map((file) => JSON.parse(readFileSync(file, "utf8"))))
export const open = () => ({ forward: (text) => answers[text], reverse: (lat, lng) => answers[\`\${lat},\${lng}\`] })\n`,
)

/** One of each kind in turn, in the order of a hash, so big kinds don't crowd out small ones and a run cut short is still balanced. */
function fairShare(held: Case[]) {
  const order = (c: Case) => createHash("sha256").update(`services:${c.query}`).digest("hex")
  const kinds = Object.values(Object.groupBy(held, (c) => c.kind)).map((rows) => rows!.sort((a, b) => (order(a) < order(b) ? -1 : 1)))
  const turns = Array.from({ length: MOST }, (_, i) => kinds.flatMap((rows) => rows[i] ?? []))
  return turns.flat().slice(0, MOST)
}

const answers: Record<string, Answer> = existsSync(saved) ? JSON.parse(readFileSync(saved, "utf8")) : {}
const key = (c: Case) => (c.kind.startsWith("reverse") ? c.query.split(",").map(Number).join(",") : c.query)
const asked = flag === "--more" ? fairShare(moreCases().filter((c) => isHeld(c.query))) : cases.filter((c) => isHeld(c.query) === (flag !== "--tuning"))
const todo = asked.filter((c) => !(key(c) in answers))
console.log(`${name}: ${todo.length} searches to ask`)
for (const c of todo) {
  const [lat, lng] = c.query.split(",")
  const response = await fetch(c.kind.startsWith("reverse") ? service.reverse(lat, lng) : service.search(c.query), { headers: { "User-Agent": "geocoder-benchmark/1.0" } })
  // 400 is an answer: the service can't read that query. Any other refusal means we should stop asking.
  if (!response.ok && response.status !== 400) throw Error(`${name} answered ${response.status} after ${Object.keys(answers).length} searches`)
  answers[key(c)] = response.ok ? service.read(await response.json()) : null
  // In one step, so a job that reads the shared volume meanwhile never finds half a file.
  writeFileSync(new URL(`${saved}.part`), JSON.stringify(answers))
  renameSync(new URL(`${saved}.part`), saved)
  await sleep(1200)
}
console.log(`${name}: finished with ${Object.keys(answers).length} answers`)
