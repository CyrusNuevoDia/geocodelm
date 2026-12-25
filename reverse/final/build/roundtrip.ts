// node reverse/final/build/roundtrip.ts <reverse package> <forward package> [processes=<n>]
//
// Asks for a name at real points, looks that name up again, and counts how often the answer is the same place: its centre
// within 25 km of the town's. Points: where people live, from dev-large, and the tuning half of the regional test.
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { ask } from "../../../bench/ask.ts"

type Hit = { name?: string; city?: string | null; region?: string; country?: string; lat: number; lng: number; match?: string }
const args = process.argv.slice(2)
const processes = +(args.find((a) => a.startsWith("processes="))?.split("=")[1] ?? 8)
const [reverse, forward] = args.filter((a) => !a.startsWith("processes="))
const read = (path: string) => readFileSync(resolve(import.meta.dirname, "../../../data", path), "utf8").trimEnd().split("\n").map((line) => JSON.parse(line))
const points: { set: string; lat: number; lng: number }[] = [
  ...read("reverse/dev-large.jsonl").filter((r) => r.sample === "people").map((r) => ({ set: "by population, world", ...r })),
  ...read("regions/test/tuning.jsonl").filter((r) => r.set !== "tiny").map((r) => ({ ...r, set: r.set === "lists" ? "villages and postcodes of the regional test" : "areas of the regional test" })),
]
const km = (a: Hit, b: Hit) => {
  const r = Math.PI / 180
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(h))
}
const { results } = await ask<Hit>(reverse, points.map(({ lat, lng }) => ({ kind: "reverse", query: `${lat},${lng}` })), processes)
const towns = points.flatMap((p, i) => (results[i].hit?.city ? [{ set: p.set, hit: results[i].hit! }] : []))
const country = new Intl.DisplayNames(["en"], { type: "region" })
const forms: Record<string, (h: Hit) => string> = {
  "name": (h) => h.name!,
  "name, country": (h) => `${h.name}, ${country.of(h.country!)}`,
  "name, region, country": (h) => `${h.name}, ${h.region}, ${country.of(h.country!)}`,
}
const table: Record<string, Record<string, string>> = {}
const lost = new Map<string, number>()
for (const [form, text] of Object.entries(forms)) {
  const asked = await ask<Hit>(forward, towns.map(({ hit }) => ({ kind: "forward", query: text(hit) })), processes)
  for (const set of new Set(towns.map((t) => t.set))) {
    const of = towns.map((t, i) => [t, asked.results[i].hit] as const).filter(([t]) => t.set === set)
    const back = of.filter(([t, h]) => h && km(t.hit, h) <= 25)
    const share = (n: number, all: number) => `${((100 * n) / all).toFixed(1)}%`
    ;(table[`${set} (${of.length})`] ??= {})[form] = share(back.length, of.length)
    if (form === "name, country") table[`${set} (${of.length})`]["same spelling, of those back"] = share(back.filter(([t, h]) => h!.name === t.hit.name).length, back.length)
    if (form === "name, region, country") for (const [t, h] of of) if (!h || km(t.hit, h) > 25) { const k = `${text(t.hit)} -> ${h ? `${h.name}, ${h.region ?? ""}, ${h.country}` : "nothing"}`; lost.set(k, (lost.get(k) ?? 0) + 1) }
  }
}
console.log(`${reverse} and back with ${forward}`)
console.table(table)
console.log("most often lost with region and country:", [...lost].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, n]) => `${n}x ${k}`).join("\n  "))
