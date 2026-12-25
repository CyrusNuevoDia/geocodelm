// node extras/zones/build/check.ts [reverse package]
//
// Runs extras/zones/dist/index.js in Node, workerd and Chromium. All three must take every zone name it holds, and give the same
// zones for the same places. Then times it, and looks at places the test doesn't ask about.
import { spawn } from "node:child_process"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { loadPlaces, loadRegions } from "../../../bench/places.ts"
import { COUNTRIES } from "../work/data.ts"

const bundle = readFileSync(resolve(import.meta.dirname, "../dist/index.js"), "utf8")
const { zoneOfPoint, zoneOfTown } = await import("../dist/index.js" as string)
const regions = loadRegions(), towns = loadPlaces().filter((_, i) => i % 40 === 0).map((p) => ({ country: p.country, region: regions.get(`${p.country}.${p.region}`) ?? "", lat: p.lat, lng: p.lng }))
const sea = Array.from({ length: 1000 }, (_, i) => [((i * 37) % 160) - 78, ((i * 101) % 3600) / 10 - 180])
const known = COUNTRIES.split("\n").map((line) => line.split("\t")[0].split(" "))
const names = [...new Set([...known.flatMap(([, ...zones]) => zones), "Etc/GMT", ...Array.from({ length: 12 }, (_, i) => [`Etc/GMT+${i + 1}`, `Etc/GMT-${i + 1}`]).flat()]), "Antarctica/Nowhere"]
const ask = `({ zoneOfPoint, zoneOfTown }, { towns, sea, names }) => ({
  refused: names.filter((timeZone) => { try { new Intl.DateTimeFormat("en", { timeZone }).format(0); return false } catch { return true } }),
  zones: [...towns.map(zoneOfTown), ...sea.map(([lat, lng]) => zoneOfPoint(lat, lng, null))],
})`
const questions = { towns, sea, names }
const node = (0, eval)(ask)({ zoneOfPoint, zoneOfTown }, questions)

const folder = mkdtempSync("/tmp/zones-")
writeFileSync(`${folder}/index.js`, bundle)
writeFileSync(`${folder}/worker.js`, `import * as reader from "./index.js"\nconst ask = ${ask}\nexport default { async fetch(request) { return Response.json(ask(reader, await request.json())) } }`)
writeFileSync(`${folder}/config.capnp`, `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (services = [(name = "main", worker = (modules = [(name = "worker.js", esModule = embed "worker.js"), (name = "index.js", esModule = embed "index.js")], compatibilityDate = "2026-12-01"))], sockets = [(name = "http", address = "127.0.0.1:8787", http = (), service = "main")]);`)
const server = spawn("workerd", ["serve", `${folder}/config.capnp`], { stdio: "inherit" })
let workerd
for (let i = 0; !workerd && i < 50; i++) {
  await new Promise((r) => setTimeout(r, 200))
  workerd = await fetch("http://127.0.0.1:8787", { method: "POST", body: JSON.stringify(questions) }).then((r) => r.json()).catch(() => null)
}
server.kill()

