/** Shared by the router and by everything that builds it, so that a search is read the same way in both. */
const LETTERS: Record<string, string> = { ß: "ss", æ: "ae", œ: "oe", ø: "o", ł: "l", đ: "d", ı: "i", ð: "d", þ: "th", ħ: "h", ə: "e" }

/** Small letters without marks. Everything else, apostrophes included, is a space. */
export const fold = (s: string) =>
  s.toLowerCase().replace(/[ßæœøłđıðþħə]/g, (c) => LETTERS[c]).normalize("NFKD").replace(/\p{M}+/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim()

export type Word = { text: string; raw: string; /** What stands before it: 0 a space or nothing, 1 a comma, 2 a hyphen, 3 a slash, 4 a bracket, 5 anything else. */ gap: number; cjk: boolean }

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff々]/
const GAPS: [RegExp, number][] = [[/[([（]/, 4], [/[,，、;]/, 1], [/[/／|]/, 3], [/[-–—]/, 2], [/[^\s.'’]/, 5]]

export function words(text: string): Word[] {
  const found: Word[] = []
  let last = 0
  for (const m of text.normalize("NFC").matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
    const between = m.input.slice(last, m.index)
    last = m.index + m[0].length
    const gap = GAPS.find(([sign]) => sign.test(between))?.[1] ?? 0
    // Letters and digits run together in Chinese and Japanese addresses.
    const parts = CJK.test(m[0].normalize("NFKC")) ? m[0].normalize("NFKC").match(/\p{Nd}+|[^\p{Nd}]+/gu)! : [m[0]]
    for (const [i, raw] of parts.entries()) {
      const folded = fold(raw)
      if (folded) found.push({ text: folded, raw, gap: i ? 0 : gap, cjk: CJK.test(folded) })
    }
    if (found.length >= 40) break
  }
  return found
}

export function hash(text: string, seed: number) {
  let h = seed ^ 0x9e3779b9
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return (h ^ (h >>> 16)) >>> 0
}

/** What the router knows by heart: which countries have a postcode, and which have a name. */
export type Known = {
  codes(digits: string): number[]
  /** `share` is how much of the name's people live in that country: 0 for all, then half as many for every 2. Null for a name that isn't stored. */
  names(name: string): { country: number; share: number }[] | null
}
/** Reads what build/known.ts wrote. */
export function openKnown(bytes: Uint8Array): Known {
  let at = 0
  const number = () => bytes[at++] | (bytes[at++] << 8) | (bytes[at++] << 16) | (bytes[at++] << 24)
  const take = (n: number) => bytes.subarray(at, (at += n))
  // For each country and length of code, one bit per possible code.
  const sets: { country: number; digits: number; bits: Uint8Array }[] = []
  for (const end = number() + 4; at < end; ) {
    const [country, digits, low, high] = take(4)
    const bits = new Uint8Array(Math.ceil(10 ** digits / 8))
    for (let n = low | (high << 8), code = -1; n > 0; n--) {
      let step = 0, shift = 0, byte = 0
      do { byte = bytes[at++]; step |= (byte & 127) << shift; shift += 7 } while (byte > 127)
      code += step + 1
      bits[code >> 3] |= 1 << (code & 7)
    }
    sets.push({ country, digits, bits })
  }
  // A name is kept as 12 bits of its hash, in the bucket that the hash's first bits give.
  const power = number(), rows = number()
  const counts = take(2 ** power), low = take(rows), high = take((rows + 1) >> 1), countries = take(rows), shares = take(rows)
  const starts = new Uint32Array(counts.length + 1)
  for (let i = 0; i < counts.length; i++) starts[i + 1] = starts[i] + counts[i]
  return {
    codes: (digits) => sets.filter((s) => s.digits === digits.length && (s.bits[+digits >> 3] >> (+digits & 7)) & 1).map((s) => s.country),
    names(name) {
      const h = hash(name, 99), bucket = h >>> (32 - power)
      const found = []
      for (let i = starts[bucket]; i < starts[bucket + 1]; i++)
        if (low[i] === (h & 255) && ((high[i >> 1] >> ((i & 1) * 4)) & 15) === ((h >> 8) & 15)) found.push({ country: countries[i], share: shares[i] })
      return found.length ? found : null
    },
  }
}

const LONGEST = 6 // words in a stored name
const LONGEST_CJK = 8 // characters

/** The stored names in a search, the longest first. A word counts once. `where` is 0 for the whole search, 1 for its end, 2 for elsewhere. */
export function* namesIn(list: Word[], names: Known["names"]) {
  const used = list.map((w) => new Uint8Array(w.cjk ? w.text.length : 1))
  for (let n = Math.min(LONGEST, list.length); n > 0; n--)
    for (let i = 0; i + n <= list.length; i++) {
      const run = list.slice(i, i + n)
      if (run.some((_, k) => used[i + k].some((u) => u)) || (n === 1 && /^\p{Nd}+$/u.test(run[0].text))) continue
      const name = run.map((w) => w.text).join(" ")
      const found = names(name)
      if (!found) continue
      for (let k = 0; k < n; k++) used[i + k].fill(1)
      yield { name, found, where: n === list.length ? 0 : i + n === list.length ? 1 : 2 }
    }
  for (const [i, w] of list.entries()) {
    if (!w.cjk) continue
    for (let n = Math.min(LONGEST_CJK, w.text.length - 1); n > 1; n--)
      for (let from = 0; from + n <= w.text.length; from++) {
        if (used[i].subarray(from, from + n).some((u) => u)) continue
        const name = w.text.slice(from, from + n), found = names(name)
        if (!found) continue
        used[i].fill(1, from, from + n)
        yield { name, found, where: 2 }
      }
  }
}

const MOST = 250 // fits a byte in the training files

/** What the network sees of a search: hashes of its words, letters, digits and signs, and the countries that have its postcode. */
export function features(text: string, known: Pick<Known, "codes">, list = words(text)): Uint32Array {
  const out: number[] = []
  const add = (seed: number, s: string) => { if (out.length < MOST) out.push(hash(s, seed)) }
  add(1, String(Math.min(list.length, 6)))
  const shape = (w: Word) => w.text.replace(/\p{Nd}/gu, "9").replace(/\p{L}/gu, "a")
  // From the end, because a long address says where it is there, and what comes after MOST is dropped.
  for (let i = list.length - 1; i >= 0; i--) {
    const w = list[i], next = list[i + 1]
    if (/\p{Nd}/u.test(w.text)) {
      if (/^[0-9]{3,5}$/.test(w.text)) for (const c of known.codes(w.text)) add(17, String(c))
      // "123 45" and "12-345" are written in two parts.
      const pair = next && /^[0-9]+$/.test(w.text + next.text) ? `${w.text.length}${next.gap}${next.text.length}` : ""
      if (pair === "302" || pair === "223") for (const c of known.codes(w.text + next.text)) add(17, String(c))
      add(2, shape(w))
      if (next && (next.text.length < 4 || /\p{Nd}/u.test(next.text))) add(3, `${shape(w)} ${next.gap} ${shape(next)}`)
      if (/^\d+$/.test(w.text)) for (let n = 1; n <= 3; n++) add(4, `${w.text.length} ${w.text.slice(0, n)}`)
      else add(5, w.text)
      if (i === 0) add(6, shape(w))
      if (!next) add(7, shape(w))
      continue
    }
    if (next) add(8, `${w.text} ${next.text}`)
    if (w.cjk) {
      for (let n = 1; n <= 3; n++) for (let at = 0; at + n <= w.text.length; at++) add(9, w.text.slice(at, at + n))
      continue
    }
    add(10, w.text)
    if (i === 0) add(11, w.text)
    if (!next) add(12, w.text)
    if (w.raw.length <= 4 && w.raw === w.raw.toUpperCase() && w.raw !== w.raw.toLowerCase()) add(13, `${w.gap} ${w.raw}`)
    const edged = `<${w.text.slice(0, 24)}>`
    for (let n = 2; n <= 5; n++) for (let at = 0; at + n <= edged.length; at++) if (n > 2 || at === 0 || at + n === edged.length) add(14, edged.slice(at, at + n))
  }
  const marks = new Set(text.normalize("NFC").toLowerCase().match(/[^\x00-\x7f]/gu) ?? [])
  for (const c of marks) add(15, c)
  for (const block of new Set([...marks].map((c) => c.codePointAt(0)! >> 7))) add(16, String(block))
  return Uint32Array.from(out)
}
