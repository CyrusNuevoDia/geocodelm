import type { Atlas } from "./atlas.ts"
import { openChance } from "./chance.ts"
import type { Model } from "./model.ts"
import { normaliseName, regionText } from "./text.ts"

/** Tokens below this end a word: padding, unknown, space and comma. */
const WORD = 4
const COUNTRY_SHORT: Record<string, string> = {
  US: "usa|us|u s a|u s|america|united states of america", GB: "uk|u k|great britain|britain|england|scotland|wales", AE: "uae|emirates", NL: "holland|the netherlands", KR: "korea|south korea",
  CZ: "czech republic|czechia", TR: "turkey|turkiye", NZ: "nz", ZA: "rsa", CN: "prc", RU: "russian federation", CI: "ivory coast", CD: "dr congo|drc", MM: "burma", VA: "vatican",
}
/** Nats for a slip of the finger (a letter dropped, doubled or swapped), for hitting a key next to the right one, and for anything else. */
const [SLIP, NEIGHBOUR, OTHER] = [3, 5, 8]
const ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"]
const LANGUAGES = ["en", "fr", "de", "es", "it", "pt", "nl", "pl"]
export const FEATURES = 15
/** A run of whole words in the query. */
export type Run = [from: number, to: number]

/**
 * What plain spelling says about each candidate: how much of the query its name explains, how many slips that takes, and
 * whether the rest of the query names its region or country.
 */
