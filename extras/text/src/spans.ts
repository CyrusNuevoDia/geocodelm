import { plain } from "./hash.ts"
import { ALL, isHome, LISTS, type Lists } from "./lists.ts"
import type { Holder, Names, Town } from "./names.ts"

/** Part of a text that may be a place. `town` is the likeliest place of that name, if it's on record, and `end` takes in a region or country after it. */
export type Span = { start: number; end: number; bare: number; town?: Town; script: number; features: number[] }
/** Capitals say a lot and spaces some, so five kinds of writing are weighed apart: with both, with spaces alone, with neither, Latin letters and
 * the like in a text that's all small or all capitals, and the third again for names that can't tell Chinese characters of one sound apart. */
const [CASED, SPACED, UNSPACED, FLAT, SOUNDS] = [0, 1, 2, 3, 4]
export const WRITINGS = 5
/** Where a country or region may be named. `sure` if it's likely even in a text that names no other place. `countries`: which ones the
 * names think of. */
type Stretch = { start: number; end: number; sure: boolean; countries: Set<string> }
type Token = { start: number; end: number; text: string; lower: string; gap: string; capital: boolean; cased: boolean; flat: boolean; packed: boolean }

const LONGEST = 5
/** Scripts that don't put spaces between words: any run of letters in them may hold a name. */
const PACKED = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u
const LONGEST_PACKED = 8
/** Between two words of one name. A full stop only after something as short as "St". */
const JOIN = /^(?: |\u00a0|-|['’`]|\. ?)$/
/** Addresses, file names and handles, whose parts are no words of the text. */
const MACHINE = /\S+@\S+|\w+:\/\/\S+|\bwww\.\S+|\S+\.(?:com|org|net|io|co|de|fr|es|it|nl|pl|ru|pdf|html?|jpe?g|png|zip|docx?|xlsx?|csv|txt|js|ts|py)\b|[#@]\w+|\S*[_{}<>=\\]\S*/giu
/** Other codes of two or three letters are too often something else: IN, OR, MAC. */
const CODE = /^(?:US|UK|USA|UAE|EUA|VAE|США)$/
const SENTENCE = /[.!?…。!?؟\n]|^$/
const EDGE = /[\n\t|;:,،、。;:,()•·/]|^$|[-–—]\s/

function tokenise(text: string): Token[] {
  const machine = [...text.matchAll(MACHINE)].map((m) => [m.index, m.index + m[0].length])
  const tokens: Token[] = []
  const flat = text === text.toLowerCase() || text === text.toUpperCase()
  let end = 0
  for (const match of text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
    const start = match.index
    const word = match[0]
    const gap = text.slice(end, start)
    end = start + word.length
    if (machine.some(([from, to]) => start < to && end > from)) {
      // Its letters stay out, but nothing may be joined across it.
      end = start
      continue
    }
    const lower = plain(word)
    const letters = word.toLowerCase() !== word.toUpperCase()
    const cased = letters && !flat
    tokens.push({ start, end, text: word, lower, gap, capital: cased && word[0] !== lower[0], cased, flat: letters && flat, packed: PACKED.test(word) })
  }
  return tokens
}

/** The languages a text is likely in, from its commonest little words and its script. */
export function languagesOf(tokens: { lower: string }[], text: string): string[] {
  if (/[\p{sc=Hiragana}\p{sc=Katakana}]/u.test(text)) return ["ja"]
  if (/\p{sc=Han}/u.test(text)) return ["zh", "ja"]
  const counts = [...LISTS].map(([language, lists]) => ({ language, n: tokens.reduce((n, t) => n + +(lists.usual.has(t.lower) || lists.to.has(t.lower)), 0) })).sort((a, b) => b.n - a.n)
  if (!counts[0].n) return /\p{sc=Arabic}/u.test(text) ? ["ar"] : /\p{sc=Cyrillic}/u.test(text) ? ["ru"] : /\p{sc=Hangul}/u.test(text) ? ["ko"] : /\p{sc=Hebrew}/u.test(text) ? ["he"] : []
  return counts.filter((c) => c.n > counts[0].n * 0.7).map((c) => c.language)
}

/** Endings that a name takes on after a preposition, and what to put back: Казани is Казань, Krakowie is Kraków. */
const ENDINGS: [script: RegExp, language: string, pairs: [string, string][]][] = [
  [/\p{sc=Cyrillic}$/u, "ru", [["ой", "ая"], ["ом", ""], ["е", ""], ["е", "а"], ["и", "ь"], ["и", "я"], ["и", "а"], ["ы", "а"], ["у", "а"], ["ю", "я"], ["а", ""], ["я", "ь"], ["у", ""], ["ю", "ь"], ["и", ""]]],
  [/\p{sc=Latin}$/u, "pl", [["iu", ""], ["ia", ""], ["ie", ""], ["ie", "a"], ["owa", "ów"], ["owie", "ów"], ["a", ""], ["u", ""], ["i", ""], ["y", "a"], ["ę", "a"], ["ą", "a"], ["em", ""]]],
  [/\p{sc=Latin}$/u, "fi", ["ssa", "ssä", "sta", "stä", "lla", "llä", "lta", "ltä", "lle", "ella", "ellä", "n"].map((ending) => [ending, ""])],
  [/\p{sc=Latin}$/u, "hu", ["ban", "ben", "ból", "ből", "ba", "be", "on", "en", "ön", "n", "ra", "re", "ról", "ről", "nál", "nél", "tól", "től", "ig"].map((ending) => [ending, ""])],
]
/** Little words that Arabic and Hebrew write as part of the next one. */
const ARABIC = /^[وفبلك]{1,2}(?=\p{L}{3})|^[ובלמהש]{1,2}(?=\p{L}{2})/u
/** And Korean as part of the one before. */
const KOREAN = /(?<=\p{sc=Hangul}{2})(?:에서|에|으로|로|까지|부터|의|은|는|이|가|을|를|과|와|도)$/u
function uninflected(text: string, languages: string[]) {
  const forms: string[] = []
  if (KOREAN.test(text)) forms.push(text.replace(KOREAN, ""))
  if (ARABIC.test(text)) forms.push(text.replace(/^[وف]?لل/u, "ال"), text.replace(ARABIC, ""), text.slice(1))
  for (const [script, language, pairs] of ENDINGS)
    if (script.test(text) && languages.includes(language)) for (const [ending, base] of pairs) if (text.endsWith(ending) && text.length - ending.length > 2) forms.push(text.slice(0, text.length - ending.length) + base)
  return forms
}

export const FEATURES = [
  "bias", "size", "small", "big", "other name", "words", "short", "namesakes", "home", "language unknown",
  "area", "country", "region", "after to", "after kind", "before kind", "edges", "sentence start", "sentence start, common", "common", "common elsewhere", "common after to", "common at edges", "common, big",
  "given", "given after to", "given at edges", "after given", "after capital", "before capital", "title", "firm", "number after", "number before", "inside a word", "capitals", "ends small", "inflected",
  "german", "german after to", "caseless", "caseless after to", "caseless at edges",
  "packed starts well", "packed ends well", "packed both", "packed two letters", "packed long", "packed common", "packed surname", "packed inside a word", "written so", "written otherwise", "katakana",
  "given, big", "after to, big", "part of a longer one", "unknown", "unknown after to", "unknown at edges",
  "company", "company, common", "company, given",
  "agrees", "sure", "sure, unknown", "disagrees",
] as const
const AT = Object.fromEntries(FEATURES.map((name, i) => [name, i])) as Record<(typeof FEATURES)[number], number>

export function propose(text: string, names: Names, weigh: (holders: Holder[]) => Holder[]): { spans: Span[]; areas: Stretch[]; languages: string[] } {
  const tokens = tokenise(text)
  const languages = languagesOf(tokens, text)
  const own = languages.map((l) => LISTS.get(l)!)
  const has = (kind: keyof Lists, word: string) => own.some((lists) => lists[kind].has(word))
  const everyday = (word: string) => (["common", "usual", "to", "kind", "title"] as const).some((kind) => has(kind, word))
  const german = languages.includes("de")
  const spans: Span[] = []
  const areas: Stretch[] = []
  const countriesOf = (area: Set<number>) => new Set([...area].map((a) => names.countryOf(a)))

  const describe = (start: number, bare: number, holders: Holder[], set: (name: (typeof FEATURES)[number], value?: number) => void) => {
    const [town] = holders
    set("bias")
    set("language unknown", +!languages.length)
    if (!town) return set("unknown")
    set("size", Math.min(town.size, 20) / 10)
    set("small", +(town.size < 10))
    set("big", Math.max(0, town.size - 17) / 4)
    set("other name", +!town.main)
    set("namesakes", Math.log1p(holders.length) / 2)
    set("home", +languages.some((l) => isHome(l, names.town(town.id).country)))
    const area = names.area(text.slice(start, bare))
    const countries = area && [...area].some((a) => names.isCountry(a))
    set("country", +!!countries)
    set("region", +(!!area && !countries))
  }

  /** Takes in ", Texas" or " (France)" after a town, if there's one of that name in there. */
  function qualify(next: number, holders: Holder[]) {
    let end = 0
    let inside = holders
    for (let k = next, tries = 0; k < tokens.length && tries < 2; tries++) {
      const { gap } = tokens[k]
      const loose = /^ $/.test(gap)
      if (!loose && !/^(?:, ?|، ?|、|,| ?\()$/.test(gap)) break
      let took = 0
      for (let n = Math.min(LONGEST, tokens.length - k); n > 0 && !took; n--) {
        if (tokens.slice(k + 1, k + n).some((t) => !JOIN.test(t.gap))) continue
        const stretch = text.slice(tokens[k].start, tokens[k + n - 1].end)
        const code = stretch.length < 4
        if (code ? stretch !== stretch.toUpperCase() || stretch.length < 2 : loose && !end) continue
        const area = names.area(stretch)
        const fitting = area && inside.filter((h) => names.inside(h.id, area))
        if (!fitting?.length) continue
        inside = fitting
        end = tokens[k + n - 1].end
        if (gap.includes("(") && text[end] === ")") end++
        took = n
      }
      if (!took) break
      k += took
    }
    return end ? { end, holders: inside } : undefined
  }

  for (let i = 0; i < tokens.length; i++) {
    const first = tokens[i]
    if (first.packed) {
      packed(i)
      continue
    }
    if (/^\p{N}/u.test(first.text) || (first.cased && !first.capital)) continue
    const before = tokens[i - 1]
    const near = before && /^[ \u00a0]$/.test(first.gap)
    for (let n = 1; n <= LONGEST && i + n <= tokens.length; n++) {
      const last = tokens[i + n - 1]
      if (n > 1 && (last.packed || !JOIN.test(last.gap) || (last.gap[0] === "." && tokens[i + n - 2].text.length > 3))) break
      const stretch = text.slice(first.start, last.end)
      if (stretch.length < 2) continue
      nameArea(i, n, stretch)
      let holders = names.find(stretch)
      let inflected = false
      if (!holders.length) {
        for (const form of uninflected(stretch, languages)) if (!holders.length) holders = names.find(form)
        inflected = holders.length > 0
      }
      if (last.cased && !last.capital && (!holders[0]?.main || n === 1)) continue
      const known = holders.length > 0
      // A name nobody has on record is only worth a question where a place would stand.
      if (!known && (n > 3 || stretch.length < 4 || names.area(stretch) || tokens.slice(i, i + n).some((t) => everyday(t.lower) || ALL.given.has(t.lower)))) continue
      holders = weigh(holders)

      const after = tokens[i + n]
      const wide = known ? qualify(i + n, holders) : undefined
      const features = new Array<number>(FEATURES.length).fill(0)
      const set = (name: (typeof FEATURES)[number], value = 1) => { features[AT[name]] = +value }
      if (wide) holders = wide.holders
      describe(first.start, last.end, holders, set)
      const { lower } = first
      const left = near ? before.lower : ""
      const right = after && /^[ \u00a0]$/.test(after.gap) ? after : undefined
      const following = after ? after.gap : text.slice(last.end)
      const atEdges = (i === 0 || EDGE.test(first.gap)) && (EDGE.test(following) || !following.trim())
      const starts = i === 0 || SENTENCE.test(first.gap)
      // In Finnish and Hungarian an ending says "in" or "to", as a little word would.
      const to = has("to", left) || (inflected && (ARABIC.test(stretch) || KOREAN.test(stretch) || languages.includes("fi") || languages.includes("hu")))
      const bare = inflected ? last.end - (KOREAN.exec(stretch)?.[0].length ?? 0) : last.end
      if (!known && ((!to && !atEdges && !has("kind", left)) || (starts && !atEdges))) continue
      const common = tokens.slice(i, i + n).every((t) => everyday(t.lower))
      const given = n === 1 && (languages.length ? has("given", lower) : ALL.given.has(lower))
      const size = holders[0]?.size ?? 0
      const person = near && (before.capital || before.flat) && ALL.given.has(before.lower)
      const cue = (t: Token) => has("to", t.lower) || has("kind", t.lower)
      set("words", (n - 1) / 2)
      set("short", Math.max(0, 5 - stretch.length) / 3)
      set("area", +!!wide)
      set("after to", +to)
      set("after kind", +has("kind", left))
      set("before kind", +!!(right && has("kind", right.lower)))
      set("edges", +atEdges)
      set("sentence start", +(starts && !atEdges))
      set("sentence start, common", +(starts && !atEdges && common))
      set("common", +common)
      set("common elsewhere", +(!common && n === 1 && ALL.common.has(lower)))
      set("common after to", +(common && to))
      set("common at edges", +(common && atEdges))
      set("common, big", common ? Math.max(0, size - 15) / 5 : 0)
      set("given, big", given ? Math.max(0, size - 15) / 5 : 0)
      set("after to, big", to ? Math.max(0, size - 15) / 5 : 0)
      set("unknown after to", +(!known && to))
      set("unknown at edges", +(!known && atEdges))
      set("given", +given)
      set("given after to", +(given && to))
      set("given at edges", +(given && atEdges))
      set("after given", +!!person)
      set("after capital", +!!(near && before.capital && !person && !cue(before) && !german && !(i === 1 || SENTENCE.test(before.gap))))
      set("before capital", +!!(right?.capital && !cue(right) && !wide && !german))
      set("title", +!!(has("title", left) || (right && has("title", right.lower)) || (near && first.gap === " " && has("title", before.lower))))
      set("firm", +!!(right && has("firm", right.lower)))
      set("number after", +!!(right && /^\p{N}/u.test(right.text)))
      set("number before", +!!(near && /^\p{N}/u.test(before.text)))
      set("inside a word", +!!((i && /^(?:[-'’.&]| & )$/.test(first.gap)) || (after && /^[-&.]$/.test(after.gap) && (after.capital || !after.cased)) || /^ & /.test(following)))
      set("capitals", +(stretch.length > 3 && first.cased && stretch === stretch.toUpperCase()))
      set("ends small", +(last.cased && !last.capital))
      set("inflected", +inflected)
      set("german", +german)
      set("german after to", +(german && to))
      spans.push({ start: first.start, end: wide?.end ?? bare, bare, town: holders[0] && names.town(holders[0].id), script: first.cased ? CASED : first.flat ? FLAT : SPACED, features })
    }
  }

  function nameArea(i: number, n: number, stretch: string) {
    const area = names.area(stretch)
    if (!area) return
    const [first, last] = [tokens[i], tokens[i + n - 1]]
    const country = [...area].some((a) => names.isCountry(a))
    if (stretch.length < 4 && (!CODE.test(stretch) || tokens[i].gap === "-")) return
    const near = i > 0 && /^[ \u00a0]$/.test(first.gap)
    const before = near ? tokens[i - 1].lower : ""
    const after = tokens[i + n]
    const right = after && /^[ \u00a0]$/.test(after.gap) ? after : undefined
    const following = after ? after.gap : text.slice(last.end)
    const to = has("to", before) || ARABIC.test(stretch)
    const alone = (i === 0 || EDGE.test(first.gap)) && (EDGE.test(following) || !following.trim())
    if ((last.cased && !last.capital) || tokens.slice(i, i + n).every((t) => everyday(t.lower)) || has("title", before) || ALL.given.has(before)) return
    if (!to && ((n === 1 && ALL.given.has(first.lower)) || (right?.capital && !german) || (first.flat && !alone))) return
    // "Washington" is a town or a person before it's a state.
    if (!country && !to && names.find(stretch)[0]?.main) return
    areas.push({ start: first.start, end: last.end, sure: country || to || alone, countries: countriesOf(area) })
  }

  function packed(i: number) {
    const run = tokens[i].text
    for (let from = 0; from < run.length - 1; from++)
      for (let size = 2; size <= LONGEST_PACKED && from + size <= run.length; size++) {
        const stretch = run.slice(from, from + size)
        const holders = weigh(names.find(stretch))
        packedSpan(i, from, size, stretch, holders)
      }
  }

  function packedSpan(i: number, from: number, size: number, stretch: string, holders: Holder[]) {
    const token = tokens[i]
    const run = token.text
    const ja = languages[0] === "ja"
    const next = tokens[i + 1]
    const features = new Array<number>(FEATURES.length).fill(0)
    const set = (name: (typeof FEATURES)[number], value = 1) => { features[AT[name]] = +value }
    const known = holders.length > 0
    const wide = known && from + size === run.length ? qualify(i + 1, holders) : undefined
    if (wide) holders = wide.holders
    const start = token.start + from
    const end = start + size
    describe(start, end, holders, set)
    const left = run.slice(0, from)
    const right = run.slice(from + size)
    const fits = (kind: keyof Lists, side: "left" | "right") => own.some((lists) => [1, 2, 3].some((k) => (side === "left" ? left.length >= k && lists[kind].has(left.slice(-k)) : right.length >= k && lists[kind].has(right.slice(0, k)))))
    const particle = /\p{sc=Hiragana}$/u.test(left) && !/^\p{sc=Hiragana}/u.test(stretch)
    const startsWell = !left || fits("to", "left") || particle
    const endsWell = !right ? !(next && /^[・·]$/.test(next.gap)) : fits("after", "right")
    const area = names.area(stretch)
    if (area && startsWell && endsWell && !has("common", stretch) && !/^\p{sc=Hiragana}+$/u.test(stretch)) areas.push({ start, end, sure: [...area].some((a) => names.isCountry(a)), countries: countriesOf(area) })
    if (!known && (!startsWell || !endsWell || size > 6 || has("common", stretch) || /^\p{sc=Hiragana}+$/u.test(stretch) || area)) return
    const script = (c: string) => (/\p{sc=Han}/u.test(c) ? 1 : /\p{sc=Katakana}|ー/u.test(c) ? 2 : 3)
    set("area", +!!wide)
    set("edges", +(!left && !right && (i === 0 || EDGE.test(token.gap)) && (!next || EDGE.test(next.gap))))
    set("packed starts well", +startsWell)
    set("packed ends well", +endsWell)
    set("packed both", +(startsWell && endsWell))
    set("packed two letters", +(size === 2))
    set("packed long", Math.max(0, size - 3) / 2)
    set("packed common", +(has("common", stretch)))
    set("written so", +(holders[0]?.written === true))
    set("written otherwise", +(holders[0]?.written === false))
    set("katakana", +/^[\p{sc=Katakana}ー]+$/u.test(stretch))
    // 小川 恵 is somebody: a family name, one space, and a first name.
    set("before capital", +(!right && next?.gap === " " && next.packed && next.text.length < 4))
    set("after capital", +(!left && i > 0 && token.gap === " " && tokens[i - 1].packed && tokens[i - 1].text.length < 4))
    set("title", +(fits("title", "right")))
    set("firm", +(fits("firm", "right")))
    set("packed surname", +(!ja && (LISTS.get("zh")!.surname.has(left.slice(-1)) || (LISTS.get("zh")!.surname.has(stretch[0]) && size < 4))))
    // Katakana and Latin words run on until the script changes, and so do Chinese characters in Japanese.
    set("packed inside a word", +((!!left && script(left.at(-1)!) === script(stretch[0]) && !startsWell) || (!!right && script(right[0]) === script(stretch.at(-1)!) && !endsWell) || !!(i && /^[・·]$/.test(token.gap) && !left)))
    spans.push({ start, end: wide?.end ?? end, bare: end, town: holders[0] && names.town(holders[0].id), script: names.tells ? UNSPACED : SOUNDS, features })
  }
  for (const span of spans) if (spans.some((s) => s.town && s.start <= span.start && s.bare >= span.bare && s.bare - s.start > span.bare - span.start)) span.features[AT["part of a longer one"]] = 1
  return { spans, areas, languages }
}

/** What the package itself says about a stretch. Its answer replaces a town it disagrees with, unless it's in doubt. */
export function heed(span: Span, answer: Answer | null) {
  const { features } = span
  const known = span.town
  const sure = answer?.confidence ?? 0
  const agrees = !!answer && !!known && Math.abs(answer.lat - known.lat) < 0.25 && Math.abs((((answer.lng - known.lng + 540) % 360) - 180) * Math.cos((known.lat * Math.PI) / 180)) < 0.25
  features[AT.agrees] = +agrees
  features[AT.sure] = sure
  features[AT["sure, unknown"]] = known ? 0 : sure
  features[AT.disagrees] = known && !agrees ? sure : 0
  if (answer && !agrees && (!known || (sure > 0.8 && !features[AT.area]))) span.town = answer
}

/** Facts about the rest of the text, given how likely each span is by itself: places come in company. */
export function keepCompany(spans: Span[], scores: number[]) {
  spans.forEach((span, i) => {
    const others = spans.map((s, j) => (j !== i && (s.end <= span.start || s.start >= span.end) ? scores[j] : -9)).filter((s) => s > 0)
    const company = Math.min(others.length, 3) / 3
    const { features } = span
    features[AT.company] = company
    features[AT["company, common"]] = features[AT.common] || features[AT["packed common"]] ? company : 0
    features[AT["company, given"]] = features[AT.given] ? company : 0
  })
}

export const score = ({ features, script }: Span, weights: number[][]) => features.reduce((sum, f, i) => sum + f * weights[script][i], 0)

/** Below this a span isn't worth a question to the package, and above the other it needs none. */
export const WORTH_ASKING = -3.5
const SETTLED = 3
/** Questions a text may cost: a few, and more for longer ones. */
const questions = (text: string) => 6 + text.length / 100
type Weights = Record<"alone" | "together" | "asked", number[][]>
type Answer = Town & { confidence: number }

/** The final score of every span. Asks the package about the ones in doubt, the likeliest first. */
export function judge(text: string, spans: Span[], { alone, together, asked }: Weights, ask: (text: string) => Answer | null) {
  keepCompany(spans, spans.map(() => -1))
  keepCompany(spans, spans.map((s) => score(s, alone)))
  const scores = spans.map((s) => score(s, together))
  const doubtful = spans.map((_, i) => i).filter((i) => scores[i] > WORTH_ASKING && (scores[i] < SETTLED || !spans[i].town)).sort((a, b) => scores[b] - scores[a])
  const answers = new Map<string, Answer | null>()
  for (const i of doubtful) {
    const stretch = text.slice(spans[i].start, spans[i].bare)
    if (!answers.has(stretch)) {
      if (answers.size >= questions(text)) continue
      answers.set(stretch, ask(stretch))
    }
    heed(spans[i], answers.get(stretch)!)
    scores[i] = score(spans[i], asked)
  }
  return scores.map((s, i) => (spans[i].town ? s : -Infinity))
}

/** The spans that don't overlap and are worth most together, each worth what it's over `least`. */
export function pick(spans: Span[], scores: number[], least: number) {
  const order = spans.map((_, i) => i).filter((i) => scores[i] > least).sort((a, b) => spans[a].end - spans[b].end || spans[a].start - spans[b].start)
  const best: { worth: number; chosen: number[] }[] = [{ worth: 0, chosen: [] }]
  order.forEach((i, k) => {
    let free = k
    while (free > 0 && spans[order[free - 1]].end > spans[i].start) free--
    const worth = best[free].worth + scores[i] - least
    best.push(worth > best[k].worth ? { worth, chosen: [...best[free].chosen, i] } : best[k])
  })
  return best[order.length].chosen
}
