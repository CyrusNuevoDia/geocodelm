// The simplest places() on top of a finished package: every run of one to four words that starts with a capital goes to forward(),
// and the surest answers that don't overlap win. A script without capitals tries every run. Tuned on nothing.
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

const SURE = 0.9
const LONGEST = 4
const { open: openPackage } = await import(pathToFileURL(resolve(import.meta.dirname, "../../../../", process.env.PACKAGE ?? "forward/both/10mb", "dist/index.js")).href)

export async function open() {
  const geocoder = await openPackage()
  const words = new Intl.Segmenter(undefined, { granularity: "word" })
  const starts = (word: string) => word[0] !== word[0].toLowerCase() || word[0].toLowerCase() === word[0].toUpperCase()
  const asked = new Map<string, any>()
  const ask = (text: string) => asked.get(text) ?? asked.set(text, geocoder.forward(text)).get(text)
  return {
    forward: (text: string) => geocoder.forward(text),
    places(text: string) {
      const parts = [...words.segment(text)].filter((s) => s.isWordLike && !/^\p{N}/u.test(s.segment)).map((s) => ({ start: s.index, end: s.index + s.segment.length }))
      const found = parts.flatMap((from, i) =>
        parts.slice(i, i + LONGEST).flatMap((to) => {
          const stretch = text.slice(from.start, to.end)
          if (!starts(stretch) || /[\n\t,;:|.!?()،、。]/.test(stretch)) return []
          const hit = ask(stretch)
          return hit && hit.confidence >= SURE ? [{ ...hit, start: from.start, end: to.end, text: stretch }] : []
        }),
      )
      const kept: typeof found = []
      for (const f of found.sort((a, b) => b.confidence - a.confidence || b.end - b.start - (a.end - a.start)))
        if (kept.every((k) => f.end <= k.start || f.start >= k.end)) kept.push(f)
      return kept.sort((a, b) => a.start - b.start)
    },
  }
}
