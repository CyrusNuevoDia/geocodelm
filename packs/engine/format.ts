// The parts of a pack that its builder and its reader have to agree on.

/** Streams are laid out in this order, after a JSON header that starts with their lengths. */
export const STREAMS = [
  "depth", "areaLat", "areaLng", "areaText", "areaWeight", // areas, parents before children; the country is number 0
  "shared", "text", "areaLow", "areaHigh", "lat", "lng", "weight", // towns, in the order of their folded names
  "altCount", "altShared", "altText", // other names, of areas and then towns
  "code", "codeLat", "codeLng", // postcodes in order
  "oddGap", "oddText", // names that the word forms in the header don't restore
  // Added later, so packs made before 17:05 end here and still open.
  "areaTop", // the third byte of a town's area, where there are more than 65,536
  "codeTown", // which town a postcode is named after: 0 for the nearest, 1 for the next, and so on
] as const
export type Stream = (typeof STREAMS)[number]

export type Header = {
  sizes: number[]
  country: string
  areas: number
  towns: number
  codes: number
  /** Digits in every postcode, or 0 if they aren't all numbers of one length. */
  digits: number
  /** Middle of the country and the degrees of longitude in a step. A step of latitude is 0.01. */
  lat: number
  lng: number
  step: number
  /** Letters outside ASCII: the commonest, then pages of the others. */
  alphabet: string[]
  /** Written forms of folded words, where that isn't just a capital letter: "maria María". */
  forms: string
  /** What follows a word, where that isn't a space: "saint -". */
  joins: string
  reading: import("./rules.ts").Reading
}

export const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

/** A folded name as it's written. " la" in `forms` is "la" anywhere but at the start, and " sur" in `joins` is what comes before "sur". */
export function restore(key: string, forms: Map<string, string>, joins: Map<string, string>) {
  const words = key.split(" ")
  let name = forms.get(words[0]) ?? capital(words[0])
  for (let i = 1; i < words.length; i++) name += (joins.get(words[i - 1]) ?? joins.get(` ${words[i]}`) ?? " ") + (forms.get(` ${words[i]}`) ?? forms.get(words[i]) ?? capital(words[i]))
  return name
}

/** What `restore` got wrong: a tab and then pairs of a distance and a letter, or the whole name. */
export function patch(plain: string, name: string) {
  if (plain.length !== name.length) return name
  let [pairs, last] = ["\t", 0]
  for (let i = 0; i < name.length; i++) {
    if (name[i] === plain[i]) continue
    pairs += String.fromCharCode(33 + i - last) + name[i]
    last = i
  }
  return pairs.length < name.length ? pairs : name
}
export function unpatch(plain: string, odd: string) {
  if (odd[0] !== "\t") return odd
  const letters = plain.split("")
  for (let i = 1, at = 0; i < odd.length; i += 2) letters[(at += odd.charCodeAt(i) - 33)] = odd[i + 1]
  return letters.join("")
}

// Names are bytes: ASCII as it is, one byte for the commonest other letters, two for the rest. No byte is a newline or a space unless it means one.
const SINGLES = 104
const PAGE = 223
const LEAD = 128 + SINGLES
const UNKNOWN = 1

/** Letters by how often they turn up. What doesn't fit can't be stored, and `encoder` gives it a byte that no name has. */
export function makeAlphabet(counts: Map<string, number>) {
  const letters = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([c]) => c)
  const page = (from: number, to: number) => letters.slice(from, to).sort().join("")
  return [page(0, SINGLES), ...Array.from({ length: Math.min(256 - LEAD, Math.ceil(Math.max(0, letters.length - SINGLES) / PAGE)) }, (_, i) => page(SINGLES + i * PAGE, SINGLES + (i + 1) * PAGE))]
}

export function alphabet([singles = "", ...pages]: string[]) {
  const codes = new Map<string, number>()
  Array.from(singles).forEach((c, i) => codes.set(c, 128 + i))
  pages.forEach((page, p) => Array.from(page).forEach((c, i) => codes.set(c, ((LEAD + p) << 8) | (33 + i))))
  let letters: Map<number, string> | undefined
  return {
    /** Appends the bytes of a text. */
    encode(text: string, to: number[] = []) {
      for (const c of text) {
        const ascii = c.charCodeAt(0)
        const code = ascii < 128 ? ascii : (codes.get(c) ?? UNKNOWN)
        if (code > 255) to.push(code >> 8, code & 255)
        else to.push(code)
      }
      return to
    },
    decode(bytes: Uint8Array) {
      letters ??= new Map([...codes].map(([c, code]) => [code, c]))
      let text = ""
      for (let i = 0; i < bytes.length; i++) text += bytes[i] < 128 ? String.fromCharCode(bytes[i]) : letters.get(bytes[i] < LEAD ? bytes[i] : (bytes[i] << 8) | bytes[++i])
      return text
    },
    knows: (text: string) => Array.from(text).every((c) => c.charCodeAt(0) < 128 || codes.has(c)),
  }
}

/** Numbers are zigzag, one byte, or 255 and then two bytes more. */
export const zigzag = (n: number) => (n < 0 ? -2 * n - 1 : 2 * n)

/** FNV-1a over the letters that aren't spaces. */
export const HASH = 0x811c9dc5
export const mix = (hash: number, code: number) => Math.imul(hash ^ code, 0x01000193)

/** Size of a place in steps of a factor of 10 ** (1/3). 0 means unknown. */
export const weigh = (population: number) => (population > 0 ? Math.max(1, Math.round(3 * Math.log10(population))) : 0)
