import { kilometres } from "./areas.ts"
import { STATES, type Data, type Suburb } from "./data.ts"
import type { Answer } from "./index.ts"
import { foldLatin } from "./words.ts"

type Word = { text: string; start: number; end: number; /** A comma or the like stands before it. */ apart: boolean }
type Named = { state: number; from: number; to: number; short: boolean }

const CAPITALS = ["sydney", "melbourne", "brisbane", "adelaide", "perth", "hobart", "darwin", "canberra"]
const CAPITAL_KM = 90
const COUNTRY = new Set(["australia", "aus", "au", "aust"])
const LONGEST_NAME = 6
const BEFORE = /^(?:the )?(?:rural city|city|shire|town|municipality|district|regional council|council) of (?:the )?(.+)$/
const AFTER = /^(?:the )?(.+?) (?:aboriginal shire council|aboriginal shire|regional council|shire council|city council|town council|district council|regional|region|shire|council)$/

const titled = (name: string) => name.replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\bMc[a-z]/g, (m) => `Mc${m[2].toUpperCase()}`)

export function openAustralia({ suburbs, councils }: Data) {
  const lookUp = (lists: Suburb[][]) => lists.map((list) => new Map(list.map((s) => [s.name, s])))
  const [suburbOf, councilOf] = [lookUp(suburbs), lookUp(councils)]
  const states = new Map(STATES.flatMap(({ code, name }, i) => [[code.toLowerCase(), i], [foldLatin(name), i]] as const))

  function split(text: string) {
    const words: Word[] = []
    let last = 0
    for (const m of text.matchAll(/[\p{L}\p{M}'’ʻ`]+|\d+/gu)) {
      words.push({ text: foldLatin(m[0]), start: m.index, end: m.index + m[0].length, apart: /[,;:|/\n(]/.test(text.slice(last, m.index)) })
      last = m.index + m[0].length
    }
    return words
  }
  const join = (words: Word[], from: number, to: number) => words.slice(from, to).map((w) => w.text).join(" ")

  /** Every mention of a state, the last first. */
  function statesIn(words: Word[]) {
    const found: Named[] = []
    for (let to = words.length; to > 0; to--) for (const size of [3, 2, 1]) {
      const state = to >= size ? states.get(join(words, to - size, to)) : undefined
      if (state !== undefined) found.push({ state, from: to - size, to, short: size === 1 && words[to - 1].text.length < 4 })
    }
    return found
  }
  /** The longest name that ends right before `to`, without crossing a comma. */
  function before(words: Word[], to: number, list: Map<string, Suburb>) {
    let best: { spot: Suburb; from: number } | undefined
    for (let from = to - 1; from >= Math.max(0, to - LONGEST_NAME); from--) {
      const spot = list.get(join(words, from, to))
      if (spot) best = { spot, from }
      if (words[from].apart) break
    }
    return best
  }

  function parse(text: string) {
    const words = split(text)
    const country = words.findLastIndex((w) => COUNTRY.has(w.text))
    return { words, country, named: statesIn(words) }
  }
  const postcode = (words: Word[], at: number) => (/^\d+$/.test(words[at]?.text ?? "") ? words[at].text : "")

  function read(text: string): Answer[] {
    const { words, country, named } = parse(text)
    if (words.length < 2 || words.length > 40) return []
    const answer = (spot: Suburb, state: number, confidence: number, from: number, to: number): Answer => ({
      name: titled(spot.name), region: STATES[state].name, country: "AU", lat: +spot.lat.toFixed(3), lng: +spot.lng.toFixed(3), kind: "town", confidence, start: words[from].start, end: words[to - 1].end,
    })

    // "Shire of Loddon, Victoria", "Kangaroo Island Council"
    const [state] = named
    const stop = state ? state.from : country > 0 ? country : words.length
    let first = stop - 1
    while (first > 0 && !words[first].apart) first--
    const part = join(words, first, stop)
    const council = part.match(BEFORE)?.[1] ?? part.match(AFTER)?.[1]
    if (council && first === 0) {
      const found = councilOf.flatMap((list, i) => { const spot = (!state || state.state === i) && list.get(council); return spot ? [answer(spot, i, 0, first, stop)] : [] })
      const confidence = state || country > 0 ? 0.93 : /shire|regional/.test(part) ? 0.85 : 0.5
      if (found.length) return found.map((a) => ({ ...a, confidence: +(confidence / found.length).toFixed(3) }))
    }

    for (const { state, from, to, short } of named) {
      let end = from
      let code = postcode(words, to)
      // "Bodalla 2545 NSW"
      if (!code && postcode(words, from - 1).length === 4) { code = postcode(words, from - 1); end-- }
      if (code.length > 4) return []
      const spot = end > 0 && before(words, end, suburbOf[state])
      if (!spot) continue
      const certain = country > 0 || STATES[state].post.test(code)
      // The rest of the text has to be over, or WA and SA could be anything.
      const over = words.slice(to).every((w) => /^\d{4}$/.test(w.text) || COUNTRY.has(w.text))
      if (!over && !certain) continue
      const clash = short && spot.spot.clash
      return [answer(spot.spot, state, certain ? 0.97 : clash ? 0.35 : STATES[state].code === "WA" || STATES[state].code === "SA" ? 0.85 : 0.93, spot.from, to)]
    }
    if (named.length) return []

    // "Winmalee, Sydney"
    const end = country > 0 ? country : words.length
    const capital = CAPITALS.indexOf(words[end - 1]?.text)
    if (capital >= 0 && end > 1) {
      const spot = before(words, end - 1, suburbOf[capital])
      const middle = suburbOf[capital].get(CAPITALS[capital])
      if (spot && middle && kilometres(spot.spot, middle) < CAPITAL_KM) return [answer(spot.spot, capital, capital === 4 && country < 0 ? 0.7 : 0.88, spot.from, end)]
    }
    // "Kadina, Australia"
    if (country > 0 && !/^\d+$/.test(words[country - 1].text)) {
      const found = suburbOf.flatMap((list, i) => { const spot = before(words, country, list); return spot ? [{ ...spot, i }] : [] })
      const longest = Math.min(...found.map((f) => f.from))
      const fits = found.filter((f) => f.from === longest)
      return fits.map(({ spot, from, i }) => answer(spot, i, +(0.9 / fits.length).toFixed(3), from, country + 1))
    }
    return []
  }

  /** The suburb and its state, without the street and the postcode. */
  function rewrite(text: string) {
    const { words, country, named } = parse(text)
    const [answered] = read(text)
    if (answered) return [`${answered.name}, ${answered.region}, Australia`]
    const state = named.find((n) => !n.short || country > 0 || STATES[n.state].post.test(postcode(words, n.to)))
    if (!state || !state.from) return []
    let from = state.from - 1
    while (from > 0 && !words[from].apart && !/^\d+$/.test(words[from - 1].text)) from--
    const place = titled(join(words, from, state.from).replace(/\d+/g, "").trim())
    return place ? [`${place}, ${STATES[state.state].name}, Australia`] : []
  }
  return { read, rewrite }
}
