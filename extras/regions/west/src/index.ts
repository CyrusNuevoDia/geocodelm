import { type File, openFile, type Region, type Spot } from "./file.ts"
import { apart, key } from "./letters.ts"
import { ALSO, AMERICAN, area, COUNTRIES, isStreet, place, PLATES, SHORT } from "./words.ts"

export type Answer = {
  /** "town" for a district's municipality or a village. "region" if only the area around it is known, and then `km` says how far that reaches. */
  kind: "town" | "region"
  name: string; region: string; country: string; lat: number; lng: number; confidence: number; start: number; end: number; km: number
}
export type Hit = { name: string; region: string; country: string; lat: number; lng: number; confidence: number }
/** `house` is whether a number followed, as after a street's name. */
type Piece = { text: string; start: number; end: number; bracket: boolean; house?: boolean }
/** One way to read the areas in a search: a country, and what's named inside it. */
type Reading = { country: string; region?: Region; district?: Spot & { piece: Piece }; targets: Piece[]; points: number; explicit: boolean }

/** How often each sort of answer is right, on the tuning half of extras/regions/test (NOTES.md). */
const SURE = { village: 0.9, inCountry: 0.75, district: 0.85, near: 0.45, far: 0.15 }
const LOCALES = "en fr de es it pt nl pl sv da nb fi cs sk hu ro tr ru uk be bg sr mk el hr sl et lv lt is sq ca gl eu ga cy ht".split(" ")
/** How far a place can be from the town that's named after it, in km. */
const CHAIN = 45
const AUSTRALIAN = new Set(["SA", "WA", "NT", "NSW", "VIC", "QLD", "TAS", "ACT"])

export function kilometres(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const r = Math.PI / 180
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)))
}

let countryNames: Map<string, string> | undefined
/** Every country's names in the languages of Europe and the Americas. Made on first use. */
function countryOf(text: string) {
  if (!countryNames) {
    countryNames = new Map()
    const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"]
    for (const locale of LOCALES) {
      const names = new Intl.DisplayNames(locale, { type: "region", fallback: "none" })
      for (const a of letters) for (const b of letters) {
        const name = !/^(?:X[AB]|ZZ|EU|EZ|UN|Q[M-Z])$/.test(a + b) && names.of(a + b)
        if (name && !countryNames.has(key(name))) countryNames.set(key(name), a + b)
      }
    }
    for (const [name, code] of Object.entries(COUNTRIES)) countryNames.set(key(name), code)
  }
  // "PR" is a state of Brazil, and "P.R." is Puerto Rico.
  return /^P\.\s?R\.?$/.test(text) ? "PR" : countryNames.get(key(text))
}

const SEPARATORS = /[,;\n()[\]|/]|\s+[-–—]\s+|[-–](?=[A-Z]{2}\s*(?:$|,))/gu
const POSTCODE = /^(?:([A-Z]{1,3})\s?-\s?)?(?:\d{3}\s\d{2}|\d{2}-\d{3}|\d{3,6}(?:-\d{2,4})?)\s+(?=\p{L})/u
const LETTERED: [RegExp, string][] = [[/\b[A-Z]\d[A-Z]\s?\d[A-Z]\d\b/, "CA"], [/\b[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}\b/, "GB"], [/\b\d{4}\s[A-Z]{2}(?=\s\p{L})/u, "NL"]]

