// node --max-old-space-size=8000 extras/text/test/rivals.ts   For the tuning half: does the full GeoNames list, five million settlements, know a bigger
// town of the same name than the one a text means? cities500 leaves out the smallest places, so the truths rest on nobody big being missing.
import { createReadStream, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { createInterface } from "node:readline"
import { fold } from "../../../bench/noise.ts"
import { distanceKm } from "../../../bench/places.ts"

const data = resolve(import.meta.dirname, "../../../data")
const rows = readFileSync(`${data}/text-test/tuning.jsonl`, "utf8").trimEnd().split("\n").map((line) => JSON.parse(line)).filter((r) => r.test === "text")
type Meant = { text: string; name: string; country: string; lat: number; lng: number; people: number; found: boolean; bigger: string[]; qualified: boolean }
const meant = new Map<string, Meant>()
for (const row of rows)
  for (const p of row.places) {
    const text = row.text.slice(p.start, p.end)
    const qualified = p.also.length > 0 || row.areas.length > 0
    meant.set(`${fold(text)}|${p.lat}|${p.lng}`, { ...p, text, people: 0, found: false, bigger: [], qualified })
  }
const byName = Map.groupBy(meant.values(), (m) => fold(m.text))
const others: { name: string; country: string; lat: number; lng: number; people: number }[] = []
for await (const line of createInterface({ input: createReadStream(`${data}/geonames-all/populated.tsv`) })) {
  const [, name, ascii, aliases, lat, lng, , , country, , , , , , people] = line.split("\t")
  for (const folded of new Set([name, ascii, ...aliases.split(",")].map(fold)))
    if (byName.has(folded)) {
      others.push({ name: folded, country, lat: +lat, lng: +lng, people: +people })
      for (const m of byName.get(folded)!) if (distanceKm(m.lat, m.lng, +lat, +lng) <= 25) { m.found = true; m.people = Math.max(m.people, +people) }
    }
}
for (const o of others) for (const m of byName.get(o.name)!) if (distanceKm(m.lat, m.lng, o.lat, o.lng) > 25 && o.people * 3 > m.people && o.people > 0) m.bigger.push(`${o.country} ${o.people}`)
const all = [...meant.values()]
const bare = all.filter((m) => !m.qualified)
console.log(`${all.length} different towns in the texts. Same name within 25 km in the full list: ${all.filter((m) => m.found).length}`)
console.log(`${bare.length} written without a region or country. A namesake at least a third as big elsewhere: ${bare.filter((m) => m.bigger.length).length}`)
for (const m of bare.filter((m) => m.bigger.length)) console.log(`   ${m.text} (${m.country}, ${m.people}): ${m.bigger.slice(0, 4).join("; ")}`)
const alone = bare.filter((m) => m.people === 0)
console.log(`${alone.length} of the bare ones have no recorded population. Of those, ${alone.filter((m) => others.some((o) => o.name === fold(m.text) && distanceKm(m.lat, m.lng, o.lat, o.lng) > 25)).length} have some namesake elsewhere`)
