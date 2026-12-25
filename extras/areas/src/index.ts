import { fold, inLatin, isJoined, keyOf, sayAll } from "./sound.ts"
export { isOnlyNumbers, parsePoint, type Point } from "./point.ts"

export type Bounds = { south: number; west: number; north: number; east: number }
export type Options = { near?: { lat: number; lng: number }; country?: string }
export type AreaAnswer = {
  kind: "country" | "region"
  name: string
  region: string | null
  country: string
  lat: number
  lng: number
  /** West is above east where the area crosses the 180th meridian. */
  bounds: Bounds
  confidence: number
  /**
   * What the same text means as a town. "usual": people mostly mean a town in that country, as with New York. "elsewhere": they mostly
   * mean one in another country. "other": a town that's spelled differently sounds the same. "none": it's the area.
   */
  town: "usual" | "elsewhere" | "other" | "none"
}
/** What a search for a town gave: any answer with these fields will do. */
type TownAnswer = { name: string; country: string | null; lat: number; lng: number; confidence?: number }
type Area = { name: string; country: string; isCountry: boolean; people: number; at: number }
/** `own` is the name we know the area by. `first` is another name so common that it comes before others' own.
 * `sure` is what a widely spoken language calls the country. */
type Entry = { area: number; town: AreaAnswer["town"]; own: boolean; first: boolean; sure: boolean }

const DEGREES = 360 / 65536
/** Extents are stored as powers of this, rounded up. */
export const GROWTH = 1.12
/** How sure each sort of match is. Invented names often sound like a short key, so the fewer its letters the less it proves. `close` is a near miss, and nothing else goes that low. */
const POINTS = { exact: 0.97, own: 0.95, sure: 0.9, stem: 0.12, close: 0.08 }
const BY_LENGTH = [0, 0.1, 0.1, 0.1, 0.1, 0.12, 0.6, 0.85, 0.9]
const LETTERS = "aiuptksfmnrl"
const LINKS = new Set("of the de del della da do di du des d la le el y and et".split(" "))
/** How alike two names have to sound to be one name misspelt. */
const ALIKE = 0.75
/** The build ranks the areas of each key better than this can, and leaves out what would come first by mistake. */
export const weigh = (people: number, isCountry: boolean, own: boolean, first: boolean) => people * (isCountry ? 9 : 1) * (first ? 1e24 : own ? 1e12 : 1)

