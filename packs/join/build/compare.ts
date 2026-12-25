// node packs/join/build/compare.ts <package for the whole world>... : geocode() beside other packages on the same tuning searches of packs/test.
//
// Without the country everyone gets the text alone. With it, geocode() is told the country and the others get its name behind the text.
import { ask } from "../../../bench/ask.ts"
import { distanceKm } from "../../../bench/places.ts"
import { exact, percent, wilson } from "../../../bench/stats.ts"
import { isHeld, rows, type Row } from "../../test/rows.ts"
import { geocode } from "../index.ts"

type Hit = { lat: number; lng: number; country?: string } | null | undefined
const packages = process.argv.slice(2)
const tuning = rows.filter((r) => !isHeld(r))
const right = (r: Row, hit: Hit) => !!hit && distanceKm(hit.lat, hit.lng, r.lat, r.lng) <= r.km
const names = new Intl.DisplayNames("en", { type: "region" })
const size = Map.groupBy(tuning, (r) => r.country)
const groupOf = (r: Row) => (size.get(r.country)!.length >= 100 ? r.country : `other ${r.group}`)
for (const given of [true, false]) {
  const text = (r: Row) => (given ? `${r.query}, ${names.of(r.country)}` : r.query)
  const theirs = await Promise.all(packages.map(async (dir) => (await ask<Hit>(dir, tuning.map((r) => ({ kind: "forward", query: text(r) })), 3, false)).results.map((x, i) => right(tuning[i], x.hit))))
  const hits: Hit[] = []
  for (const r of tuning) hits.push(await geocode(r.query, given ? { country: r.country } : {}))
  const mine = tuning.map((r, i) => right(r, hits[i]))
  console.log(`\ncountry ${given ? "given" : "not given"}: searches, geocode() right, 95% range, right country, no answer, then for each of ${packages.join(", ")}: right, only geocode() right, only the package right, p`)
  for (const group of [...new Set(tuning.map(groupOf)), "all"]) {
    const of = tuning.flatMap((r, i) => (group === "all" || groupOf(r) === group ? [i] : []))
    const share = (test: (i: number) => boolean) => percent(of.filter(test).length / of.length).toFixed(1).padStart(6)
    console.log(group.padEnd(20), String(of.length).padStart(5), share((i) => mine[i]), wilson(of.filter((i) => mine[i]).length, of.length).padEnd(14), share((i) => hits[i]?.country === tuning[i].country), share((i) => !hits[i]), ...theirs.map((t) => {
      const [a, b] = [of.filter((i) => mine[i] && !t[i]).length, of.filter((i) => !mine[i] && t[i]).length]
      return ` | ${share((i) => t[i])} ${String(a).padStart(5)} ${String(b).padStart(4)}  ${exact(a, b).toExponential(0)}`
    }))
  }
}
