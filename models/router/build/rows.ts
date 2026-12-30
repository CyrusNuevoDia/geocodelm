// node models/router/build/rows.ts : every tuning search with the country its answer is in, to datasets/packs/router/tuning.jsonl.
// Held searches are dropped here, before anything is written.
import { createReadStream, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createInterface } from "node:readline"
import { createHash } from "node:crypto"
import { cases, isHeld as outsideHeld, moreCases } from "../../../evals/cases.ts"
import { fold } from "../../../evals/noise.ts"
import { distanceKm, loadPlaces } from "../../../evals/places.ts"
import { isHeld, rows } from "../../../evals/countries/test/rows.ts"

// Rows that carry a GeoNames id need no guess.
const countryOf = new Map(loadPlaces().map((p) => [p.id, p.country]))
type Out = { set: string; group: string; kind: string; query: string; lat?: number; lng?: number; km?: number; country: string; source?: string; sure?: boolean }
const out: Out[] = rows.filter((r) => !isHeld(r)).map((r) => ({ set: "regions", ...r }))

const outside = [...cases.map((c) => ({ ...c, first: true })), ...moreCases().map((c) => ({ ...c, first: false }))].filter((c) => !outsideHeld(c.query) && !c.kind.startsWith("reverse"))
for (const c of outside) out.push({ set: "outside", group: c.first ? "first" : "more", kind: c.kind, query: c.query, ...c.truth, country: "" })

for (const line of readFileSync("datasets/bench/dev.jsonl", "utf8").trimEnd().split("\n")) {
  const r = JSON.parse(line)
  if (r.kind === "reverse") continue
  out.push({ set: "dev", group: r.group ?? r.draw ?? "", kind: r.kind, query: r.query, lat: r.lat, lng: r.lng, km: 25, country: countryOf.get(r.id) ?? "" })
}
const blankHeld = (text: string) => createHash("sha256").update(`blanks:${fold(text) || text}`).digest()[0] % 2 === 1
for (const file of ["blanks", "blanks-more"]) {
  const { nonplaces, places } = JSON.parse(readFileSync(`evals/forward/${file}.json`, "utf8"))
  for (const b of nonplaces) if (!blankHeld(b.text)) out.push({ set: "blanks", group: file, kind: "not a place", query: b.text, country: "", source: b.type })
  for (const b of places) if (!blankHeld(b.text)) out.push({ set: "blanks", group: file, kind: "real place", query: b.text, lat: b.lat, lng: b.lng, km: 25, country: countryOf.get(b.id) ?? "", source: b.type })
}

// The country of an answer that doesn't say it: that of most of the three nearest settlements.
const cell = (lat: number, lng: number) => `${Math.floor(lat * 5)},${Math.floor(lng * 5)}`
const want = out.filter((r) => !r.country && r.lat !== undefined)
const near = new Map<string, Out[]>()
for (const r of want)
  for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
    const key = cell(r.lat! + y / 5, r.lng! + x / 5)
    near.get(key)?.push(r) ?? near.set(key, [r])
  }
const best = new Map<Out, [number, string][]>()
for await (const line of createInterface({ input: createReadStream("datasets/geonames-all/populated.tsv") })) {
  const c = line.split("\t")
  for (const r of near.get(cell(+c[4], +c[5])) ?? []) {
    const list = best.get(r) ?? best.set(r, []).get(r)!
    list.push([distanceKm(+c[4], +c[5], r.lat!, r.lng!), c[8]])
    if (list.length > 3) list.sort((a, b) => a[0] - b[0]).pop()
  }
}
for (const [r, list] of best) {
  list.sort((a, b) => a[0] - b[0])
  r.sure = list.every(([, c]) => c === list[0][1])
  r.country = list.length === 3 && list[1][1] === list[2][1] ? list[1][1] : list[0][1]
}
mkdirSync("datasets/packs/router", { recursive: true })
writeFileSync("datasets/packs/router/tuning.jsonl", out.map((r) => JSON.stringify(r)).join("\n") + "\n")
const count = new Map<string, number>()
for (const r of out) count.set(`${r.set} ${r.kind}`, (count.get(`${r.set} ${r.kind}`) ?? 0) + 1)
console.log(count, "without a country:", out.filter((r) => !r.country && r.kind !== "not a place" && r.kind !== "fake").length)