export function openEvidence(atlas: Atlas, { spelledOut, starts, tokensOf, runsOfLetters }: Pick<Model, "spelledOut" | "starts" | "tokensOf" | "runsOfLetters">) {
  const { count, regions, regionOf, populations } = atlas
  const namesOf = (i: number) => spelledOut.subarray(starts[i], starts[i + 1])
  const slots = new Int32Array(1 << 19).fill(-1)
  const next = new Int32Array(count).fill(-1)
  const hash = (codes: Uint16Array, from: number, to: number) => {
    let h = 0x811c9dc5
    for (let i = from; i < to; i++) h = Math.imul(h ^ codes[i], 0x01000193)
    return h ^ (h >>> 15)
  }
  /** The slot that holds places with this name, or the empty one where they would go. */
  const slotOf = (codes: Uint16Array, from: number, to: number) => {
    let s = hash(codes, from, to) & (slots.length - 1)
    next: for (; slots[s] >= 0; s = (s + 1) & (slots.length - 1)) {
      const start = starts[slots[s]]
      if (starts[slots[s] + 1] - start !== to - from) continue
      for (let i = from; i < to; i++) if (codes[i] !== spelledOut[start + i - from]) continue next
      break
    }
    return s
  }
  for (let i = 0; i < count; i++) {
    const s = slotOf(spelledOut, starts[i], starts[i + 1])
    next[i] = slots[s]
    slots[s] = i
  }

  // Every way to write a region or its country, as text between spaces.
  const nations = new Map<string, string[]>()
  const spellings = LANGUAGES.map((l) => new Intl.DisplayNames(l, { type: "region" }))
  const hintsOf = regions.map(({ country, code, name }) => {
    let nation = nations.get(country)
    if (!nation) nations.set(country, (nation = [...new Set([country, ...spellings.map((s) => s.of(country)!), ...(COUNTRY_SHORT[country]?.split("|") ?? [])].map(normaliseName))]))
    const own = [normaliseName(name), normaliseName(regionText({ country, region: code, regionName: name }).split(" ")[0])]
    if (/^\p{Lu}{2,3}$/u.test(code)) own.push(normaliseName(code))
    return { nation, own: own.filter(Boolean) }
  })

  const chance = openChance(runsOfLetters)
  // What it costs to type the second token for the first. Tokens 4-29 are a-z.
  const mistyped = new Uint8Array(64 * 64).fill(OTHER)
  for (let a = 0; a < 64; a++) mistyped[a * 65] = 0
  ROWS.forEach((row, y) => [...row].forEach((letter, x) => {
    ROWS.forEach((other, v) => [...other].forEach((near, u) => {
      if (letter !== near && Math.abs(y - v) <= 1 && Math.abs(x + y / 2 - u - v / 2) <= 1) mistyped[(letter.charCodeAt(0) - 93) * 64 + near.charCodeAt(0) - 93] = NEIGHBOUR
    }))
  }))
  const swap = (a: number, b: number) => (a === b ? 0 : a < 64 && b < 64 ? mistyped[a * 64 + b] : OTHER)

  let query = new Uint16Array(0)
  let words: Run[] = []
  const encoded = new Map<string, number[]>()
  const known = (text: string) => encoded.get(text) ?? (encoded.set(text, tokensOf(text)), encoded.get(text)!)
  const above = new Int16Array(80)
  const row = new Int16Array(80)
  const older = new Int16Array(80)
  const FAR = 999

  /** The cheapest way to have typed the name as whole words of the query, and which words those are. */
  function align(name: Uint16Array) {
    const n = query.length
    const began = new Int16Array(80)
    const beganAbove = new Int16Array(80)
    const beganOlder = new Int16Array(80)
    for (let j = 0; j <= n; j++) (above[j] = j === 0 || query[j - 1] < WORD ? 0 : FAR), (beganAbove[j] = j)
    for (let i = 1; i <= name.length; i++) {
      row[0] = i * SLIP
      began[0] = 0
      const a = name[i - 1] < WORD ? 2 : name[i - 1]
      for (let j = 1; j <= n; j++) {
        const b = query[j - 1] < WORD ? 2 : query[j - 1]
        let cost = above[j - 1] + swap(a, b)
        let from = beganAbove[j - 1]
        if (above[j] + SLIP < cost) (cost = above[j] + SLIP), (from = beganAbove[j])
        const extra = row[j - 1] + (j > 1 && query[j - 2] === query[j - 1] ? SLIP : b === 2 ? SLIP : OTHER)
        if (extra < cost) (cost = extra), (from = began[j - 1])
        if (i > 1 && j > 1 && a !== b && a === query[j - 2] && b === name[i - 2] && older[j - 2] + SLIP < cost) (cost = older[j - 2] + SLIP), (from = beganOlder[j - 2])
        row[j] = cost
        began[j] = from
      }
      older.set(above), above.set(row)
      beganOlder.set(beganAbove), beganAbove.set(began)
    }
    let best = { slips: FAR, from: 0, to: 0 }
    for (let j = 1; j <= n; j++) if ((j === n || query[j] < WORD) && (above[j] < best.slips || (above[j] === best.slips && j - beganAbove[j] > best.to - best.from))) best = { slips: above[j], from: beganAbove[j], to: j }
    return best
  }

  /** Marks where `hint` appears as whole words outside the name, and returns how many letters that covers. */
  function cover(hint: number[], marks: Uint8Array) {
    let covered = 0
    for (const [from] of words) {
      const to = from + hint.length
      if (to > query.length || (to < query.length && query[to] >= WORD)) continue
      let i = 0
      while (i < hint.length && !marks[from + i] && query[from + i] === hint[i]) i++
      if (i < hint.length) continue
      marks.fill(1, from, to)
      covered += hint.length
    }
    return covered
  }

  return {
    load(tokens: ArrayLike<number>) {
      query = Uint16Array.from(tokens)
      words = []
      for (let i = 0; i < query.length; i++) if (query[i] >= WORD && (i === 0 || query[i - 1] < WORD)) words.push([i, i])
      for (const word of words) while (word[1] < query.length && query[word[1]] >= WORD) word[1]++
    },
    /** Places spelled exactly like some run of the query's words, the most populous few for each run. */
    spans(limit: number) {
      const plain = query.map((t) => (t === 3 ? 2 : t))
      const found: number[] = []
      for (let a = 0; a < words.length; a++)
        for (let b = a; b < Math.min(words.length, a + 6); b++) {
          if (words[b][1] - words[a][0] < 2) continue
          const owners: number[] = []
          for (let i = slots[slotOf(plain, words[a][0], words[b][1])]; i >= 0; i = next[i]) owners.push(i)
          const hinted = a > 0 || b < words.length - 1
          const mentioned = hinted && owners.length > limit ? owners.filter((i) => this.mentions(i, words[a][0], words[b][1])) : []
          for (const list of [owners, mentioned]) found.push(...list.sort((x, y) => populations[y] - populations[x]).slice(0, limit))
        }
      return [...new Set(found)]
    },
    /** Whether the query names this place's region or country outside the given run. */
    mentions(place: number, from: number, to: number) {
      const marks = new Uint8Array(query.length + 1).fill(1, from, to)
      const { own, nation } = hintsOf[regionOf[place]]
      return [...own, ...nation].some((h) => cover(known(h), marks) > 0)
    },
    /** Every run of up to `longest` words except the whole query. */
    runs(longest: number): Run[] {
      const out: Run[] = []
      for (let a = 0; a < words.length; a++)
        for (let b = a; b < Math.min(words.length, a + longest); b++)
          if (words[b][1] - words[a][0] > 2 && b - a + 1 < words.length) out.push([words[a][0], words[b][1]])
      return out
    },
    /** One row of FEATURES numbers per candidate. `runs` says where the query spells another name of a candidate, and `spelled` lists those it spells as a whole. */
    describe(places: number[], runs: Map<number, Run>, spelled: Set<number>) {
      const letters = query.reduce((sum, t) => sum + +(t >= WORD), 0)
      const rows = places.map((place) => {
        const name = namesOf(place)
        let { slips, from, to } = align(name)
        const run = runs.get(place)
        if (run && slips > name.length / 2) [from, to] = run
        const marks = new Uint8Array(query.length + 1).fill(1, from, to)
        const { own, nation } = hintsOf[regionOf[place]]
        let inRegion = 0
        for (const h of own) inRegion ||= cover(known(h), marks)
        let inNation = 0
        for (const h of nation) inNation ||= cover(known(h), marks)
        let left = 0
        for (let i = 0; i < query.length; i++) left += +(!marks[i] && query[i] >= WORD)
        return { place, slips, from, to, size: name.length, whole: from === 0 && to === query.length, last: to === query.length, first: from === 0, inRegion: +(inRegion > 0), inNation: +(inNation > 0), left, exact: (slips === 0 && left === 0) || spelled.has(place), luck: chance(query, from, to) }
      })
      // Among places that explain the whole query exactly, the largest is what people mean.
      const largest = rows.reduce((a, r) => (r.exact ? Math.max(a, populations[r.place]) : a), -1)
      return rows.map((r) => [
        Math.min(r.slips, 24) / 12, Math.min(3, r.slips / r.size) / 2, +(r.slips === 0), +r.whole, +(r.first && !r.whole), +(r.last && !r.whole), r.inRegion, r.inNation,
        Math.min(1, r.left / Math.max(1, letters)), +(r.left === 0), +(r.exact && populations[r.place] === largest), Math.min(r.size, 20) / 20,
        Math.max(-2, Math.min(4, (r.luck - r.slips) / 10)), Math.min(5, r.luck / 10), r.luck / Math.max(1, r.to - r.from) / 2,
      ])
    },
  }
}
export type Evidence = ReturnType<typeof openEvidence>
