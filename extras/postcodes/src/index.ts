import { decode, openIndex, type Look, type Point } from "./data.ts"
import { STORED_PREFIX } from "./keys.ts"
import { fold, foldJoined, JOINT, openTowns, type Town, type Towns } from "./towns.ts"
import { learnSpelling } from "./spelling.ts"
import { addressWord, announced, COUNTED, GROUPS, HOUSE_FIRST, isStreetEnding, JOINED, LETTERED, littleWord, markedLetters, OTHER_AFTER, OTHER_BEFORE, PARTIAL, PREFIX, STATES, townEnding, WIDTH } from "./written.ts"

export { openTowns, type Towns }
export type Postcode = { kind: "postcode"; name: string; region?: string; country: string; lat: number; lng: number; confidence: number; start: number; end: number }
export type Options = { near?: { lat: number; lng: number }; country?: string }

/** One way to read a stretch of the text: these characters, as this country's code. */
type Reading = { country: string; key: string }
type Span = { start: number; end: number; readings: Reading[]; digits: number; kind: "plain" | "grouped" | "lettered"; short?: boolean }

const TOWN_KM = 40
/** A Canadian code whose second character is 0 covers countryside, sometimes hundreds of kilometres of it. */
const RURAL_KM = 250
/** What a letter-by-letter difference in spelling counts, and at most. The letters of a word aren't independent, so it's less than its face value. */
const SPELL = 0.8, SPELL_MOST = 12
/** How much better a name has to fit another country than English ones, in nats, to be a town after a four-digit code and not a street after a house. */
const FOREIGN = 6
/** What the logarithm of a town's population counts, when the text names it. */
const SIZE = 0.7
/** How much of what their prefixes allow these countries use, in nats. It counts where only the first digits are stored. */
const FILLED: Record<string, number> = { PT: 1.3, SG: 1.9, JP: 1.6 }
/** A code that isn't in the file is placed when it shares all but this many digits with one that is. Brazil's and Chile's lists have a code or a few a town. */
const LOOSE: Record<string, number> = { BR: 6, CL: 5 }
const LOCALES = "en de fr es it pt nl pl sv da nb fi cs hu ro tr ru uk ja ko zh id".split(" ")
/** Big cities with more than one everyday name. The places carry one of them, and people write any. */
const SAME = new Map<string, string[]>()
for (const group of "munich=munchen,cologne=koln,nuremberg=nurnberg,hanover=hannover,brunswick=braunschweig,vienna=wien,geneva=geneve=genf,bern=berne,basel=bale,lucerne=luzern,rome=roma,milan=milano,turin=torino,florence=firenze,venice=venezia,naples=napoli,genoa=genova,padua=padova,mantua=mantova,syracuse=siracusa,leghorn=livorno,dunkirk=dunkerque,lyon=lyons,marseille=marseilles,prague=praha,pilsen=plzen,warsaw=warszawa,krakow=cracow,wroclaw=breslau,gdansk=danzig,lisbon=lisboa,porto=oporto,seville=sevilla,copenhagen=kobenhavn,gothenburg=goteborg,helsinki=helsingfors,turku=abo,tampere=tammerfors,brussels=bruxelles=brussel,antwerp=antwerpen=anvers,ghent=gent=gand,bruges=brugge,leuven=louvain,liege=luik,the hague=den haag=s gravenhage,bucharest=bucuresti,belgrade=beograd,moscow=москва,saint petersburg=санкт петербург,kyiv=kiev=київ=киев,kharkiv=kharkov=харків,odesa=odessa=одеса,lviv=львів,minsk=минск=мінск,sofia=софия,seoul=서울,busan=부산,incheon=인천,daegu=대구,daejeon=대전,gwangju=광주,tokyo=東京,osaka=大阪,kyoto=京都,yokohama=横浜,nagoya=名古屋,sapporo=札幌,beijing=北京,shanghai=上海,guangzhou=广州,shenzhen=深圳,chengdu=成都,mexico city=ciudad de mexico=cdmx=mexico df,mumbai=bombay,kolkata=calcutta,chennai=madras,bengaluru=bangalore,bangkok=krung thep=กรงเทพ,new york city=new york=nyc,ho chi minh city=saigon".split(",")) {
  const all = group.split("=")
  for (const name of all) SAME.set(name, all)
}

