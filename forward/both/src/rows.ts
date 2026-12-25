import type { Run } from "./made/evidence.ts"
import type { Found, Why } from "./table.ts"

export const SOURCES = { table: 1, search: 2, memory: 4 }

type Known = {
  text: string
  read: { place: number; score: number; near: number }[]
  /** The encoder's logit for "not a place". */
  none: number
  table: { found: Map<number, Found>; areas: Map<number, boolean>; why?: Why; confidence: number }
  heard: Set<number>
  spelled: Set<number>
  runs: Map<number, Run>
  populations: Uint8Array
  /** The last two numbers of each row say where in the query the name was found. */
  evidence: number[][]
  /** Which letters of the query belong to an everyday phrase. */
  common: Uint8Array
}

/** Rows of keys on Latin, Cyrillic and Arabic keyboards, and columns on the first. */
const KEYS = "qaz wsx edc rfv tgb yhn ujm qwertyuiop asdfghjkl zxcvbnm azerty qwertz йцукенгшщзхъ фывапролджэ ячсмитьбю ضصثقفغعهخحجد شسيبلاتنمكط".split(" ")

/** How much of a text runs along the keys or repeats a letter, as when somebody fills in a box at random. */
function idle(text: string) {
  const letters = text.toLowerCase().match(/\p{L}/gu) ?? []
  const share = (count: (before: string, letter: string) => boolean) => letters.filter((letter, i) => i && count(letters[i - 1], letter)).length / Math.max(1, letters.length - 1)
  return [share((a, b) => KEYS.some((row) => row.includes(a + b) || row.includes(b + a))), share((a, b) => a === b)]
}

/** Web and mail addresses, file names, markup and code. */
const MACHINE = /:\/\/|\bwww\.|[\w-]@[\w-]+\.\w|\w\.(com|org|net|io|co|edu|gov|info|html?|php|js|json|xml|csv|txt|pdf|docx?|xlsx?|jpe?g|png|gif|svg|zip)\b|\d+\.\d+\.\d+\.\d+|<\/?\w+[^>]*>|[{}\\=;$^~]|\w\(.*\)\s*;?$|\w_\w/iu

/** What the text looks like before anything is looked up. Names are letters, in words of a certain length, with few digits and symbols. */
function appearance(text: string) {
  const count = (pattern: RegExp) => text.match(pattern)?.length ?? 0
  const size = Math.max(1, count(/\S/g))
  const longest = Math.max(0, ...(text.match(/[\p{L}\p{M}]+/gu) ?? []).map((word) => word.length))
  return [Math.log1p(count(/[\p{L}\p{M}]/gu)) / 3, count(/\p{N}/gu) / size, count(/[^\p{L}\p{M}\p{N}\s,.'’()-]/gu) / size, Math.min(longest, 20) / 20, +MACHINE.test(text.replace(/&#?\w+;/g, " "))]
}

/** One row of numbers per candidate for the judge: the encoder's, the memory's, the table's, then the spelling evidence. */
export function describe({ text, read, none, table, heard, spelled, runs, populations, evidence, common }: Known) {
  const nearest = Math.max(...read.map((r) => r.near))
  const best = Math.max(...read.map((r) => r.score))
  const { why, found, areas } = table
  const cheapest = Math.min(...[...found.values()].map((f) => f.cost))
  const odds = Math.max(-8, Math.min(8, Math.log(table.confidence / (1 - table.confidence))))
  const looks = appearance(text)
  const idling = idle(text)
  const size = Math.max(1, common.length)
  const marked = (from: number, to: number) => common.subarray(from, to).reduce((sum, mark) => sum + mark, 0)
  return read.map(({ place, score, near }, i) => {
    const f = found.get(place)
    const known = evidence[i].slice(0, -2)
    const [from, to] = evidence[i].slice(-2)
    const inside = marked(from, to)
    return [
      score - none, none / 10, Math.max(near - nearest, -20) / 10, Math.log1p(Math.max(0, -nearest)), Math.max(score - best, -20) / 10, populations[place] / 100,
      +heard.has(place), +spelled.has(place), +runs.has(place), heard.has(place) ? Math.log1p(heard.size) / 5 : 0,
      +!!f, f ? (f.cost - cheapest) / 10 : 1.4, f ? Math.min(f.match, 40) / 10 : 0, f ? Math.min(f.rest, 40) / 10 : 0, +(f?.cost === cheapest),
      f?.cost === cheapest ? odds / 4 : 0, why ? Math.min(why.margin, 20) / 10 : 0, why ? Math.min(why.familiar / Math.max(1, why.letters), 6) / 3 : 0, +!!why?.exact, +!why, +areas.has(place), +!!areas.get(place),
      ...looks, ...known, ...idling, inside / Math.max(1, to - from), (marked(0, size) - inside) / size, marked(0, size) / size,
    ]
  })
}
