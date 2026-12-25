// Tries rules for when a doubtful area gives way to the town, on both tuning halves at once. rules.ts <joined package> ask <shard> <shards>, then rules.ts <joined package>
import { readFileSync, readdirSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { distanceKm } from "../../../bench/places.ts"
import { fold } from "../test/shared.ts"
const [dir, step, shard, shards] = process.argv.slice(2)
const lines = (p: string) => readFileSync(p, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l))
if (step === "ask") {
  const [a, t] = await Promise.all(["areas", "towns"].map((n) => import(resolve(dir, `dist/${n}/index.js`))))
  const [areas, towns] = [await a.open(), await t.open()]
  const rows = [...lines("data/areas-test/tuning.jsonl").filter((r) => !/^coord|^numbers|^postcodes/.test(r.kind)).map((r) => ({ ...r, set: "areas" })), ...lines("data/bench/dev.jsonl").filter((r, i) => r.kind !== "reverse" && (r.kind === "fake" || i % 2 === 0)).map((r) => ({ ...r, set: "towns" }))]
  writeFileSync(`/tmp/rules-${shard}.json`, JSON.stringify(rows.filter((_, i) => i % +shards === +shard).map((r) => {
    const [area, town] = [areas.find(r.query, r.options), towns.forward(r.query)]
    return { ...r, area, town, means: !!area && a.meansArea(r.query, area, town, r.options) }
  })))
  process.exit()
}
const rows = readdirSync("/tmp").filter((f) => f.startsWith("rules-")).flatMap((f) => JSON.parse(readFileSync(`/tmp/${f}`, "utf8")))
const known = new Map(JSON.parse(readFileSync("data/areas-test/areas.json", "utf8")).map((a: any) => [a.id, a]))
const right = (r: any, hit: any, kind: string) => hit && r.fair.some((f: any) => {
  if (!("area" in f)) return kind === f.kind && distanceKm(hit.lat, hit.lng, f.lat, f.lng) <= f.km
  const area: any = known.get(f.area)
  return hit.country === area.country && (area.kind === "country" ? kind === "country" || (area.territory && kind === "region") : kind === "region" && area.names.includes(fold(hit.name)))
})
for (const [name, under, least, scale] of [["now", 0, 9, 1], ...[0.5, 0.7, 0.88].flatMap((u) => [0.2, 0.5, 0.8, 0.95].map((l) => [`under ${u} yields to ${l}`, u, l, 0.3])), ["only scaled", 0, 9, 0.3], ["never", 2, 0, 0.3]] as [string, number, number, number][]) {
  const groups = new Map<string, number[]>()
  const said = rows.map((r: any) => {
    const area = r.means && !(r.area.confidence < under && r.town?.confidence >= least)
    const hit = area ? r.area : r.town
    return { r, hit, kind: area ? r.area.kind : "town", sure: !hit ? -1 : area && hit.confidence < 0.5 ? hit.confidence * scale : hit.confidence }
  })
  const fakes = said.filter((s: any) => s.r.kind === "fake").map((s: any) => s.sure).sort((a: number, b: number) => b - a)
  const cut = fakes[Math.floor(fakes.length * 0.05)]
  for (const { r, hit, kind, sure } of said) if (r.kind !== "fake") {
    const group = r.set === "towns" ? "towns" : r.kind.replace(/, .*in Latin letters/, " latin").replace(/,? ?other scripts/, " scripts").slice(0, 16)
    const ok = r.set === "towns" ? hit && sure > cut && distanceKm(r.lat, r.lng, hit.lat, hit.lng) <= 25 : right(r, hit, kind)
    ;(groups.get(group) ?? groups.set(group, []).get(group)!).push(+!!ok)
  }
  console.log(name.padEnd(24), `cut ${cut.toFixed(2)}`, [...groups].map(([g, v]) => `${g} ${((100 * v.reduce((a, b) => a + b)) / v.length).toFixed(1)}`).join(" | "))
}