/** Digits and hyphens of other scripts, one for one, so that positions stay true. */
const plainDigits = (text: string) =>
  text.replace(/[\p{Nd}－‐‑–−]/gu, (c) => {
    if (c < "\x80" || c.length > 1) return c
    if (!/\p{Nd}/u.test(c)) return "-"
    let zero = c.charCodeAt(0)
    while (/\p{Nd}/u.test(String.fromCharCode(zero - 1)) && c.charCodeAt(0) - zero < 9) zero--
    return String(c.charCodeAt(0) - zero)
  })

const countriesOf = new Map<number, string[]>()
for (const [country, width] of WIDTH) countriesOf.get(width)?.push(country) ?? countriesOf.set(width, [country])

/** Every stretch that has the form of some country's code. Whether it is one is decided later. */
function spansOf(text: string): Span[] {
  const spans: Span[] = []
  const runs = [...text.matchAll(/\d+/g)].map((m) => ({ start: m.index, end: m.index + m[0].length, digits: m[0] }))
  runs.forEach((run, i) => {
    for (const [groups, marks, countries] of GROUPS) {
      const sizes = groups.split("-").map(Number)
      const parts = runs.slice(i, i + sizes.length)
      if (parts.length < sizes.length || parts.some((p, k) => p.digits.length !== sizes[k] || (k && !(p.start === parts[k - 1].end + 1 && marks.includes(text[p.start - 1]))))) continue
      const end = parts.at(-1)!.end
      const digits = parts.map((p) => p.digits).join("")
      spans.push({ start: run.start, end, kind: "grouped", digits: digits.length, readings: countries.map((country) => ({ country, key: country !== "AE" && groups === "5-4" ? run.digits : digits })) })
    }
    const countries = countriesOf.get(run.digits.length) ?? []
    if (countries.length) spans.push({ start: run.start, end: run.end, kind: "plain", digits: run.digits.length, readings: countries.map((country) => ({ country, key: run.digits })) })
  })
  const bare = text.trim()
  for (const { countries, full, short } of LETTERED) {
    const readings = (key: string) => countries.map((country) => ({ country, key: key.toUpperCase().replace(/[^A-Z0-9]/g, "") }))
    for (const m of text.matchAll(full)) {
      // "4000 km" and "1012 in" are no Dutch codes: apart from the digits, the letters have to be capitals, or the whole search small.
      if (countries[0] === "NL" && /\d [a-z]/.test(m[0]) && /[A-Z]/.test(text)) continue
      spans.push({ start: m.index, end: m.index + m[0].length, kind: "lettered", digits: 0, readings: readings(m[1]) })
    }
    if (short?.test(bare)) { const start = text.indexOf(bare); spans.push({ start, end: start + bare.length, kind: "lettered", digits: 0, short: true, readings: readings(bare) }) }
  }
  return spans
}

const RADIANS = Math.PI / 180
function kilometres([lat, lng]: Point, [y, x]: Point) {
  const h = Math.sin(((y - lat) * RADIANS) / 2) ** 2 + Math.cos(lat * RADIANS) * Math.cos(y * RADIANS) * Math.sin(((x - lng) * RADIANS) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(h))
}