export function openAreas(bytes: ArrayBuffer) {
  const size = new DataView(bytes).getUint32(0, true)
  const [names, lists, wordList] = new TextDecoder().decode(new Uint8Array(bytes, 4, size)).split("\n\n")
  const geometry = new Uint8Array(bytes, 4 + size)
  const [kinds, ...partLists] = wordList.split("\n")
  /** Words that only say what sort of area it is. */
  const words = new Set(kinds.split(" "))
  /** Words with the same meaning in many languages, such as "north", and the letters that stand for them. */
  const meanings = new Map(partLists.flatMap((l) => { const [part, ...list] = l.split(" "); return list.map((w) => [w, part] as const) }))
  const longest = Math.max(...[...words, ...meanings.keys()].map((w) => w.length - 1))
  const areas: Area[] = []
  const countries = new Map<string, number>()
  const codes = new Map<string, number>()
  const keys = new Map<string, Entry[]>()
  const exact = new Map<string, number[]>()

  /** The key of what says which area it is, the same with its vowels, and the longest of the words that only say what sort of area. */
  function core(text: string[]) {
    const dropped: string[] = []
    let found = ""
    const kept = text.filter((w) => {
      const key = keyOf([w])
      const part = meanings.get(key)
      if (part) found += part
      else if (words.has(key)) dropped.push(w)
      return !part && !words.has(key)
    })
    if (kept.length === 1 && isJoined(kept[0])) for (let again = true; again; ) {
      again = false
      const [word] = kept
      for (let n = Math.min(word.length - 1, longest); n > 0 && !again; n--) for (const [cut, rest] of [[`>${word.slice(-n)}`, word.slice(0, -n)], [`<${word.slice(0, n)}`, word.slice(n)]]) {
        if (!meanings.has(cut) && !words.has(cut)) continue
        if (meanings.has(cut)) found += meanings.get(cut)
        else dropped.push(cut.slice(1))
        kept[0] = rest
        again = true
        break
      }
    }
    // "Province de Qinghai": once the province is gone, so is what tied the name to it.
    const free = dropped.length ? kept.filter((w) => !LINKS.has(w)) : kept
    const nothing = !kept.length && !found
    const before = [...new Set(found)].sort().join("")
    const main = nothing ? text : free.length ? free : kept
    return { key: before + keyOf(main), full: before + sayAll(main), dropped: nothing ? "" : dropped.reduce((a, b) => (a.length > b.length ? a : b), "") }
  }

  const add = (key: string, entry: Entry) => {
    const list = keys.get(key)
    if (!list) keys.set(key, [entry])
    else if (!list.some((e) => e.area === entry.area)) list.push(entry)
  }
  const rows = lists.split("\n")
  let country = ""
  const count = names.split("\n").length
  names.split("\n").forEach((line, i) => {
    const isCountry = /^[A-Z]{5}/.test(line)
    if (isCountry) {
      country = line.slice(0, 2)
      countries.set(country, i)
      codes.set(line.slice(2, 5), i).set(country, i)
    }
    const name = isCountry ? line.slice(5) : line
    areas.push({ name, country, isCountry, people: 2 ** (geometry[i] / 4), at: i })
    // The row starts with how the area's own name relates to towns, then each other key behind its own mark.
    const first = MARKS[rows[i][0]] ?? "none"
    add(core(fold(name).split(" ")).key, { area: i, town: first, own: true, first: false, sure: false })
    for (const [, mark, before, sure, key] of rows[i].matchAll(/([ ,!;=])(\+?)(\*?)([^ ,!;=]+)/g)) {
      if (mark === "=") exact.set(key, [...(exact.get(key) ?? []), i])
      else add(key, { area: i, town: MARKS[mark], own: false, first: !!before, sure: !!sure })
    }
  })
  codes.set("UK", countries.get("GB")!)
  // An area's own name before others' other names, then the more people the better.
  const weight = (e: Entry) => weigh(areas[e.area].people, areas[e.area].isCountry, e.own, e.first)
  for (const list of keys.values()) list.sort((a, b) => weight(b) - weight(a))

  function place(i: number) {
    const column = (n: number) => geometry[count * n + i]
    const signed = (n: number) => ((column(n) << 8) | column(n + 1)) << 16 >> 16
    const [lat, lng] = [signed(1) * DEGREES, signed(3) * DEGREES]
    const reach = (n: number) => 0.002 * (GROWTH ** column(n) - 1)
    const wrap = (x: number) => ((x + 540) % 360) - 180
    const round = (x: number) => Math.round(x * 1000) / 1000
    return {
      lat: round(lat), lng: round(lng),
      bounds: { south: Math.max(-90, round(lat - reach(5))), west: round(wrap(lng - reach(6))), north: Math.min(90, round(lat + reach(7))), east: round(wrap(lng + reach(8))) },
    }
  }

  const sizeOf = (i: number) => { const { bounds: b } = place(i); return (b.north - b.south) * ((b.east - b.west + 360) % 360) }
  /** Whether a position is in an area's box, or almost. */
  function around({ lat, lng }: { lat: number; lng: number }, i: number) {
    const { bounds: b } = place(i)
    const pad = 0.1
    const width = (b.east - b.west + 360) % 360
    return lat >= b.south - pad && lat <= b.north + pad && (lng - b.west + pad + 720) % 360 <= width + 2 * pad
  }

  /** Areas whose key is a letter away. */
  function close(key: string): Entry[] {
    const near = new Map<number, Entry>()
    const take = (k: string) => keys.get(k)?.forEach((e) => near.get(e.area) ?? near.set(e.area, e))
    for (let i = 0; i <= key.length; i++) {
      take(key.slice(0, i) + key.slice(i + 1))
      for (const l of LETTERS) take(key.slice(0, i) + l + key.slice(i + 1)), take(key.slice(0, i) + l + key.slice(i))
    }
    return [...near.values()]
  }

  type Found = { entry: Entry; points: number; asked: boolean }
  function named(text: string, loose: boolean, fits: (i: number) => boolean): Found[] {
    let ws = fold(text).split(" ")
    if (ws.length > 1 && COMPASS[ws[0]]) ws = [COMPASS[ws[0]], ...ws.slice(1)]
    const joined = ws.join("")
    if (!joined) return []
    const letters = text.trim()
    const code = /^[A-Z]{3}$/.test(letters) ? codes.get(letters) : undefined
    const known = (code === undefined ? (exact.get(joined) ?? []) : [code]).filter(fits)
    if (known.length) return known.map((area) => ({ entry: { area, town: "none", own: false, first: false, sure: false }, points: POINTS.exact, asked: true }))
    const { key: main, full, dropped } = core(ws)
    // "Enugu State" can't be the town of Enugu.
    const asked = dropped.length > 3 || (dropped !== "" && isJoined(dropped))
    // Names that sound too much like another's are stored with their vowels, and those come first.
    const found = [full, main].flatMap((key, i) => (i && main === full ? [] : (keys.get(key) ?? []).filter((e) => fits(e.area)).map((entry) => ({ key, entry }))))
      .filter(({ entry }, i, all) => all.findIndex((f) => f.entry.area === entry.area) === i)
    if (found.length) {
      // "Add to cart" sounds like Touggourt, but nobody would spell it that way.
      const points = (key: string, e: Entry) => {
        if (e.own && spelling(text, areas[e.area].name) >= ALIKE) return POINTS.own
        if (e.sure) return POINTS.sure
        // A Chinese character says as much as three letters, and "Province" as much as two.
        const letters = [...key].reduce((n, c) => n + (c > "\u2e80" ? 3 : 1), asked ? 2 : 0)
        return BY_LENGTH[Math.min(letters, 8)]
      }
      // Shanxi and Shaanxi sound the same, so the letters decide.
      const letter = ({ entry }: { entry: Entry }) => +(fold(areas[entry.area].name) === ws.join(" "))
      return found.sort((a, b) => letter(b) - letter(a)).map(({ key, entry }) => ({ entry, asked, points: points(key, entry) }))
    }
    if (!loose) return []
    // "Maputon maakunta", "Tulska oblast": beside a word like that the name may have an ending, or be spelled in some other way.
    const stems = asked ? [main, main.replace(/sk$/, ""), main.replace(/[nskt]$/, "")] : [main]
    for (const stem of stems.slice(1)) {
      const found = stem.length < 3 || stem === main ? [] : (keys.get(stem) ?? []).filter((e) => fits(e.area))
      if (found.length) return found.map((entry) => ({ entry, asked, points: POINTS.stem }))
    }
    // A slip of the keyboard, but only in the name we know the area by, because that's all there is to compare with.
    if (main.length < 5) return []
    return close(main).filter((e) => fits(e.area)).map((entry) => ({ entry, asked, alike: likeness(joined, fold(areas[entry.area].name)) }))
      .filter((f) => f.alike >= ALIKE).sort((a, b) => b.alike - a.alike || weight(b.entry) - weight(a.entry)).map(({ entry, asked, alike }) => ({ entry, asked, points: POINTS.close * alike }))
  }

  function search(text: string, { near, country: only }: Options): Found[] {
    const hint = only?.toUpperCase()
    const inside = (c?: string) => (i: number) => !c || areas[i].country === c
    /** "Bavaria, Germany" and "Punjab Pakistan": a region, then the country it's in. */
    const within = (head: string, tail: string) => {
      const code = /^[A-Z]{2,3}$/.test(tail.trim()) ? codes.get(tail.trim()) : undefined
      const owners = code === undefined ? named(tail, false, (i) => areas[i].isCountry) : [{ entry: { area: code } }]
      for (const { entry } of owners.slice(0, 2)) {
        if (hint && areas[entry.area].country !== hint) continue
        const found = named(head, false, (i) => areas[i].country === areas[entry.area].country)
        if (found.length) return found
      }
      return []
    }
    const parts = text.split(/[,،，]/).map((p) => p.trim()).filter(Boolean)
    if (parts.length > 1) {
      const found = within(parts[0], parts.at(-1)!)
      if (found.length) return found
    }
    let found: Found[] = []
    if (parts.length === 2) {
      // "Korea, Republic of" and "Korea, South"
      const [head, tail] = parts
      const [ahead, behind] = parts.map((p) => fold(p).split(" "))
      const isKind = (w: string) => words.has(keyOf([w]))
      if (behind.every(isKind) && !keys.has(keyOf(behind))) found = named(head, false, inside(hint))
      else if (!ahead.some((w) => isKind(w) || meanings.has(keyOf([w])))) found = named(`${tail} ${head}`, false, inside(hint)).filter((f) => f.entry.own && spelling(`${tail} ${head}`, areas[f.entry.area].name) > 0.85)
    }
    if (parts.length === 1) {
      found = named(text, false, inside(hint))
      const ws = text.trim().split(/\s+/)
      for (let n = 1; n < Math.min(ws.length, 5) && !found.length; n++) found = within(ws.slice(0, -n).join(" "), ws.slice(-n).join(" "))
      if (!found.length) found = named(text, true, inside(hint))
    }
    if (near && found.length > 1) {
      const here = found.filter((f) => around(near, f.entry.area))
      // A country asked for by its own name, then the smallest box: Kinmen lies in the box of China's Fujian too.
      const first = (f: Found) => (areas[f.entry.area].isCountry && f.entry.own ? 0 : sizeOf(f.entry.area))
      if (here.length) return here.sort((a, b) => first(a) - first(b))
      const home = [...countries.values()].filter((i) => around(near, i)).sort((a, b) => sizeOf(a) - sizeOf(b)).map((i) => areas[i].country)
      const local = found.filter((f) => home.includes(areas[f.entry.area].country))
      if (local.length) return local.sort((a, b) => home.indexOf(areas[a.entry.area].country) - home.indexOf(areas[b.entry.area].country))
    }
    return found
  }

  function answer({ entry, points, asked }: Found): AreaAnswer {
    const { name, country, isCountry } = areas[entry.area]
    return { kind: isCountry ? "country" : "region", name, region: isCountry ? null : name, country, ...place(entry.area), confidence: points, town: asked ? "none" : entry.town }
  }

  return {
    /** What a folded name comes down to. The build needs it too. */
    keysOf: (name: string) => core(name.split(" ")),
    /** Areas the text names, best first. */
    candidates: (text: string, options: Options = {}, limit = 10): AreaAnswer[] => search(text, options).slice(0, limit).map(answer),
    /** The country or region the text names, or null. */
    find(text: string, options: Options = {}): AreaAnswer | null {
      const [best] = search(text, options)
      return best ? answer(best) : null
    },
  }
}
const MARKS: Record<string, AreaAnswer["town"]> = { " ": "none", ",": "usual", "!": "elsewhere", ";": "other" }
const COMPASS: Record<string, string> = { n: "north", s: "south", e: "east", w: "west" }

