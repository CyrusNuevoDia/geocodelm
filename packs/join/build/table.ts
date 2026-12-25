// node packs/join/build/table.ts : the table of countries in packs/NOTES.md, to data/packs/join-packs/table.md. Tuning rows only.
// The address columns are what packs/judge/score.ts printed (see all.sh), because data/addresses is for the judge alone.
import { readFileSync, writeFileSync } from "node:fs"
import { distanceKm } from "../../../bench/places.ts"
import { geocode } from "../index.ts"

type Row = { set?: string; sample?: string; query: string; country: string; lat: number; lng: number; km: number }
const lines = (path: string): Row[] => readFileSync(path, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l))
const searches = lines("data/packs/router/tuning.jsonl").filter((r) => (r.set === "regions" || r.set === "outside") && r.country && r.lat !== undefined)
const judged = (name: string) => new Map([...readFileSync(`data/packs/join-packs/results/${name}.txt`, "utf8").matchAll(/^([A-Z]{2}) +([\d.]+) +[\d.]+ to [\d.]+ /gm)].map((m) => [m[1], m[2]]))
const [addressGiven, address] = [judged("judge-given"), judged("judge")]
const sizes: Record<string, { br: number; gz: number }> = JSON.parse(readFileSync("packs/join/dist/sizes.json", "utf8"))
const right = async (r: Row, given: boolean) => {
  const hit = await geocode(r.query, given ? { country: r.country } : {})
  return !!hit && distanceKm(hit.lat, hit.lng, r.lat, r.lng) <= r.km
}
const tally = new Map<string, number[]>()
for (const r of searches) {
  const t = tally.get(r.country) ?? tally.set(r.country, [0, 0, 0]).get(r.country)!
  t[0]++
  t[1] += +(await right(r, true))
  t[2] += +(await right(r, false))
}
const names = new Intl.DisplayNames("en", { type: "region" })
const share = (part: number, of: number) => (of < 20 ? "" : ((100 * part) / of).toFixed(1))
const codes = Object.keys(sizes).filter((c) => /^[A-Z]{2}$/.test(c)).sort((a, b) => sizes[b].br - sizes[a].br)
const tested = codes.filter((c) => (tally.get(c)?.[0] ?? 0) >= 20 || address.has(c))
const row = (c: string) => { const t = tally.get(c) ?? [0, 0, 0]; return `| ${c} ${names.of(c)} | ${Math.round(sizes[c].br / 1000)} | ${t[0]} | ${share(t[1], t[0])} | ${share(t[2], t[0])} | ${addressGiven.get(c) ?? ""} | ${address.get(c) ?? ""} |` }
const rest = codes.filter((c) => !tested.includes(c))
writeFileSync("data/packs/join-packs/table.md", `| Country | KB | Searches | Given | Not given | Addresses, given | Not given |\n|---|---|---|---|---|---|---|\n${tested.map(row).join("\n")}\n\nUnder 20 searches, so without a score (KB): ${rest.map((c) => `${c} ${Math.max(1, Math.round(sizes[c].br / 1000))}`).join(", ")}.\n`)
console.log(`${tested.length} countries with scores, ${rest.length} without`)