/** The search cut at its commas, brackets and dashes, without postcodes. */
function cut(text: string) {
  const pieces: Piece[] = []
  const hints = new Set<string>()
  // "C/ Mayor" is a street, and its slash separates nothing.
  let read = text.replace(/\bc\/(?=\s?[\p{L}\d])/giu, "cl").replace(/\bs\/(?=\p{L})/gu, "s.")
  for (const [code, country] of LETTERED) read = read.replace(code, (c) => (hints.add(country), ",".repeat(c.length)))
  let from = 0
  let bracket = false
  const take = (to: number) => {
    let [start, end] = [from, to]
    const postcode = POSTCODE.exec(read.slice(start, end).trimStart())
    while (/\s/.test(read[start] ?? "")) start++
    if (postcode) {
      if (postcode[1] && PLATES[postcode[1]]) hints.add(PLATES[postcode[1]])
      start += postcode[0].length
    }
    const own = read.slice(start, end)
    end = start + own.replace(/\s+\d+[a-z]?\s*$/i, "").trimEnd().length
    if (end > start && !isStreet(own)) pieces.push({ text: text.slice(start, end), start, end, bracket, house: end < start + own.trimEnd().length })
  }
  for (const m of read.matchAll(SEPARATORS)) {
    take(m.index)
    from = m.index + m[0].length
    bracket = m[0] === "("
  }
  take(read.length)
  return { pieces, hints }
}

