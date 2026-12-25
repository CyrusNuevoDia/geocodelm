// node forward/places/alone.ts <file>...
//
// What a file made by build.ts answers by itself, without the package it's meant for: the tuning half of the real searches in
// bench/cases.ts and of the texts in bench/blanks.json that name no place. Totals only. Not to be used for choosing what goes in.
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { cases, isHeld } from "../../bench/cases.ts"
import { fold as benchFold } from "../../bench/noise.ts"
import { distanceKm, loadPlaces } from "../../bench/places.ts"
import { fold } from "../table/src/text.ts"
import { open } from "./reader.ts"

const known = new Map<string, { lat: number; lng: number }[]>()
for (const p of loadPlaces()) for (const name of new Set([p.name, p.ascii, ...p.aliases].map((n) => fold(n)))) known.get(name)?.push(p) ?? known.set(name, [p])

/** The whole search, then what's before its first comma. */
const askings = (query: string) => [...new Set([fold(query), fold(query.split(",")[0])])].filter(Boolean)
const searches = cases
  .filter((c) => !c.kind.startsWith("reverse") && !isHeld(c.query))
  .map((c) => ({
    ...c,
    asked: askings(c.query),
    // Whether cities500 has the place under the name in the search.
    held: askings(c.query).some((name) => known.get(name)?.some((p) => distanceKm(p.lat, p.lng, c.truth.lat, c.truth.lng) <= c.truth.km)),
  }))
const { nonplaces }: { nonplaces: { text: string }[] } = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../bench/blanks.json"), "utf8"))
const blanks = nonplaces.filter(({ text }) => createHash("sha256").update(`blanks:${benchFold(text) || text}`).digest()[0] % 2 === 0)

for (const file of process.argv.slice(2)) {
  const { find, names } = open(new Uint8Array(readFileSync(file)))
  const first = (asked: string[]) => asked.reduce<ReturnType<typeof find>>((hit, name) => hit ?? find(name), null)
  console.log(`${file}, ${names} names`)
  for (const held of [true, false]) {
    const group = searches.filter((s) => s.held === held)
    const hits = group.map((s) => ({ s, hit: first(s.asked) })).filter(({ hit }) => hit)
    const right = hits.filter(({ s, hit }) => distanceKm(hit!.lat, hit!.lng, s.truth.lat, s.truth.lng) <= s.truth.km).length
    console.log(`  ${held ? "cities500 has the place by that name" : "it doesn't"}: ${group.length} searches, ${right} right, ${hits.length - right} wrong, ${group.length - hits.length} not answered`)
  }
  console.log(`  no place at all: ${blanks.length} texts, ${blanks.filter(({ text }) => first(askings(text))).length} answered`)
}