const displayNames = new Map<string, Intl.DisplayNames>()
const nameIn = (locale: string, country: string) => (displayNames.get(locale) ?? displayNames.set(locale, new Intl.DisplayNames(locale, { type: "region", fallback: "none" })).get(locale)!).of(country)
const names = new Map<string, string[]>()
/** A country's name in the usual languages, folded. */
function namesOf(country: string) {
  const held = names.get(country)
  if (held) return held
  const list = new Set<string>(({ US: ["usa", "u s a", "united states of america"], GB: ["uk", "england", "scotland", "wales", "northern ireland", "great britain"], CZ: ["czech republic", "ceska republika"], NL: ["holland"], AE: ["dubai", "uae"], KR: ["korea"] } as Record<string, string[]>)[country] ?? [])
  for (const locale of LOCALES) {
    const name = nameIn(locale, country)
    if (name) list.add(fold(name))
  }
  names.set(country, [...list])
  return names.get(country)!
}
const has = (padded: string, words: string) => padded.includes(` ${words} `)
/** A street word and little words, at the end of what stands before a name. */
const STREET_NAMED = /(?:^| )(?:rue|r|avenue|av|ave|boulevard|bd|blvd|chaussee|route|rte|chemin|quai|faubourg|porte|place|via|viale|corso|piazza|strada|calle|avenida|avda|carrer|rua|travessa|ulica|ul|jalan|jl)(?: (?:de|du|des|la|le|les|l|d|di|del|della|da|do|dos|das|el))* ?$/
/** Whether a name occurs other than as a street's name. Each side of the code by itself: "rue du Grand chemin 59070 Roubaix" has no chemin Roubaix. */
const standsAlone = (sides: string[], name: string) => sides.some((side) => {
  for (let at = side.indexOf(` ${name} `); at >= 0; at = side.indexOf(` ${name} `, at + 1)) if (!STREET_NAMED.test(side.slice(0, at))) return true
  return false
})

