import { readFileSync } from "node:fs"
import { fromCell } from "./grid.ts"
import { type Hearing, hearings } from "./hear.ts"
import { openKernel, toByte } from "./kernel.ts"
import { fold, hasWrittenOut, spell } from "./letters.ts"
import { LetterModel } from "./model.ts"
import { Names } from "./names.ts"
import { likeliest, soundPattern, typoPattern } from "./patterns.ts"
import { home, shortened, wordings } from "./generics.ts"
import { tune } from "./tune.ts"
import { SOUNDS, spoken } from "./sounds.ts"

export type Hit = { lat: number; lng: number; name: string; region: string; country: string; confidence: number }

const countryNames = new Intl.DisplayNames("en", { type: "region" })
const RAD = Math.PI / 180
const CANDIDATES = 40
/** Half of all queries are taken to follow population, and half to be spread evenly over places. */
const CROWD = tune("crowd", 0.9)

/** Shortened names are listed for towns above this population byte, and cost this many nats more than the full name. */
const SHORTENED_FROM = 8 * Math.log2(tune("shortFrom", 10000))
const SHORTENED = tune("short", 2)

const soundCodes = new Uint8Array(128)
for (let i = 1; i < SOUNDS.length; i++) soundCodes[SOUNDS.charCodeAt(i)] = i

function encodeSounds(text: string, into: Uint8Array) {
  let n = 0
  for (let i = 0; i < text.length && n < into.length; i++) {
    const code = soundCodes[text.charCodeAt(i)]
    if (code && code !== into[n - 1]) into[n++] = code
  }
  return n
}

