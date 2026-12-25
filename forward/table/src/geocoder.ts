import { Forms, type Pool, toByte } from "./forms.ts"
import { fromCell, sizeOf } from "./grid.ts"
import { openKernel } from "./kernel.ts"
import { LetterModel } from "./model.ts"
import { openSounds, parseReadings } from "./sounds.ts"
import { abbreviate, isForeign, readNames, romanise } from "./text.ts"
import { FILLER, indexHints, isStreetEnd, LINK, openHints, STREET } from "./words.ts"
import { weights as W } from "./weights.ts"

export type Hit = { lat: number; lng: number; name: string; region: string; country: string; confidence: number }
export type Files = Record<string, ArrayBuffer | WebAssembly.Module>

const LONGEST_SPAN = 6
const ANYWHERE = -1
type Token = { text: string; key: string; broken: boolean; upper: boolean }
type Guess = { place: number; cost: number; match: number; rest: number; from: number; to: number }

/** Splits a query into words. `broken` marks a comma, slash, bracket or the like before the word. */
function tokenise(query: string, key: (word: string) => string): Token[] {
  const text = query
    .normalize("NFKC")
    // U.S.A. and S.C. are one word each.
    .replace(/(?<!\p{L})(?:\p{L}\.){2,}(?:\p{L}(?!\p{L}))?/gu, (letters) => letters.replaceAll(".", "") + " ")
    // "laurent75011" is a name and a postcode.
    .replace(/(\p{L})(\p{N}{4,})/gu, "$1 $2")
    .replace(/(\p{N}{4,})(\p{L})/gu, "$1 $2")
  const tokens: Token[] = []
  let end = 0
  for (const match of text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
    const between = text.slice(end, match.index)
    end = match.index + match[0].length
    const folded = key(match[0])
    if (folded) tokens.push({ text: match[0], key: folded, broken: tokens.length > 0 && /[,;|/()\t\n،、。·]|\s[-–—]+\s/.test(between), upper: /^\p{Lu}+$/u.test(match[0]) })
  }
  return tokens.slice(0, 24)
}

/** Coordinates, stored as gaps along a curve through each region, seven bits a byte. */
function readCells(cells: Uint8Array, sizes: number[], bits: number, count: number) {
  const [lats, lngs, regionOf] = [new Float32Array(count), new Float32Array(count), new Uint16Array(count)]
  for (let r = 0, i = 0, c = 0; r < sizes.length; r++) {
    let cell = 0
    for (const end = i + sizes[r]; i < end; i++) {
      let scale = 1
      let byte: number
      do {
        byte = cells[c++]
        cell += (byte & 127) * scale
        scale *= 128
      } while (byte > 127)
      const at = fromCell(cell, bits)
      lats[i] = at[0]
      lngs[i] = at[1]
      regionOf[i] = r
    }
  }
  return { lats, lngs, regionOf }
}

/** Every spelling of every name, for the indexes to be made from. */
function readPool(names: Uint8Array, count: number, model: LetterModel): Pool {
  const most = Math.ceil(count * 1.4)
  const pool = { codes: new Uint8Array(Math.ceil(names.length * 1.5)), starts: new Uint32Array(most + 1), places: new Uint32Array(most), tolls: new Uint8Array(most), count: 0 }
  const toll = { plain: 0, "written out": 0, abbreviated: 1, "without city": toByte(W.shortened) }
  let used = 0
  readNames(names, (codes, length, place, kind) => {
    length = Math.min(length, 64)
    for (let i = 0; i < length; i++) pool.codes[used++] = codes[i]
    pool.places[pool.count] = place
    pool.tolls[pool.count] = toll[kind]
    pool.starts[++pool.count] = used
    if (kind === "plain") model.add(codes, length)
  })
  return pool
}

/** Kept apart from `create`, whose functions would otherwise hold on to every file for as long as they live. */
const reader = (files: Files) => {
  const bytes = (name: string) => new Uint8Array(files[name] as ArrayBuffer)
  return { bytes, text: (name: string) => new TextDecoder().decode(bytes(name)) }
}

