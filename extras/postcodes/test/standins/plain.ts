// The baseline: the longest run of words that is a code in the raw file, in the most populous country that has it.
// It keeps to the country it's given, and ignores `near`.
import { loadCodes, population, squeeze, STORED_PREFIX, type Entry } from "../files.ts"

export const open = () => lookupIn(loadCodes())

export function lookupIn(all: ReturnType<typeof loadCodes>) {
  const codes = new Map<string, [string, Entry][]>()
  for (const [country, table] of all) for (const [key, entry] of table) for (const code of new Set([key, (STORED_PREFIX[country] ?? "") + key])) codes.get(code)?.push([country, entry]) ?? codes.set(code, [[country, entry]])
  for (const list of codes.values()) list.sort((a, b) => (population.get(b[0]) ?? 0) - (population.get(a[0]) ?? 0))
  return {
    find(text: string, { country }: { country?: string }) {
      const words = [...text.matchAll(/[\p{L}\p{N}]+/gu)]
      let best: { start: number; end: number; uses: [string, Entry][] } | undefined
      for (let i = 0; i < words.length; i++) for (let j = i; j < Math.min(words.length, i + 3); j++) {
        const start = words[i].index, end = words[j].index + words[j][0].length
        const uses = codes.get(squeeze(text.slice(start, end)))?.filter(([c]) => !country || c === country)
        if (uses?.length && (!best || end - start > best.end - best.start)) best = { start, end, uses }
      }
      return (best?.uses ?? []).map(([c, { points, names }], i) => ({ kind: "postcode", name: names[0], country: c, lat: points[0][0], lng: points[0][1], confidence: 1 / (i + 1), start: best!.start, end: best!.end }))
    },
  }
}