const { chromium } = createRequire("/usr/local/lib/node_modules/")("playwright")
const browser = await chromium.launch()
const inBrowser = await (await browser.newPage()).evaluate(`import("data:text/javascript;base64,${Buffer.from(bundle).toString("base64")}").then((reader) => (${ask})(reader, ${JSON.stringify(questions)}))`)
await browser.close()
for (const [where, got] of Object.entries({ node, workerd, chromium: inBrowser }) as [string, any][])
  console.log(`${where}: ${!got ? "no answer" : `${names.length} names asked, refused ${got.refused.join(", ") || "none"}. ${got.zones.filter((z: string, i: number) => z !== node.zones[i]).length} of ${node.zones.length} zones differ from Node's`}`)

const { reverse } = await (await import(new URL(`../../../${process.argv[2] ?? "reverse/table/10mb"}/dist/index.js`, import.meta.url).href)).open()
const time = (what: string, times: number, run: (i: number) => void) => {
  const began = performance.now()
  for (let i = 0; i < times; i++) run(i)
  console.log(`${what}: ${(((performance.now() - began) / times) * 1000).toFixed(1)} µs`)
}
const american = towns.filter((t) => t.country === "US")
const hits = towns.map((t) => ({ ...t, hit: reverse(t.lat, t.lng) }))
for (let warm = 0; warm < 2; warm++) {
  time("zoneOfTown, any town", 20000, (i) => zoneOfTown(towns[i % towns.length]))
  time("zoneOfTown, a town in the US", 20000, (i) => zoneOfTown(american[i % american.length]))
  time("zoneOfPoint, given reverse's answer", 20000, (i) => zoneOfPoint(hits[i % hits.length].lat, hits[i % hits.length].lng, hits[i % hits.length].hit, reverse))
  time("zoneOfPoint on the high seas, with its 24 looks around", 2000, () => zoneOfPoint(0.3, -150.2, null, reverse))
}

const listed = new Set(known.map(([code]) => code)), missing = new Map<string, number>()
let looks = 0
for (let lat = -89.5; lat < 90; lat += 0.5) for (let lng = -179.75; lng < 180; lng += 0.5) {
  const hit = reverse(lat, lng), zone = zoneOfPoint(lat, lng, hit)
  looks++
  if (hit && !listed.has(hit.country)) missing.set(hit.country, (missing.get(hit.country) ?? 0) + 1)
  if (!names.includes(zone)) throw Error(`${lat},${lng}: ${zone}`)
}
console.log(`${looks} points around the globe, countries without a zone: ${[...missing].map(([c, n]) => `${c || "no code"} ${n}`).join(", ") || "none"}`)
console.log(`GeoNames' countries without a zone: ${[...new Set(loadPlaces().map((p) => p.country))].filter((c) => !listed.has(c)).join(", ") || "none"}`)
for (const [what, lat, lng] of [["10 km off Long Beach, New York", 40.49, -73.66], ["60 km off New York", 40.0, -73.2], ["Strait of Gibraltar", 35.95, -5.6], ["mid Channel", 50.2, -0.6], ["Caspian Sea", 41, 51], ["Lake Superior, off Michigan", 47.5, -87.5], ["Bering Strait, east", 65.75, -168.6], ["North Pole", 90, 0], ["South Pole", -90, 0], ["date line, west side", 0, 180], ["date line, east side", 0, -180], ["Dome C", -75.1, 123.33], ["Greenland's ice", 72, -40], ["Sahara", 23, 5], ["Tibet", 33, 88], ["Navajo, Arizona", 36.15, -109.55], ["Hopi, Arizona", 35.87, -110.6], ["El Paso", 31.76, -106.49], ["Punta Arenas", -53.16, -70.91], ["Puerto Williams", -54.93, -67.61], ["Yakutsk", 62.03, 129.73]] as const)
  console.log(`${what}: ${zoneOfPoint(lat, lng, reverse(lat, lng), reverse)}`)
for (const answer of [{ kind: "country", country: "US", lat: 39.8, lng: -98.6 }, { kind: "country", country: "RU", lat: 60, lng: 100 }, { kind: "region", country: "US", region: "Texas", lat: 31, lng: -99 }, { kind: "region", country: "US", region: "TENNESSEE", lat: 35.8, lng: -86.3 }, { kind: "region", country: "DE", region: "Bavaria", lat: 49, lng: 11.5 }, { country: "US", region: "Unheard Of", lat: 40.7, lng: -74 }, { country: "US", lat: 33.45, lng: -112.07 }, { country: null, lat: 10, lng: -40 }, { country: "ZZ", lat: 10, lng: 20 }])
  console.log(`${JSON.stringify(answer)}: ${zoneOfTown(answer)}`)
