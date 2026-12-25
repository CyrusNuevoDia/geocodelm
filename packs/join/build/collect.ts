// node packs/join/build/collect.ts [every=<n>] : what the router, the packs and the packages for the whole world say to each tuning search.
//
// Reads data/packs/router/tuning.jsonl, which holds no held rows, and writes data/packs/join-packs/seen.jsonl for fit.ts. It
// starts one process a core. every=5 takes each fifth row.
import { spawn } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { distanceKm } from "../../../bench/places.ts"
import { openPack, type Pack } from "../../engine/index.ts"
import { openRouter } from "../../router/src/index.ts"
import { WORLDS } from "./worlds.ts"

const BARS = [0.02, 0.1, 0.2, 0.5, 0.8]
const every = +(process.argv.find((a) => a.startsWith("every="))?.slice(6) ?? 1)
const [share, shares] = process.argv.slice(2).filter((a) => !a.includes("=")).map(Number)
if (!shares) {
  const cores = Number(process.env.OMP_NUM_THREADS) || 4
  mkdirSync(`data/packs/join-packs/parts-${every}`, { recursive: true })
  const codes = await Promise.all(Array.from({ length: cores }, (_, i) => new Promise((done) => spawn(process.execPath, ["--max-old-space-size=4000", import.meta.filename, `${i}`, `${cores}`, `every=${every}`], { stdio: "inherit" }).on("close", done))))
  if (codes.some(Boolean)) throw Error("a process failed")
  writeFileSync(`data/packs/join-packs/seen-${every}.jsonl`, Array.from({ length: cores }, (_, i) => readFileSync(`data/packs/join-packs/parts-${every}/${i}.jsonl`, "utf8")).join(""))
  process.exit()
}

const bytesOf = (path: string) => new Uint8Array(readFileSync(path)).buffer
const routers = [1, ...BARS].map((bar) => {
  const bytes = bytesOf("packs/router/dist/router.bin")
  new Float32Array(bytes, 48, 1)[0] = bar
  return openRouter(bytes)
})
const packs = new Map<string, Pack | null>()
const packOf = (country: string) => {
  if (!packs.has(country)) packs.set(country, existsSync(`packs/dist/${country}.bin`) ? openPack(bytesOf(`packs/dist/${country}.bin`)) : null)
  return packs.get(country)
}
const worlds = await Promise.all(WORLDS.map(async (dir) => (await import(resolve(dir, "dist/index.js"))).open()))
const rows = readFileSync("data/packs/router/tuning.jsonl", "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)).filter((_, i) => i % every === 0).filter((_, i) => i % shares === share)
const out: string[] = []
for (const r of rows) {
  const off = (hit: { lat: number; lng: number }) => (r.lat === undefined ? null : Math.round(distanceKm(hit.lat, hit.lng, r.lat, r.lng)))
  const world = worlds.map((w) => {
    const hit = w.forward(r.query)
    return hit && { country: hit.country, confidence: hit.confidence, name: hit.name, lat: hit.lat, lng: hit.lng, off: off(hit) }
  })
  const routes = routers[0].route(r.query, 6)
  const passes = BARS.map((_, i) => routers[i + 1].route(r.query, 1).length)
  const found: Record<string, unknown> = {}
  for (const country of new Set([...routes.map((x) => x.country), ...world.flatMap((w) => (w?.country ? [w.country] : [])), ...(r.country ? [r.country] : [])]))
    found[country] = packOf(country)?.find(r.query, 5).map((f) => ({ ...f, off: off(f) })) ?? null
  out.push(JSON.stringify({ ...r, routes, passes, world, found }))
}
writeFileSync(`data/packs/join-packs/parts-${every}/${share}.jsonl`, out.join("\n") + "\n")