export function open(bytes: Uint8Array) {
  const file: File = openFile(bytes)
  const own = new Set(file.countries)
  const byKey = new Map<string, Region[]>()
  for (const r of file.regions)
    for (const k of new Set([key(area(r.name).core), key(r.name), ...r.keys])) {
      const list = byKey.get(k)
      if (list) list.push(r)
      else byKey.set(k, [r])
    }
  const english = new Intl.DisplayNames("en", { type: "region" })
  /** The region that a code stands for: of several with that name, the one that has it as its own. */
  const named = (country: string, name: string) => (byKey.get(key(area(name).core)) ?? []).filter((r) => r.country === country).sort((a, b) => +(key(b.name) === key(name)) - +(key(a.name) === key(name)))

  /** The regions a piece of text can stand for. `asCode` is whether it stands where codes do: last, or in brackets. */
  function regionsOf({ text, bracket }: { text: string; bracket: boolean }, asCode: boolean): { region: Region; short: boolean; points: number }[] {
    const code = text.replace(/[.\s-]/g, "")
    const upper = code.toUpperCase()
    const written = code === upper || (upper.length > 2 && (/\.$/.test(text) || (upper.length > 3 && !/\s/.test(text)))) || code === "Qc"
    const found: { region: Region; short: boolean; points: number }[] = []
    if (asCode && written)
      for (const [country, codes] of Object.entries(SHORT)) {
        const name = codes[upper]
        if (!name || (/\d/.test(upper) && !bracket)) continue
        // French overseas departments are countries of their own in the lists.
        if (/^[A-Z]{2}$/.test(name)) { if (own.has(name)) found.push({ region: { country: name, code: "", name: english.of(name)!, keys: [], level: 1, parent: -1, lat: 0, lng: 0, km: Infinity }, short: true, points: 4 }); continue }
        for (const region of named(country, name).slice(0, 1)) found.push({ region, short: true, points: country === "IT" ? (bracket ? 1.5 : 0.8) : country === "CH" ? 0.7 : 1 })
      }
    if (/\d/.test(text)) return found
    const { core, countries, marked } = area(text)
    const k = key(core)
    for (const region of new Set([...(byKey.get(key(text)) ?? []), ...(byKey.get(k) ?? [])])) {
      if (countries.length && !countries.includes(region.country)) continue
      found.push({ region, short: false, points: 2 + (countries.length ? 3 : 0) + (marked ? 0.5 : 0) + (region.level === 1 ? 0.5 : 0) })
    }
    for (const country of ["AR", "MX"]) for (const region of ALSO[`${country}:${core}`] ? named(country, ALSO[`${country}:${core}`]).slice(0, 1) : []) found.push({ region, short: false, points: 5 })
    return found
  }

  const inside = (at: { lat: number; lng: number }, r: Reading) =>
    (!r.region || kilometres(at, r.region) <= r.region.km * 1.15 + 20) && (!r.district || kilometres(at, r.district) <= r.district.km + 30)

  /** Every way to read the areas in the search, best first. None if it names none, or a country outside this half. */
  function readings(text: string): Reading[] {
    if (text.length > 200) return []
    const { pieces, hints } = cut(text)
    if (!pieces.length) return []
    let country: string | undefined
    const takeCountry = (code: string) => {
      const [c, part] = code.split(":")
      country = c
      return part
    }
    const parts: Piece[] = []
    const codesSeen = new Set<string>()
    // The country is the last piece, or the last words of it.
    const tail = pieces.at(-1)!
    if (pieces.length > 1) {
      const code = countryOf(tail.text)
      if (code) {
        pieces.pop()
        const part = takeCountry(code)
        if (part) parts.push({ ...tail, text: part })
      }
    }
    if (!country && pieces.length) {
      const last = pieces.at(-1)!
      const words = [...last.text.matchAll(/\S+/gu)]
      for (let i = 1; i < words.length && !country; i++) {
        const code = countryOf(last.text.slice(words[i].index))
        // "New Mexico" and "Little Italy" aren't in Mexico or Italy, but nobody writes a village and "Česko" for anything else.
        if (!code || (pieces.length === 1 && words.length === 2 && /^[\x00-\x7f]+$/.test(last.text))) continue
        last.text = last.text.slice(0, words[i].index).trimEnd()
        last.end = last.start + last.text.length
        const part = takeCountry(code)
        if (part) parts.push({ ...last, text: part })
      }
    }
    if (country && !own.has(country)) return []
    if (!pieces.length) return []

    // "Caledonia ON": a code after a space.
    const last = pieces.at(-1)!
    const code = /^(.*\p{L}.*?)\s+((?:[A-Z]{2,4}|(?:\p{Lu}\p{L}{0,4}\.\s?-?){1,3}|N\.-B\.|P\.E\.I\.))$/u.exec(last.text)
    if (code && regionsOf({ text: code[2], bracket: false }, true).some((r) => r.short)) {
      const at = last.text.lastIndexOf(code[2])
      pieces.splice(-1, 1, { ...last, text: code[1], end: last.start + code[1].length }, { text: code[2], start: last.start + at, end: last.end, bracket: false })
    }

    let kept = pieces.filter((p) => (p.bracket && /^\d[\dAB]\d?$/.test(p.text)) || (/\p{L}/u.test(p.text) && !/\d/.test(p.text)))
    // "San Martín 140, San Eugenio": a name with a number behind it is a street, unless there's nothing else.
    if (kept.some((p) => !p.house)) kept = kept.filter((p) => !p.house)
    if (!kept.length) return []
    const byCountry = new Map<string, { region: Region; piece: Piece; points: number }[]>()
    ;[...parts, ...kept].forEach((piece, i, all) => {
      const alone = i === 0 && all.length > 1 && !parts.length
      if (alone) return
      const late = i >= all.length - 1 || piece.bracket || all.slice(i + 1).every((p) => p.bracket)
      for (const { region, points, short } of regionsOf(piece, late)) {
        if (country && region.country !== country) continue
        // A single name is the forward package's business, unless it's a short form that only we can read.
        if (all.length === 1 && !country && (!short || piece.text.length < 4)) continue
        if (short) codesSeen.add(piece.text)
        const list = byCountry.get(region.country)
        if (list) list.push({ region, piece, points })
        else byCountry.set(region.country, [{ region, piece, points }])
      }
    })
    const words = kept.flatMap((p) => area(p.text).countries)
    const all = new Set([...(country ? [country] : []), ...byCountry.keys(), ...(country ? [] : [...hints].filter((c) => own.has(c)))])
    // Words such as "okr." and "jud." say which country it is even if we don't know the area behind them.
    if (!all.size) for (const w of words) if (own.has(w) && !["CO", "PT", "DE"].includes(w)) all.add(w)
    const list: Reading[] = []
    for (const c of all) {
      const found = byCountry.get(c) ?? []
      // The smallest area is the one that helps most, if the larger ones contain it.
      const best = found.toSorted((a, b) => b.points - a.points)[0]
      const overseas = found.find((f) => !f.region.code)
      const region = overseas ? undefined : found.filter((f) => f.region.level === 2 && (f.piece !== best.piece || f === best)).sort((a, b) => b.points - a.points)[0] ?? best
      const taken = new Set(found.map((f) => f.piece))
      const targets = kept.filter((p) => !taken.has(p) || p === kept[0])
      const reading: Reading = { country: c, region: region?.region, targets, explicit: c === country || hints.has(c) || !!overseas, points: (region?.points ?? overseas?.points ?? 0) + (hints.has(c) ? 3 : 0) + words.filter((w) => w === c).length * 2 }
      for (const piece of targets.slice(1).reverse()) {
        const spot = file.district(key(area(piece.text).core), c)
        if (spot && (!reading.region || kilometres(spot, reading.region) <= reading.region.km * 1.15 + 20)) { reading.district = { ...spot, piece }; reading.points += 1; break }
      }
      list.push(reading)
    }
    return list.sort((a, b) => b.points - a.points).slice(0, 4)
  }

  /** The names a piece can stand for: as written, and without "Col." or "с." in front. */
  const keysOf = (text: string) => [...new Set([key(text), key(place(text)), key(area(text).core)])].filter((k) => k.length > 1)

  function find(r: Reading): Answer[] {
    const out: Answer[] = []
    const region = r.region?.name ?? ""
    r.targets.forEach((piece, i) => {
      if (piece === r.district?.piece) return
      const codes = r.region?.code ? [r.region.code] : r.region ? [] : file.regions.filter((f) => f.country === r.country && f.level === 1).map((f) => f.code)
      for (const k of keysOf(piece.text)) {
        const known = r.region || r.district
        const tries: [Spot | undefined, number][] = [[file.district(k, r.country), known ? SURE.district : SURE.inCountry]]
        if (known) tries.push(...codes.map((c): [Spot | undefined, number] => [file.shared(k, r.country, c), SURE.village]))
        tries.push([file.village(k, r.country), known ? SURE.village : SURE.inCountry])
        for (const [spot, sure] of tries)
          if (spot && inside(spot, r)) return void out.push({ kind: "town", name: piece.text, region, country: r.country, lat: spot.lat, lng: spot.lng, km: spot.km, confidence: i ? sure * 0.6 : sure, start: piece.start, end: piece.end })
      }
    })
    const around = r.district ?? r.region
    if (around) {
      const piece = r.district?.piece ?? r.targets[0]
      out.push({ kind: "region", name: r.district ? r.district.piece.text : r.region!.name, region, country: r.country, lat: around.lat, lng: around.lng, km: around.km, confidence: around.km <= 30 ? SURE.near : SURE.far, start: piece.start, end: piece.end })
    }
    return out
  }

  const same = (a: string, b: string) => {
    const [x, y] = [key(a), key(b)]
    return x === y || (Math.min(x.length, y.length) > 4 && apart(x, y, 2) <= Math.min(x.length, y.length) / 6)
  }
  const bare = (text: string) => { const { core, marked } = area(text); return marked ? core : /^\p{L}{1,4}\.\s/u.test(text) && place(text) !== key(text) ? text.replace(/^\S+\s+/u, "") : text }
  const isNamed = (hit: Hit, piece: Piece) => [piece.text, bare(piece.text), place(piece.text)].some((t) => same(hit.name, t))
  const query = (piece: Piece, r: Reading, wide = false) => [bare(piece.text), ...(r.region?.code && !wide ? [r.region.name] : []), english.of(r.country)!].join(", ")

  const api = {
    /** What the text says and the table knows, best first. Empty if the text names no area in Canada, Latin America or Europe. */
    read(text: string): Answer[] {
      const all = readings(text).flatMap((r) => find(r).map((a) => ({ a, points: r.points })))
      return all.sort((x, y) => +(y.a.kind === "town") - +(x.a.kind === "town") || y.a.confidence - x.a.confidence || y.points - x.points).map(({ a }) => a)
    },
    /** Simpler searches for the forward package: each place with its region and country in English, the first place first. */
    rewrite(text: string): string[] {
      const out = new Set<string>()
      for (const r of readings(text).slice(0, 2)) for (const piece of r.targets.slice(0, 2)) out.add(query(piece, r)), out.add(query(piece, r, true))
      out.delete(text)
      return [...out].slice(0, 5)
    },
    /** Whether an answer lies in the area that the search names. True if it names none. */
    fits(text: string, hit: Hit) {
      const all = readings(text)
      return !all.length || all.some((r) => r.country === hit.country && inside(hit, r))
    },
    /**
     * The best answer to a search, from the forward package's own answer, this table, and what the package says to simpler searches.
     * `ask` is the package's forward(). It's asked nothing if the text names no area of ours, and at most 6 times otherwise.
     */
    settle(text: string, hit: Hit | null, ask: (text: string) => Hit | null): (Hit & { kind: "town" | "region" }) | null {
      const keep = hit && { ...hit, kind: "town" as const }
      const all = readings(text)
      if (!all.length) return keep
      const fits = (h: Hit, r: Reading) => r.country === h.country && inside(h, r)
      // Two letters can be a region of several countries, and the package's answer says which is likelier.
      if (hit) for (const r of all) if (fits(hit, r)) r.points += 2
      all.sort((a, b) => b.points - a.points)
      const [first] = all[0].targets
      const agrees = !!hit && all.some((r) => fits(hit, r))
      if (hit) {
        if (agrees && isNamed(hit, first)) return keep
        // "Miami, Florida" and "Birmingham, AL": the answer is in an area that the text names, only not one of ours.
        const areas = cut(text).pieces.slice(1).map((p) => p.text)
        const words = text.trim().split(/[\s,()]+/)
        if (!own.has(hit.country) || !all[0].explicit) if (areas.some((a) => same(a, hit.region) || same(area(a).core, area(hit.region).core)) || words.slice(1).some((w) => (hit.country === "US" && AMERICAN.has(w)) || (hit.country === "AU" && AUSTRALIAN.has(w)))) return keep
      }
      let maybe: Hit | undefined
      let asked = 0
      const put = (question: string) => (asked++ < 6 ? ask(question) : null)
      for (const r of all.slice(0, 2)) {
        // "Brockton, Toronto ON": the second name is where the first one is, and does as an answer if we don't know the first.
        let anchor: (Hit & { km: number }) | undefined
        for (const piece of r.targets.slice(1, 3)) {
          if (piece === r.district?.piece) break
          const found = put(query(piece, r))
          if (found && fits(found, r) && isNamed(found, piece)) { anchor = { ...found, km: 15 }; break }
        }
        const close = (p: { lat: number; lng: number }) => inside(p, r) && (!anchor || kilometres(p, anchor) <= CHAIN)
        const town = find(r).find((a) => a.kind === "town" && a.start === first.start && close(a))
        if (town) return town
        for (const wide of r.region?.code ? [false, true] : [false]) {
          const found = put(query(first, r, wide))
          if (!found || found.country !== r.country || !close(found)) continue
          if (isNamed(found, first)) return { ...found, kind: "town" }
          if (r === all[0] && found.confidence > 0.5) maybe ??= found
        }
        if (anchor) return { ...anchor, kind: "town" }
      }
      const table = find(all[0])
      const small = table.find((a) => a.km <= 40)
      const inArea = agrees && hit!.confidence > 0.5 ? keep : null
      return small ?? inArea ?? (maybe ? { ...maybe, kind: "town" } : null) ?? (agrees ? keep : null) ?? (all[0].explicit || all[0].points >= 2 ? table[0] : null) ?? keep
    },
  }
  return api
}