export function open(file = new URL("places.bin", import.meta.url)) {
  const bytes = readFileSync(file)
  const header = new Uint32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + 24))
  const [count, bits, namesLength, regionsLength, readingsLength, cellsLength] = header
  let at = 24
  const section = (length: number) => bytes.subarray(at, (at += length))
  const text = (length: number) => new TextDecoder().decode(section(length))
  const names = text(namesLength).split("\n")
  const regions = text(regionsLength).split("\n").map((line) => {
    const [country, code, name, size] = line.split("\t")
    return { country, code, name, size: +size, hints: new Set([code, name, country, countryNames.of(country) ?? ""].map((s) => fold(s))) }
  })
  const pinyin = new Map(text(readingsLength).split("\n").flatMap((line) => [...line.slice(line.indexOf(" ") + 1)].map((han) => [han, line.slice(0, line.indexOf(" "))] as const)))
  const cells = section(cellsLength)
  const populations = section(count)

  let people = 0
  for (let i = 0; i < count; i++) people += 2 ** (populations[i] / 8)
  /** Nats needed to guess a place of this size without a query. Bytes count from the best case, which leaves the kernel more headroom. */
  const surprise = Float64Array.from({ length: 256 }, (_, p) => -Math.log((CROWD * 2 ** (p / 8)) / people + (1 - CROWD) / count))
  const least = surprise[populations.reduce((a, b) => Math.max(a, b))]

  const lats = new Float32Array(count)
  const lngs = new Float32Array(count)
  const regionOf = new Uint16Array(count)
  // Two spellings per place: node 2i is the name itself, and 2i + 1 is it written out or shortened.
  const written = new Names(2 * count, 2 * namesLength)
  const heard = new Names(2 * count, 2 * namesLength)
  const writtenModel = new LetterModel()
  const heardModel = new LetterModel()
  const buffer = new Uint8Array(64)
  for (let r = 0, i = 0, c = 0; r < regions.length; r++) {
    let cell = 0
    for (const end = i + regions[r].size; i < end; i++) {
      let scale = 1
      let byte: number
      do {
        byte = cells[c++]
        cell += (byte & 127) * scale
        scale *= 128
      } while (byte > 127)
      ;[lats[i], lngs[i]] = fromCell(cell, bits)
      regionOf[i] = r
      const prior = toByte(surprise[populations[i]] - least)
      let length = spell(fold(names[i]), buffer)
      written.add(buffer, length, 2 * i, prior)
      writtenModel.add(buffer, length)
      if (length && hasWrittenOut(names[i])) written.add(buffer, spell(fold(names[i], true), buffer), 2 * i + 1, prior)
      const lower = names[i].toLowerCase()
      length = encodeSounds(spoken(lower, regions[r].country), buffer)
      heard.add(buffer, length, 2 * i, prior)
      heardModel.add(buffer, length)
      const short = populations[i] > SHORTENED_FROM ? shortened(lower) : undefined
      if (short) heard.add(buffer, encodeSounds(spoken(short, regions[r].country), buffer), 2 * i + 1, prior + toByte(SHORTENED))
    }
  }
  // Region r is node r, and its country is node r + regions.length.
  const places = new Names(2 * regions.length, 200000)
  regions.forEach(({ name, country }, r) => {
    places.add(buffer, encodeSounds(spoken(name.toLowerCase(), country), buffer), r, 0)
    places.add(buffer, encodeSounds(spoken((countryNames.of(country) ?? country).toLowerCase(), country), buffer), r + regions.length, 0)
  })
  const kernel = openKernel(written.bytes + heard.bytes + places.bytes)
  for (const index of [written, heard, places]) index.freeze(kernel)

  // Places bucketed by whole degree, for reverse lookups.
  const bucket = (lat: number, lng: number) => Math.floor(lat + 90) * 360 + (((Math.floor(lng + 180) % 360) + 360) % 360)
  const starts = new Uint32Array(180 * 360 + 1)
  for (let i = 0; i < count; i++) starts[bucket(lats[i], lngs[i]) + 1]++
  for (let b = 0; b < starts.length - 1; b++) starts[b + 1] += starts[b]
  const members = new Uint32Array(count)
  const filled = starts.slice()
  for (let i = 0; i < count; i++) members[filled[bucket(lats[i], lngs[i])]++] = i

  const hit = (i: number, confidence: number): Hit => {
    const { country, name } = regions[regionOf[i]]
    return { lat: lats[i], lng: lngs[i], name: names[i], region: name, country, confidence }
  }

  /** The most populous place with exactly this folded name that every hint fits. */
  function find(name: string, hints: string[]): number | undefined {
    const length = spell(name, buffer)
    const entry = length ? written.find(buffer, length) : -1
    if (entry < 0) return
    let best: number | undefined
    for (const node of written.nodes(entry)) {
      const i = node >> 1
      if ((best === undefined || populations[i] > populations[best]) && hints.every((h) => regions[regionOf[i]].hints.has(h))) best = i
    }
    return best
  }

  /** Scores are log odds: how much likelier the query is as a rendering of this name than as a random name-like string. */
  type Guess = { place: number; score: number; via: string; chance: number; cost: number; prior: number; length: number }
  /** What the query says about where the place is, in nats per region. */
  type Leaning = (region: number) => number

  function best(found: [entry: number, cost: number][], index: Names, chance: number, via: string, leaning?: Leaning): Guess[] {
    return found.map(([entry, cost]) => {
      const toll = (node: number) => surprise[populations[node >> 1]] + (index === heard && node & 1 ? SHORTENED : 0)
      let cheapest = Infinity
      for (const node of index.nodes(entry)) cheapest = Math.min(cheapest, toll(node))
      let top: Guess = { place: -1, score: -Infinity, via, chance, cost: 0, prior: 0, length: 0 }
      for (const node of index.nodes(entry)) {
        const place = node >> 1
        const score = chance - least - cost / 8 + cheapest - toll(node) + (leaning?.(regionOf[place]) ?? 0)
        if (score > top.score) top = { place, score, via, chance, prior: toll(node), cost: least + cost / 8 - cheapest, length: 0 }
      }
      return top
    })
  }

  function misspelled(name: string, leaning?: Leaning): Guess[] {
    const codes = buffer.slice(0, spell(name, buffer))
    if (!codes.length) return []
    return best(written.search(kernel, typoPattern(codes), codes.length - 3, codes.length + 3, CANDIDATES), written, writtenModel.cost(codes), "typo", leaning)
  }

  function soundsLike({ heard: query, silent, toll, via }: Hearing, spelling: number, leaning?: Leaning): Guess[] {
    if (!query.length) return []
    const sure = query.filter((q) => !q.optional).length
    const found = heard.search(kernel, soundPattern(query, silent), Math.floor(sure * 0.6), query.length * (silent < 1 ? 2.2 : 1.6) + 2, CANDIDATES)
    return best(found, heard, Math.min(spelling, heardModel.cost(likeliest(query))) - toll - tune("heard", 0), via, leaning)
  }

  const readHan = (han: string) => pinyin.get(han) ?? ""

  /** Regions whose name, or whose country's name, sounds like the hint. */
  function lean(hints: string[]): Leaning | undefined {
    if (!hints.length) return
    const scores = new Float32Array(regions.length)
    for (const hint of hints) {
      const [{ heard: query, silent }] = hearings(split(hint), readHan)
      if (!query.length) continue
      const costs = places.search(kernel, soundPattern(query, silent), 1, 64, 12)
      const chance = heardModel.cost(likeliest(query))
      for (const [entry, cost] of costs) for (const region of places.nodes(entry)) scores[region % regions.length] = Math.max(scores[region % regions.length], Math.min(8, chance - cost / 8 - 4))
    }
    return (region) => scores[region]
  }

  const split = (text: string) => text.toLowerCase().normalize("NFC").split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean)
  /** Searches for the query as given, and again without a word like "city" at its end or "district of" at its start. */
  function guess(query: string): Guess[] {
    const [name, ...hints] = query.split(/[,،、]|\s{2,}/).filter((s) => s.trim())
    if (name === undefined) return []
    const hinted = lean(hints)
    const words = split(name)
    const near = home(query)
    const leaning: Leaning = (region) => (hinted?.(region) ?? 0) + (near?.countries.has(regions[region].country) ? near.nats : 0)
    return wordings(words).flatMap(({ words: kept, toll }) => {
      const folded = fold(kept.join(" "))
      const codes = buffer.slice(0, spell(folded, buffer))
      const spelling = codes.length ? writtenModel.cost(codes) : Infinity
      return [...(codes.length ? misspelled(folded, leaning) : []), ...hearings(kept, readHan).flatMap((hearing) => soundsLike(hearing, spelling, leaning))].map((guess) => ({ ...guess, score: guess.score - toll }))
    })
  }

  return {
    guess,
    hear: (query: string) => hearings(split(query), readHan).map((h) => h.heard.map((x) => (x.sounds.length > 1 ? `[${x.sounds}]` : x.sounds) + x.optional).join("")).join(" / "),
    place: (i: number) => hit(i, 1),
    /** "Paris", "Springfield, IL" or "springfield illinois". */
    forward(query: string): Hit | null {
      const [name, ...hints] = query.split(",").map((s) => fold(s))
      const direct = find(name, hints)
      if (direct !== undefined) return hit(direct, 1)
      const words = name.split(" ")
      for (let k = words.length - 1; k > 0; k--) {
        const i = find(words.slice(0, k).join(" "), [words.slice(k).join(" "), ...hints])
        if (i !== undefined) return hit(i, 0.9)
      }
      const guesses = guess(query)
      if (!guesses.length) return null
      const best = guesses.reduce((a, b) => (b.score > a.score ? b : a))
      return hit(best.place, 0.89 / (1 + Math.exp(-best.score / 4)))
    },

    /** Nearest place to a point. */
    reverse(lat: number, lng: number): Hit | null {
      const shrink = Math.max(Math.cos(lat * RAD), 0.01)
      let best = -1
      let bestSquared = Infinity
      for (let ring = 0; ring <= 180; ring++) {
        // Everything outside the rings searched so far is at least this far away, in degrees of latitude.
        if (best >= 0 && bestSquared <= ((ring - 1) * shrink) ** 2) break
        for (let dy = -ring; dy <= ring; dy++) {
          const row = Math.floor(lat) + dy
          if (row < -90 || row > 89) continue
          for (let dx = -ring; dx <= ring; dx += Math.abs(dy) === ring ? 1 : 2 * ring || 1) {
            const b = bucket(row, Math.floor(lng) + dx)
            for (let m = starts[b]; m < starts[b + 1]; m++) {
              const i = members[m]
              const east = ((((lngs[i] - lng + 540) % 360) + 360) % 360) - 180
              const squared = (lats[i] - lat) ** 2 + (east * shrink) ** 2
              if (squared < bestSquared) [best, bestSquared] = [i, squared]
            }
          }
        }
      }
      return best < 0 ? null : hit(best, 1)
    },
  }
}
