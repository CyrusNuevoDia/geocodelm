// No package at all: a list of the names in cities500, longest match first, biggest town of the name. Shared names are ranked by size,
// after the clue: only the country given, or nearest first. Not shippable (it reads the whole GeoNames file), but it's the thing to beat.
import { createHash } from "node:crypto"
import { fold } from "../../../../bench/noise.ts"
import { distanceKm, loadPlaces, type Place } from "../../../../bench/places.ts"

const SMALLEST = 1000 // people, for a name to count inside a text
const LONGEST = 4
// Without the names the benchmark holds back, which no package of ours may know either.
const known = (folded: string) => createHash("sha256").update(`alias:${folded}`).digest()[0] >= 39

export function open() {
  const holders = new Map<string, Place[]>()
  for (const p of loadPlaces()) {
    const main = new Set([p.name, p.ascii].map(fold))
    for (const name of new Set([...main, ...p.aliases.map(fold).filter(known)])) if (name) holders.get(name)?.push(p) ?? holders.set(name, [p])
  }
  const answer = ({ name, country, region, lat, lng }: Place) => ({ kind: "town", name, country, region, lat, lng, confidence: 1 })
  const words = new Intl.Segmenter(undefined, { granularity: "word" })
  const candidates = (text: string, { near, country, limit = 5 }: { near?: { lat: number; lng: number }; country?: string; limit?: number } = {}) => {
    const of = (holders.get(fold(text)) ?? []).filter((p) => !country || p.country === country)
    if (near) of.sort((a, b) => distanceKm(near.lat, near.lng, a.lat, a.lng) - distanceKm(near.lat, near.lng, b.lat, b.lng))
    return of.slice(0, limit).map(answer)
  }
  return {
    candidates,
    forward: (text: string, options: object) => candidates(text, options)[0] ?? null,
    places(text: string) {
      const parts = [...words.segment(text)].filter((s) => s.isWordLike && !/^\p{N}/u.test(s.segment))
      const found = []
      for (let i = 0; i < parts.length; ) {
        let used = 1
        for (let n = Math.min(LONGEST, parts.length - i); n > 0; n--) {
          const [start, end] = [parts[i].index, parts[i + n - 1].index + parts[i + n - 1].segment.length]
          const stretch = text.slice(start, end)
          const p = holders.get(fold(stretch))?.[0]
          const small = stretch[0] !== stretch[0].toUpperCase()
          if (!p || small || p.population < SMALLEST || /[\n\t,;:|!?()،、。]/.test(stretch)) continue
          found.push({ ...answer(p), start, end, text: stretch })
          used = n
          break
        }
        i += used
      }
      return found
    },
  }
}