/** `bytes` is one of dist/'s files, unpacked. With `towns`, answers carry the town's name, and a town in the text helps to choose the country. */
export function open(bytes: Uint8Array, { towns }: { towns?: Towns } = {}) {
  const whole = bytes.byteOffset % 4 ? bytes.slice() : bytes
  const index = openIndex((whole.byteOffset || whole.byteLength !== whole.buffer.byteLength ? whole.slice().buffer : whole.buffer) as ArrayBuffer)
  const population = (country: string) => (country === "AE" ? 11_500_000 : index.population(country))

  const spellings = new Map<string, ReturnType<typeof learnSpelling>>()
  const spelledIn = (country: string, words: string[]) =>
    (spellings.get(country) ?? spellings.set(country, learnSpelling(towns?.names?.(country) ?? [])).get(country)!)(words)

  /** What it costs that the end of the code isn't checked. In Japan each town has a code that ends in 0000, and people write the hyphen. */
  function unchecked({ country, key }: Reading) {
    if (index.kept(country) >= (WIDTH.get(country) ?? 0)) return 0
    return country === "JP" && key.endsWith("0000") ? 0.7 : FILLED[country] ?? 0.7
  }
  function locate({ country, key }: Reading): (Look & { missing?: boolean }) | undefined {
    if (country === "AE") return decode.dubai(key)
    // The file has Argentina without its capital, whose codes run from 1000 to 1499. They count beside its name.
    if (country === "AR" && /^1[0-4]/.test(key)) return { at: [-34.61, -58.44], exact: false, missing: true }
    const hit = index.look(country, key)
    if (!hit || hit.exact || !index.exact(country)) return hit
    if (!/^\d+$/.test(key) || !index.supported(country, key, LOOSE[country] ?? 3)) return
    // A list that has every code says that this one doesn't exist. One with a code a town says it's somewhere there.
    return { ...hit, missing: !PARTIAL.has(country) }
  }

  /** What the text around a span says about the countries it could belong to, in nats, and about whether it's a postcode at all. */
  function weigh(text: string, span: Span, { near, country: only }: Options) {
    let { start } = span
    let before = text.slice(0, start)
    const after = text.slice(span.end)
    // Letters straight before the digits are a prefix, or they make it something else.
    const letters = span.kind === "lettered" ? undefined : before.match(/(?<![\p{L}\p{N}])([A-Z]{1,3})([- ]?)$/iu)
    let prefix: string | undefined
    if (letters) {
      const code = letters[1].toUpperCase()
      const country = PREFIX.get(code) ?? code
      const fits = span.readings.some((r) => r.country === country)
      if (fits && (letters[2] === "-" || JOINED.has(country))) { prefix = country; start -= letters[0].length; before = text.slice(0, start) }
      else if (letters[2] !== " " && !(letters[2] === "-" && STATES[0][0].test(letters[1]))) return
    }
    // People do forget the space in "laurent75011 paris" and "38400saint martin". A shorter word is the start of some other code.
    const glued = span.kind !== "lettered" && !prefix && (/[\p{Lu}\p{Ll}]$/u.test(before) || /^[\p{Lu}\p{Ll}]/u.test(after))
    if (glued && (span.digits < 5 || (/[\p{Lu}\p{Ll}]$/u.test(before) && !/\p{L}{4}$/u.test(before)) || (/^[\p{Lu}\p{Ll}]/u.test(after) && !/^\p{L}{4}/u.test(after)))) return
    if (span.kind !== "lettered") {
      if (/[$€£¥₹#%°+=*_@]\s?$/.test(before) || /[\p{L}\p{N}][-_/.:]$/u.test(before) || /\d[,.]$/.test(before)) return
      if (/^\s?[%°€$£¥₹]/.test(after) || /^[-_/.:,]\p{N}/u.test(after) || /^[-_/]\p{L}(?!\p{L})/u.test(after)) return
    }
    let readings = span.readings.filter((r) => (!only || r.country === only) && (!prefix || r.country === prefix))
      .flatMap((r) => { const hit = locate(r); return hit ? [{ ...r, ...hit }] : [] })
    // The file lists Guernsey's, Jersey's and Man's codes under the United Kingdom too.
    if (readings.some((r) => ["GG", "JE", "IM"].includes(r.country))) readings = readings.filter((r) => r.country !== "GB")
    if (!readings.length) return

    const [leftJoined, rightJoined] = [foldJoined(before), foldJoined(after)]
    const [left, right] = [leftJoined, rightJoined].map((t) => t.replaceAll(JOINT, " "))
    const [leftWords, rightWords] = [left, right].map((t) => t.split(" ").filter(Boolean))
    const words = [...leftWords, ...rightWords]
    const padded = ` ${left} ${right} `
    const hint = announced(before.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").normalize("NFC").replace(/[^\p{L}\p{N}〒]+$/u, "").replace(/\./g, " ").replace(/\s+/g, " "))
    const cased = /\p{Lu}/u.test(before + after)
    const state = STATES.find(([pattern, [country]]) => pattern.test(cased ? before.trimEnd() : before.trimEnd().toUpperCase()) && (cased || !/(?:^| )(?:in|or|me|hi|ok|oh|de|la|al|id|pa|ma|co|sa)$/.test(left)) && readings.some((r) => r.country === country))?.[1][0]
    const isBare = !words.length || (!!hint && left.split(" ").length <= 3 && !right) || /^cedex(?: \d+)?$/.test(`${left}${right}`)
    const script = padded.match(/\p{Script=Hangul}/u) ? ["KR"] : padded.match(/[\p{Script=Hiragana}\p{Script=Katakana}]/u) ? ["JP"] : padded.match(/\p{Script=Han}/u) ? ["CN", "JP", "SG"] : padded.match(/[іїєґ]/) ? ["UA"] : padded.match(/\p{Script=Cyrillic}/u) ? ["RU", "UA", "BY", "BG", "RS", "MK", "MN"] : padded.match(/\p{Script=Thai}/u) ? ["TH"] : padded.match(/\p{Script=Devanagari}/u) ? ["IN"] : padded.match(/\p{Script=Arabic}/u) ? ["DZ", "MA", "AE", "PK"] : undefined
    // Each side by itself, so that the code doesn't join two words into a street.
    const streets = [leftWords, rightWords].flatMap((side) => side.flatMap((_, i) => addressWord(side, i) ?? []))
    const little = words.flatMap((w) => littleWord(w) ?? [])
    const marked = markedLetters(before + after)
    const endings = [...(rightWords.length ? rightWords : leftWords).join("-").split("-")].flatMap(townEnding)

    // Most places nearby start with a letter that no word here starts with, and folding their names takes longer than all the rest.
    const initials = new Set(words.map((w) => w[0]))
    if (towns) for (const [name, all] of SAME) if (has(padded, name) || (script && padded.includes(name))) for (const other of all) initials.add(other[0])
    const scored = readings.map((r) => {
      let score = Math.log(population(r.country) + 1000)
      if (hint?.includes(r.country)) score += 30
      if (state === r.country) score += 14
      if (script) score += script.includes(r.country) ? 8 : -8
      if (marked.includes(r.country)) score += 3
      if (endings.includes(r.country)) score += 2
      if (streets.includes(r.country)) score += 6
      if (little.includes(r.country)) score += 3
      if (near) score -= 2.5 * Math.log(1 + (kilometres(r.at, [near.lat, near.lng]) / 30) ** 2)
      if (!r.exact) score -= index.exact(r.country) ? 14 : 3
      score -= unchecked(r) + (r.country === "JP" && !text.includes("-", span.start) ? 1 : 0)
      let town: Town | undefined
      let beside = false
      let length = 0
      if (towns && words.length) {
        for (const t of towns(r.country, r.at[0], r.at[1], r.country === "CA" && r.key[1] === "0" ? RURAL_KM : TOWN_KM)) {
          const slash = t.name.includes("/")
          if (!slash && t.name[0] < "\x80" && !initials.has(t.name[0].toLowerCase())) continue
          // "Donostia / San Sebastián" goes by either name.
          for (const own of (slash ? t.name.split("/") : [t.name]).map(fold).flatMap((name) => SAME.get(name) ?? [name])) {
            if (own.length < 2) continue
            if (!(has(padded, own) || (script && own.length > 1 && padded.includes(own)))) continue
            // In "Chaussée de Waterloo 1050" and "28 rue d'Aubervilliers 75018" the town is only the street's name.
            if (!script && !standsAlone([` ${left} `, ` ${right} `], own)) continue
            const plainLeft = left.replace(/ (?:cedex|\w\w)$/, "")
            const ends = [left, plainLeft].find((side) => side === own || side.endsWith(` ${own}`))
            const isStreet = ends !== undefined && STREET_NAMED.test(ends.slice(0, -own.length))
            // Part of a longer name is another town: Wailly isn't Wailly-Beaucamp.
            const follows = (right === own || right.startsWith(`${own} `)) && rightJoined[own.length] !== JOINT
            const leads = ends !== undefined && !isStreet && leftJoined[ends.length - own.length - 1] !== JOINT
            const touching = follows || leads
            if (!town || +touching > +beside || (touching === beside && (own.length > length || (own.length === length && t.population > town.population)))) [town, beside, length] = [t, touching, own.length]
          }
        }
        // Mexico has a hamlet called Madrid, and a code 28014 near it.
        if (town) score += (beside ? 18 : 8) + SIZE * Math.log((town.population + 1000) / 1e5)
      }
      // The town's own point is better than one that has to do for all codes around.
      return { ...r, at: town && beside ? ([town.lat, town.lng] as Point) : r.at, score, town, beside }
    }).filter((r) => !r.missing || r.beside)
    const byScore = () => scored.sort((a, b) => b.score - a.score)
    byScore()
    // Loading the names of countries takes 20 ms, so it waits until they could change the answer.
    let named = false
    if (words.length && scored.length && !scored[0].beside && !hint && !prefix && !state) {
      for (const r of scored) if (namesOf(r.country).some((name) => has(padded, name))) r.score += 16
      byScore()
      named = namesOf(scored[0].country).some((name) => has(padded, name))
    }
    // "59440 Dourlers", a village no list has: which of the countries spells its towns like that?
    const plain = words.filter((w) => /^[a-z]{3,}$/.test(w))
    if (towns?.names && plain.length && scored.length > 1 && !scored[0].beside && !named && !hint && !prefix && !state && !script) {
      const fits = scored.map((r) => spelledIn(r.country, plain))
      const top = Math.max(...fits), least = -SPELL_MOST / SPELL
      scored.forEach((r, i) => (r.score += SPELL * Math.max(least, fits[i] - top)))
      byScore()
    }
    const [best] = scored
    if (!best) return

    if (isBare) return { start, end: span.end, scored, sure: 3 + (hint || prefix ? 3 : 0) }
    // "B1900" is a code only beside its Argentine town. By itself it's any kind of number.
    if (span.kind === "lettered" && best.country === "AR" && !best.beside) return
    // Is it a postcode at all? A number in a sentence isn't, until something says so.
    let sure = -2
    const has4 = span.digits > 0 && span.digits <= 4
    if (hint) sure += 8
    if (prefix) sure += 5
    if (state) sure += 5
    if (span.kind === "lettered") sure += span.short ? 0 : 3.5
    if (span.kind === "grouped") sure += 1
    if (best.town) sure += best.beside ? 7 : 3
    if (has4) sure -= 1
    // "Sydney 2000 was a success": a year, unless it's written as an address.
    if (/^(?:1[89]|20)\d\d$/.test(text.slice(span.start, span.end)) && words.length > 3 && !streets.length && !state) sure -= 4
    if (named) sure += 3
    const street = streets.includes(best.country)
    const house = /\d/.test(left) || /\d/.test(right)
    if (street) sure += house ? 3.5 : 2.5
    const mixed = /\p{Lu}/u.test(before + after) && /\p{Ll}/u.test(before + after)
    const next = after.match(/^[\s,]*([\p{L}'’]+)/u)?.[1], last = before.match(/([\p{L}'’]+)[\s,.:]*$/u)?.[1]
    const chunk = after.match(/^\s+([^,;:.()\d]+?)\s*(?:$|[,(])/u)?.[1]
    // In a text with capitals, a town has them. Without any, only a street or a known town tells an address from a sentence.
    const small = !cased && /\p{Ll}/u.test(before + after)
    const titled = (side: string) => side.trim().split(/\s+/).every((w) => !mixed || /^(?:\p{Lu}|\p{Ll}{1,3}$|[dl]['’]|\p{L}?\P{L})/u.test(w))
    const townLike = !!chunk && /[\p{Lu}\p{Ll}]/u.test(chunk) && chunk.split(/\s+/).length <= 6 && (!mixed || (/^\p{Lu}/u.test(chunk) && titled(chunk)))
    if (townLike && !best.town) sure += has4 || (small && !street) ? 1 : 2.5
    // "Montay 59360", a village no list has. Nothing but its form says so.
    const alone = !after.trim() && span.digits >= 5 && /^[^\d,;:.()]+$/.test(before.trim()) && words.length <= 6 && !street
    if (alone && !best.town && !small && titled(before) && !(mixed && /(?:^|\s)\p{Lu}{2,}(?:\s|$)/u.test(before))) sure += 2.5
    // "3350 Weibern" has the form of "1250 Broadway", a house and its street. A name that isn't spelled like English ones is a town.
    if (has4 && townLike && !best.town && !before.trim() && after.trim() === chunk && !street && plain.length && !/^(?:1[89]|20)/.test(text.slice(start, span.end)) && towns?.names
      && spelledIn(best.country, plain) - Math.max(spelledIn("US", plain), spelledIn("GB", plain)) > FOREIGN) sure += 3
    // "Av. Corrientes 1234, Buenos Aires": the house, where a comma ends the street.
    if (has4 && (!best.beside || best.missing) && /^\s*,/.test(after)) {
      const line = fold(before.split(",").at(-1)!).split(" ")
      if (line.length > 1 && line.some((_, i) => addressWord(line, i)) && !/\d/.test(line.join(""))) sure -= 9
    }
    // Singapore's codes are checked by two digits only, and "Quito 170135" isn't there.
    if (best.country === "SG" && !best.town && !named && !street && plain.length) sure -= 2.5
    if (glued) sure -= 1.5
    if (best.missing) sure -= 3
    if (script && !script.includes(best.country)) sure -= 4
    if (!best.beside && !hint) {
      const lastFolded = last ? fold(last) : ""
      // "Goose Bay A0P 1C0" isn't bay number A0P.
      const isPlace = span.kind === "lettered" && leftWords.length > 1 && titled(before)
      if (OTHER_BEFORE.test(lastFolded) && !/,\s*$/.test(before) && !isPlace) sure -= 6
      if (OTHER_AFTER.test(after.trimStart())) sure -= 6
      if (mixed && next && /^\s/.test(after) && /^\p{Ll}/u.test(next)) sure -= 3
      if (mixed && last && /\s$/.test(before) && /^(?![dl]['’])\p{Ll}/u.test(last)) sure -= 2
      if (COUNTED.test(after) || /\p{Lo}$/u.test(before) || /^\p{Lo}/u.test(after)) sure -= 5
      // "Triester Straße 1100": the number of a house, when there's no other and no town follows.
      if (street && !house && !after.trim() && /\p{L}\s*$/u.test(before)) sure -= 5
      if (span.digits && last && /\s$/.test(before) && isStreetEnding(lastFolded) && !/^\s+\p{L}/u.test(after)) sure -= 6
    }
    // "1250 avenue de la Mer, Montpellier": where the house comes first, a number that opens the address is the house.
    const opening = after.split(",")[0]
    if (!before.trim() && !best.beside && fold(opening).split(" ").some((_, i, all) => addressWord(all, i)?.some((c) => HOUSE_FIRST.has(c)))) sure -= 9
    if (!before.trim() && !best.beside && !best.town && streets.length && /\d/.test(after)) sure -= 6
    return { start, end: span.end, scored, sure }
  }

  /** The town for a point: the one the text names, or the one most people near there would name. */
  function describe(country: string, at: Point, named?: Town) {
    const pull = (t: Town) => Math.log(t.population + 200) - 1.6 * Math.log(4 + kilometres(at, [t.lat, t.lng]))
    const most = (km: number) => towns?.(country, at[0], at[1], km).reduce<Town | undefined>((best, t) => (best && pull(best) >= pull(t) ? best : t), undefined)
    const town = named ?? most(25) ?? most(150)
    return town ? { name: town.name, region: town.region } : { name: nameIn("en", country) ?? country }
  }

  function find(text: string, options: Options = {}): Postcode[] {
    // Most text has no digit, and nothing is unpacked for it.
    if (text.length > 400 || !/[\p{Nd}]/u.test(text) && !/^\s*[a-z]{2,4}(?: ?[a-z]{2})?\s*$/i.test(text)) return []
    const read = plainDigits(text)
    let best: ReturnType<typeof weigh>
    for (const span of spansOf(read)) {
      const weighed = weigh(read, span, options)
      // Of two that look alike, the later one: the house comes before the postcode more often than after it.
      if (weighed && weighed.sure > 0 && (!best || weighed.sure > best.sure || (weighed.sure === best.sure && weighed.end - weighed.start >= best.end - best.start))) best = weighed
    }
    if (!best) return []
    const { start, end, scored, sure } = best
    const top = scored[0].score
    const total = scored.reduce((sum, r) => sum + Math.exp(r.score - top), 0)
    const real = 1 / (1 + Math.exp(-sure))
    return scored.map((r) => ({ r, confidence: (real * Math.exp(r.score - top)) / total })).filter(({ r, confidence }, i) => !i || confidence > 0.01 || r.score > top - 5).slice(0, 10)
      .map(({ r, confidence }) => ({ kind: "postcode", ...describe(r.country, r.at, r.town), country: r.country, lat: +r.at[0].toFixed(3), lng: +r.at[1].toFixed(3), confidence: +confidence.toFixed(4), start, end }))
  }
  return { find }
}

/**
 * Puts the reading that agrees with the town search first. `place` is what that says about the text without the postcode.
 * A reading within `km` of the place is almost certainly right. Without one, the postcode's own order stands, except that an unsure one
 * gives way to a reading in the same country: the town search often names a wrong village in the right country.
 */
export function settle(answers: Postcode[], place: { lat: number; lng: number; country: string; confidence: number } | null | undefined, km = 60): Postcode[] {
  if (!place || !answers.length) return answers
  const near = answers.find((a) => kilometres([a.lat, a.lng], [place.lat, place.lng]) <= km)
  const chosen = near ?? (answers[0].confidence < 0.5 ? answers.find((a) => a.country === place.country) : undefined)
  if (!chosen) return answers
  const confidence = near ? 1 - (1 - place.confidence) * (1 - near.confidence) * 0.1 : Math.max(chosen.confidence, 0.6)
  return [{ ...chosen, confidence }, ...answers.filter((a) => a !== chosen).map((a) => ({ ...a, confidence: Math.min(a.confidence, 1 - confidence) }))]
}