/** How alike two names sound, from 0 to 1. */
export const likeness = (a: string, b: string) => share(sayAll(fold(a).split(" ")), sayAll(fold(b).split(" ")))
/** How alike they're spelled, if the first is in Latin letters. In other scripts only the sound can be compared. */
const spelling = (a: string, b: string) => (/[^\u0000-\u024f]/.test(fold(a)) ? likeness(a, b) : share(inLatin(a), inLatin(b)))

function share(x: string, y: string) {
  let row = Array.from({ length: y.length + 1 }, (_, j) => j)
  for (let i = 1; i <= x.length; i++) {
    const next = [i]
    for (let j = 1; j <= y.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + +(x[i - 1] !== y[j - 1]))
    row = next
  }
  return 1 - row[y.length] / Math.max(x.length, y.length, 1)
}

/** Whether a search means the area or the town, given what `find` and a town search each made of it. */
export function meansArea(text: string, area: AreaAnswer, town: TownAnswer | null, { country, near }: Options = {}) {
  if (!town) return true
  const head = text.split(",")[0]
  const [alike, ours] = [likeness(head, town.name), likeness(head, area.name)]
  // A slip in the area's name, unless there's a town that fits as well.
  if (area.confidence <= POINTS.close) return alike < ALIKE || (alike < 1 && ours > alike)
  // A few letters that sound like an area prove less than a town we're sure of.
  if (area.confidence < 0.5 && (town.confidence ?? 0) >= 0.95) return false
  // The area fits the country that was asked for. A town in another one doesn't.
  const abroad = town.country !== area.country
  if (abroad && (country || near || text.includes(","))) return true
  // Letter by letter it's one of the two, and not the other. Where the area goes by a different name, as Germany does in German,
  // that proves nothing, but then the build knows whether a town has the name too.
  const [isTown, isArea] = [fold(head) === fold(town.name), fold(head) === fold(area.name)]
  if (area.town === "none") return !isTown || isArea || ours < 0.5 || area.confidence >= POINTS.exact
  // New York is spelled like the state, but the town answer calls it New York City.
  if (area.town === "usual" && !abroad && fold(town.name).startsWith(fold(head))) return false
  if (isTown !== isArea) return isArea
  if (area.town === "other") return isArea || alike < 0.85 || ours >= ALIKE
  // The town answer may only be the area's capital, or somewhere that has something in common with the text.
  return (abroad && area.town === "usual") || alike < 0.6
}

/** Reads areas.bin, which sits next to this module. In a Worker, import it as data and pass its bytes to `openAreas` instead. */
export async function open() {
  const url = new URL("areas.bin", import.meta.url)
  if (url.protocol !== "file:") return openAreas(await (await fetch(url)).arrayBuffer())
  const { readFile } = await import("node:fs/promises")
  const bytes = await readFile(url)
  return openAreas(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer)
}
