import { features, namesIn, openKnown, words, type Word } from "./text.ts"

export type Route = { country: string; probability: number }
export type RouteInspection = {
  /** Continuous probability in [0, 1] that the input names no place (softmax class 0). */
  nothing: number
  /** Ranked candidate countries (probabilities normalized over 1 - nothing), always populated when input has words. */
  routes: Route[]
  /** Default bar and barGiven thresholds stored in router.bin header. */
  bar: number
  barGiven: number
}
/** What a caller may know besides the text: the country itself, or a point near the place. */
export type Given = { country?: string; near?: { lat: number; lng: number } }
export type Router = {
  /** The no-place probability and ranked countries before applying either threshold. */
  inspect(text: string, limit?: number, given?: Given): RouteInspection
  /** The countries a search may be about, best first. Empty for what isn't a place. */
  route(text: string, limit?: number, given?: Given): Route[]
  /** The network's own score for each country, for the builder. Place 0 is "no place". */
  read(text: string): Float64Array
  /** What the stored names in a search add to their countries' scores, before the tuned weights, for the fitter. */
  raises(text: string): Raise[]
}
/** `where` the name stands: 0 it's the whole search, 1 at its end, 2 elsewhere. */
export type Raise = { country: number; boost: number; where: number }

export const ROUTER_BARS = [0.02, 0.1, 0.2, 0.5, 0.8] as const
/** Fraction of the five thresholds passed. Compares the decimal bars directly, without a Float32 header round trip. */
export function passesFromNothing(nothing: number, hasWords = true): number {
  if (!hasWords) return 0
  let passed = 0
  for (const bar of ROUTER_BARS) if (nothing <= bar) passed++
  return passed / ROUTER_BARS.length
}

const SURE = Math.log(49) // a stored name alone gives its countries 98% together
const MOST = 14 // no name raises a country by more than this

/**
 * Two parts. A small network reads the hashed letters and words of a search, and is told which countries have its postcode. The names are those
 * it gets wrong by itself: each raises its countries by what the network lacks to be sure of them when it reads that name alone.
 *
 * router.bin, little endian:
 *   u32 version, bits, dim, hidden, levels, countries, 0, 0
 *   f32 tuned weights (8), then per country 2 letters, then i16 south, west, north, east * 100
 *   f32 how much each number of a feature adds to the feature's weight (dim), scales of the first and the last layer (hidden each),
 *   shifts of the first (hidden) and the last (countries + 1)
 *   i8 first layer (hidden * dim), i8 last layer (hidden * (countries + 1)), u4 table (2^bits * dim), then the lists, which build/known.ts describes
 */
export function openRouter(bytes: ArrayBuffer): Router {
  const [version, bits, dim, hidden, levels, countries] = new Uint32Array(bytes, 0, 8)
  if (version !== 3) throw Error("not a router file")
  let at = 32
  const floats = (n: number) => new Float32Array(bytes, at, ((at += n * 4), n))
  const small = (n: number) => new Uint8Array(bytes, at, ((at += n), n))
  const signed = (n: number) => new Int8Array(bytes, at, ((at += n), n))
  const [temperature, whole, end, inside, bar, barGiven, nearKm, nearWeight] = floats(8)
  const codes = Array.from({ length: countries }, () => String.fromCharCode(...small(2)))
  const boxes = new Int16Array(bytes, at, countries * 4)
  at += countries * 8
  const say = floats(dim), firstScale = floats(hidden), lastScale = floats(hidden)
  const firstShift = floats(hidden), lastShift = floats(countries + 1)
  const first = signed(hidden * dim), last = signed(hidden * (countries + 1))
  const table = small((2 ** bits * dim) / 2)
  const known = openKnown(new Uint8Array(bytes, at))
  const shift = 32 - bits

  function read(text: string, list = words(text)) {
    const sum = new Float64Array(dim), one = new Int8Array(dim)
    let squares = 0
    for (const f of features(text, known, list)) {
      const row = (f >>> shift) * dim
      let says = 0
      for (let d = 0; d < dim; d++) {
        one[d] = ((table[(row + d) >> 1] >> (((row + d) & 1) * 4)) & 15) - levels
        says += one[d] * say[d]
      }
      const weight = Math.exp(Math.min(4, Math.max(-4, says)))
      squares += weight * weight
      for (let d = 0; d < dim; d++) sum[d] += weight * one[d]
    }
    const scores = Float64Array.from(lastShift)
    const root = Math.sqrt(Math.max(0.01, squares))
    for (let h = 0; h < hidden; h++) {
      let x = 0
      for (let d = 0; d < dim; d++) x += first[h * dim + d] * sum[d]
      x = (x * firstScale[h]) / root + firstShift[h]
      if (x <= 0) continue
      x *= lastScale[h]
      for (let c = 0; c <= countries; c++) scores[c] += x * last[h * (countries + 1) + c]
    }
    return scores
  }

  function raises(list: Word[]) {
    const out: Raise[] = []
    for (const { name, found, where } of namesIn(list, known.names)) {
      const chances = softmax(read(name), 1)
      const rest = Math.max(0.01, 1 - found.reduce((sum, f) => sum + chances[f.country + 1], 0))
      for (const { country, share } of found) {
        const boost = Math.min(MOST, SURE + Math.log(rest / Math.max(1e-9, chances[country + 1])) - (share / 2) * Math.LN2)
        if (boost > 0) out.push({ country, boost, where })
      }
    }
    return out
  }

  /** How far a point lies from the box that holds nearly all of a country's towns. */
  function kmFrom({ lat, lng }: { lat: number; lng: number }, country: number) {
    const [south, west, north, east] = boxes.subarray(country * 4, country * 4 + 4)
    const y = Math.max(south / 100 - lat, 0, lat - north / 100)
    const across = (x: number) => Math.max(west / 100 - x, 0, x - east / 100)
    return 111 * Math.hypot(y, Math.min(across(lng), across(lng + 360), across(lng - 360)) * Math.cos((lat * Math.PI) / 180))
  }

  function inspect(text: string, limit = 3, given: Given = {}): RouteInspection {
    const list = words(text)
    if (!list.length) return { nothing: 1, routes: [], bar, barGiven }
    const scores = read(text, list)
    for (const { country, boost, where } of raises(list)) scores[country + 1] += boost * [whole, end, inside][where]
    if (given.near) for (let c = 0; c < countries; c++) scores[c + 1] += nearWeight * Math.exp(-kmFrom(given.near, c) / nearKm)
    const [nothing, ...chances] = softmax(scores, temperature)
    const place = Math.max(1e-12, 1 - nothing)
    const routes = given.country
      ? [{ country: given.country.toUpperCase(), probability: 1 }]
      : codes.map((country, c) => ({ country, probability: chances[c] / place })).sort((a, b) => b.probability - a.probability).slice(0, limit)
    return { nothing, routes, bar, barGiven }
  }

  return {
    read,
    raises: (text) => raises(words(text)),
    inspect,
    route(text, limit = 3, given = {}) {
      const { nothing, routes } = inspect(text, limit, given)
      if (!routes.length || nothing > (given.country ? barGiven : bar)) return []
      return routes
    },
  }
}

function softmax(scores: Float64Array, temperature: number) {
  const top = Math.max(...scores)
  const powers = scores.map((s) => Math.exp((s - top) * temperature))
  const total = powers.reduce((a, b) => a + b, 0)
  return powers.map((p) => p / total)
}