export async function create(files: Files) {
  const { bytes, text } = reader(files)
  const wasm = files["kernel.wasm"]
  const instance = await WebAssembly.instantiate(wasm as WebAssembly.Module).then((made: any) => (made.instance ?? made) as WebAssembly.Instance)
  const kernel = openKernel(instance)

  const packed = bytes("places.bin")
  const [count, bits, step, regionsLength, cellsLength] = new Uint32Array(packed.slice(0, 20).buffer)
  const regions = new TextDecoder().decode(packed.subarray(20, 20 + regionsLength)).split("\n").map((line) => {
    const [country, code, name, size] = line.split("\t")
    return { country, code, name, size: +size }
  })
  const cells = packed.subarray(20 + regionsLength, 20 + regionsLength + cellsLength)
  const sizes = packed.subarray(20 + regionsLength + cellsLength)
  const nameBytes = bytes("names.txt")
  const nameStarts = new Uint32Array(count + 1)
  for (let at = nameBytes.indexOf(10), i = 1; at >= 0; at = nameBytes.indexOf(10, at + 1)) nameStarts[i++] = at + 1
  nameStarts[count] = nameBytes.length + 1
  const [rules, chineseLines, japaneseLines] = text("sounds.txt").split("\n\n\n")
  const chinese = parseReadings(chineseLines)
  const readHan = (han: string) => chinese.get(han) ?? ""

  const { lats, lngs, regionOf } = readCells(cells, regions.map((r) => r.size), bits, count)
  const powers = Float32Array.from({ length: 256 }, (_, size) => sizeOf(size, step))
  const populations = new Float32Array(count)
  for (let i = 0; i < count; i++) populations[i] = powers[sizes[i]]
  let people = 0
  for (let i = 0; i < count; i++) people += populations[i]
  /** Nats needed to guess a place without a query: some queries follow population and the rest are spread evenly. */
  const bySize = powers.map((p) => -Math.log((W.crowd * p) / people + (1 - W.crowd) / count))
  const least = bySize[sizes.reduce((a, b) => Math.max(a, b))]
  const surprise = new Float32Array(count)
  const priors = new Uint8Array(count)
  for (let i = 0; i < count; i++) {
    surprise[i] = bySize[sizes[i]]
    priors[i] = toByte(surprise[i] - least)
  }

  const model = new LetterModel()
  const pool = readPool(nameBytes, count, model)
  const forms = new Forms(kernel, pool, bytes("aliases.txt"), priors, toByte(W.alias))
  const sounds = openSounds(kernel, rules, chinese, parseReadings(japaneseLines), pool, populations, W.soundPrior)

  const countries = [...new Set(regions.map((r) => r.country))]
  const countryOf = Uint16Array.from(regions, (r) => regions.length + countries.indexOf(r.country))
  const hints = openHints(regions, countries, readHan)
  const similarHints = indexHints(hints, kernel)
  /** The biggest place in each region, and then in each country. */
  const chief = new Int32Array(regions.length + countries.length).fill(-1)
  for (let i = 0; i < count; i++)
    for (const area of [regionOf[i], countryOf[regionOf[i]]]) if (chief[area] < 0 || populations[i] > populations[chief[area]]) chief[area] = i

  function forward(query: string): Hit | null {
    const tokens = tokenise(query, (word) => romanise(word, readHan))
    const n = tokens.length
    if (!n) return null
    const latin = !isForeign(query)
    /** Extra cost of a stored spelling whose script isn't the query's. */
    const crossed = (position: number) => (forms.isForeign(position) === latin ? W.otherScript : 0)
    const keyOf = (from: number, to: number) => {
      let key = tokens[from].key
      for (let k = from + 1; k < to; k++) key += " " + tokens[k].key
      return key
    }

    // What each word costs if it isn't part of the place, and what it costs to start a place name there.
    const isNumber = tokens.map(({ key }) => /^\d+$/.test(key))
    const inStreet = new Array<number>(n).fill(0)
    for (let i = 0; i < n; i++) {
      if (!STREET.has(tokens[i].key)) continue
      let content = 0
      for (let k = i + 1; k < n && !isNumber[k] && !tokens[k].broken; k++) {
        inStreet[k] = Math.max(inStreet[k], content ? 1 : 2)
        if (!LINK.has(tokens[k].key)) content++
      }
    }
    for (let i = 0, start = 0; i < n; i++) {
      if (tokens[i].broken) start = i
      if (isNumber[start] && i > start + 1 && isStreetEnd(tokens[i].key)) for (let k = start + 1; k <= i; k++) inStreet[k] = 2
    }
    const spelling = tokens.map(({ key }) => model.cost(key.split("").map((c) => (c < "a" ? 28 : c.charCodeAt(0) - 96))))
    const listed = tokens.some((t) => t.broken)
    const alone = tokens.map(({ key }, i) => {
      if (isNumber[i]) return W.number
      if (STREET.has(key) && (n > 1)) return Math.min(spelling[i], W.street)
      if (FILLER.has(key)) return W.filler
      if (LINK.has(key)) return Math.min(spelling[i], W.link)
      return Math.min(spelling[i], inStreet[i] ? W.streetWord : W.unknown + (listed ? W.listed : 0))
    })
    const opening = inStreet.map((level) => (level === 2 ? W.streetName : level ? W.streetLater : 0))

    // "Rue" makes France likelier than Arizona.
    const streetIn = n > 1 ? tokens.map(({ key }) => STREET.get(key)).find(Boolean) : undefined

    // Every run of words that names a region or country.
    const mentions: { from: number; to: number; means: Set<number>; cost: number }[] = []
    const mentioned = new Array<boolean>(n).fill(false)
    for (let from = 0; from < n; from++)
      for (let to = Math.min(n, from + LONGEST_SPAN); to > from; to--) {
        const key = keyOf(from, to)
        const means = hints.get(key) ?? hints.get(abbreviate(key))
        if (!means) continue
        const code = key.length < 4
        mentions.push({ from, to, means, cost: code ? (tokens[from].upper || tokens[from].broken ? W.code : W.vagueCode) : W.mention })
        if (!code) mentioned.fill(true, from, to)
      }
    for (let from = 0; from < n; from++)
      for (let to = Math.min(n, from + 3); to > from; to--) {
        if (mentioned[from] || mentioned[to - 1] || isNumber[from]) continue
        const key = keyOf(from, to)
        if (key.length < 5 || forms.find(key).length) continue
        for (const { means, nats } of similarHints(key, W.slips)) if (nats < key.length * W.hintSlack) mentions.push({ from, to, means, cost: W.mention + nats })
      }
    mentions.sort((a, b) => a.to - b.to)

    // The least cost of explaining the words before and after each point, if the answer is in a given region.
    const around = new Map<number, { before: Float64Array; after: Float64Array }>()
    function explain(region: number) {
      let known = around.get(region)
      if (known) return known
      const country = countryOf[region]
      const fits = region === ANYWHERE ? mentions : mentions.filter(({ means }) => means.has(region) || means.has(country))
      const before = new Float64Array(n + 1)
      const after = new Float64Array(n + 1)
      for (let k = 1; k <= n; k++) {
        before[k] = before[k - 1] + alone[k - 1]
        for (const m of fits) if (m.to === k) before[k] = Math.min(before[k], before[m.from] + m.cost)
      }
      for (let k = n - 1; k >= 0; k--) {
        after[k] = after[k + 1] + alone[k]
        for (const m of fits) if (m.from === k) after[k] = Math.min(after[k], after[m.to] + m.cost)
      }
      around.set(region, (known = { before, after }))
      return known
    }

    let best: Guess = { place: -1, cost: Infinity, match: 0, rest: Infinity, from: 0, to: 0 }
    /** The least cost of an answer somewhere else. */
    let rival = Infinity
    const consider = (place: number, match: number, from: number, to: number) => {
      const { before, after } = explain(regionOf[place])
      const rest = before[from] + after[to]
      const abroad = streetIn && !streetIn.has(regions[regionOf[place]].country) ? W.abroad : 0
      const cost = surprise[place] + match + opening[from] + rest + abroad
      if (cost >= best.cost && cost >= rival) return
      const near = best.place >= 0 && Math.abs(lats[place] - lats[best.place]) < 0.3 && Math.abs(lngs[place] - lngs[best.place]) < 0.4
      if (cost < best.cost) {
        if (!near) rival = best.cost
        best = { place, cost, match, rest, from, to }
      } else if (!near) rival = cost
    }

    for (let from = 0; from < n; from++) {
      let breaks = 0
      for (let to = from + 1; to <= Math.min(n, from + LONGEST_SPAN); to++) {
        if (to > from + 1 && tokens[to - 1].broken) breaks++
        const key = keyOf(from, to)
        if (/^\d*$/.test(key)) continue
        let toll = breaks * W.crossing + (latin && key.length < 4 ? (4 - key.length) * W.brief : 0)
        const exact = forms.find(key)
        const short = abbreviate(key)
        // "Saint Louis" is as much St. Louis as Saint-Louis, so look for both.
        const entries = short === key ? exact : [...exact, ...forms.find(short)]
        if (!entries.length && to > from + 1) {
          entries.push(...forms.find(key.replaceAll(" ", "")))
          toll += W.joined
        }
        for (const position of entries) consider(forms.owner(position), toll + forms.toll(position) + crossed(position), from, to)
      }
    }

    // A region or country on its own stands for its biggest place.
    for (const { from, to, means, cost } of mentions) if (from === 0 && to === n) for (const area of means) consider(chief[area], W.area + cost, from, to)

    if (best.rest > W.settled) {
      // Runs of words that could be a misspelt or foreign name.
      const runs: [from: number, to: number][] = []
      const isContent = (k: number) => !isNumber[k] && !mentioned[k] && !(FILLER.has(tokens[k].key) && n > 1)
      for (let from = 0; from < n; ) {
        if (!isContent(from)) { from++; continue }
        let to = from + 1
        while (to < n && isContent(to) && !tokens[to].broken) to++
        if (inStreet.slice(from, to).some(Boolean) || to - from > 4) {
          for (let k = Math.max(from, to - 3); k < to; k++) if (inStreet[k] < 2 && !LINK.has(tokens[k].key)) runs.push([k, to])
        } else runs.push([from, to])
        from = to
      }
      if (!runs.length && !inStreet.some(Boolean)) runs.push([0, n])
      for (const [from, to] of runs.slice(0, 4)) {
        const key = keyOf(from, to)
        const { before, after } = explain(ANYWHERE)
        const par = tokens.slice(from, to).reduce((sum, _, k) => sum + spelling[from + k], 0)
        const room = () => best.cost - before[from] - after[to]
        for (const [position, slips] of forms.search(key, W.slips, mentions.length ? 300 : 40, Math.min(par + W.hopeless, room()) - W.misspelt - least))
          consider(forms.owner(position), W.misspelt + slips + forms.toll(position) * W.aliasSlips + crossed(position), from, to)
        if (inStreet[from]) continue
        const original = tokens.slice(from, to).map((t) => t.text).join(" ")
        for (const { place, cost } of sounds(original, Math.min(latin ? par * W.familiar : 60, room() - W.foreign) / W.bit)) consider(place, cost * W.bit + W.foreign - surprise[place], from, to)
      }
    }
    if (best.place < 0) return null
    const { country, name } = regions[regionOf[best.place]]
    const hit = { lat: lats[best.place], lng: lngs[best.place], name: new TextDecoder().decode(nameBytes.subarray(nameStarts[best.place], nameStarts[best.place + 1] - 1)), region: name, country, confidence: 0 }
    const exact = best.match < W.exact && best.rest < W.settled
    let familiar = 0
    let letters = 0
    for (let k = best.from; k < best.to; k++) {
      familiar += spelling[k]
      letters += tokens[k].key.length
    }
    const margin = Math.min(20, rival - best.cost)
    if (W.explain) Object.assign(hit, { why: { exact, latin, familiar, letters, margin, match: best.match, surprise: surprise[best.place], rest: best.rest } })
    // How likely it is that this is what the words mean, fitted on made-up names, slips and unseen aliases (lab/confidence.py).
    const [base, perFamiliar, perLetter, perMargin, perMatch, perSurprise, perRest] = W.confidence
    let odds = base + perFamiliar * familiar + perLetter * letters + perMargin * margin + perMatch * best.match + perSurprise * surprise[best.place] + perRest * best.rest
    // A spelling on record needs no such proof, and made-up names in other scripts are not a worry.
    if (exact) odds = Math.max(odds, 3) + 3
    else if (!latin) odds += 3
    hit.confidence = 1 / (1 + Math.exp(-odds))
    return hit
  }
  return { forward }
}
