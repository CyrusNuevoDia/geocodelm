// node cloud/try/nonsense.ts   How much of bench/blanks*.json the finished geocode() answers as it ships, with its own cut-off of 0.2. Held half, totals only.
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { fold } from "../../bench/noise.ts"
import { distanceKm } from "../../bench/places.ts"
import { geocode } from "../../packs/join/index.ts"
const isHeld = (text: string) => createHash("sha256").update(`blanks:${fold(text) || text}`).digest()[0] % 2 === 1 // as in bench/blanks.ts
for (const file of ["blanks", "blanks-more"]) {
  const { nonplaces, places } = JSON.parse(readFileSync(`bench/${file}.json`, "utf8"))
  const fakes = nonplaces.filter((r: any) => isHeld(r.text)), real = places.filter((r: any) => isHeld(r.text))
  let any = 0, sure = 0, found = 0
  for (const r of fakes) { const hit = await geocode(r.text); if (hit) any++; if (hit && hit.confidence >= 0.5) sure++ }
  for (const r of real) { const hit = await geocode(r.text); if (hit && distanceKm(hit.lat, hit.lng, r.lat, r.lng) <= 25) found++ }
  const share = (n: number, of: number) => `${n} of ${of} (${((n / of) * 100).toFixed(1)}%)`
  console.log(file, `texts that name no place, answered: ${share(any, fakes.length)}, at 0.5 or more ${share(sure, fakes.length)}; real places found ${share(found, real.length)}`)
}
