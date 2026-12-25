// node forward/table/score.ts [folder ...] [--misses kind]
//
// The three numbers these packages are judged by: forwardMean on dev, real searches (tuning half, forward kinds only), and messy searches.
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { cases, isHeld } from "../../bench/cases.ts"
import { distanceKm } from "../../bench/places.ts"

const args = process.argv.slice(2)
const flag = args.indexOf("--misses")
const listed = flag >= 0 ? args.splice(flag).slice(1).join(" ") : undefined
const folders = args.length ? args : ["1mb", "2mb", "5mb", "10mb"].map((size) => resolve(import.meta.dirname, size)).filter((dir) => existsSync(`${dir}/dist`))
const messy = readFileSync(new URL("../../data/bench/messy.jsonl", import.meta.url), "utf8").trimEnd().split("\n").map((line) => JSON.parse(line))
const real = cases.filter((c) => !isHeld(c.query) && !c.kind.startsWith("reverse"))
const percent = (right: number, total: number) => +((100 * right) / total).toFixed(1)

for (const dir of folders) {
  const { open } = await import(pathToFileURL(resolve(dir, "dist/index.js")).href)
  const { forward } = await open()
  const near = (query: string, lat: number, lng: number, km: number) => {
    const hit = forward(query)
    return { hit, right: hit !== null && distanceKm(hit.lat, hit.lng, lat, lng) <= km }
  }
  const tally = (rows: { kind: string; query: string; lat: number; lng: number; km: number; did?: string[] }[]) => {
    const kinds: Record<string, [right: number, total: number]> = {}
    for (const { kind, query, lat, lng, km, did } of rows) {
      const { hit, right } = near(query, lat, lng, km)
      for (const label of [kind, ...(did ?? [])]) {
        kinds[label] ??= [0, 0]
        kinds[label][0] += +right
        kinds[label][1]++
      }
      if (!right && (listed === kind || did?.includes(listed!))) console.log(`${JSON.stringify(query)} -> ${hit ? `${hit.name}, ${hit.region}, ${hit.country} ${hit.confidence.toFixed(2)}` : "nothing"}`)
    }
    return kinds
  }
  const outside = tally(real.map(({ kind, query, truth }) => ({ kind, query, ...truth })))
  const [right, total] = Object.values(outside).reduce(([a, b], [r, n]) => [a + r, b + n], [0, 0])
  const messes = tally(messy.map((row) => ({ ...row, kind: "messy", km: 25 })))
  const dev = JSON.parse(execFileSync(process.execPath, [resolve(import.meta.dirname, "../../bench/score.ts"), dir, "dev"]).toString())
  const three = [dev.forwardMean, percent(right, total), percent(...messes.messy)]
  const rates = (kinds: typeof outside) => Object.entries(kinds).map(([k, [r, n]]) => `${k} ${percent(r, n)}`).join(", ")
  console.log(`${dir.split("/").slice(-2).join("/")}  ${dev.kilobytes} KB  startup ${dev.startupMs} ms  query p50 ${dev.forwardMs.p50} p95 ${dev.forwardMs.p95} ms`)
  console.log(`  MEAN ${(three.reduce((a, b) => a + b) / 3).toFixed(1)}   dev ${three[0]}   outside ${three[1]} (${right}/${total})   messy ${three[2]}   fakes answered ${dev.fakesAnswered}`)
  console.log(`  dev: ${Object.entries(dev.correct).map(([k, c]: any) => `${k} ${c.uniform}/${c.weighted}`).join(", ")}`)
  console.log(`  outside: ${rates(outside)}`)
  console.log(`  messy: ${rates(messes)}`)
}
