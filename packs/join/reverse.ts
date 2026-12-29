import { timezoneOf } from "./timezone.ts"

export type NearbyLandmark = {
  name: string
  kind: "sight" | "stop" | "nature" | "town" | "area"
  lat: number
  lng: number
  distanceKm: number
}

export type ReverseOptions = {
  /** BCP-47 language tag for the country name. Defaults to English. */
  language?: string
  /** Use already-loaded sights, load them on demand, or omit landmarks (default). */
  landmarks?: "none" | "loaded" | "load"
  /** Search radius in meters. Defaults to 2000. */
  radiusMeters?: number
  /** Maximum number of landmarks. Defaults to 3. */
  landmarkLimit?: number
  /** Cancels this caller's wait while the shared map keeps loading. */
  signal?: AbortSignal
}

export type Nearby = {
  name: string
  formatted: string
  region: string | null
  country: string
  timezone: string | null
  lat: number
  lng: number
  match: "inside" | "near" | "region"
  /** Great-circle distance to the centre in km, or null for regions and missing centres. */
  distanceKm: number | null
  landmarks?: NearbyLandmark[]
}

type Point = { lat: number; lng: number }
type Columns = { lats: ArrayLike<number>; lngs: ArrayLike<number> }
type Interleaved = Float64Array | Float32Array
type Hit = Point & { name: string; region: string; country: string; match: Nearby["match"] }
type ReverseMap = {
  reverse(lat: number, lng: number): Hit | null
  reverseBatch(lats: ArrayLike<number>, lngs?: ArrayLike<number>, shareInside?: boolean): (Hit | null)[]
}
type Hooks = {
  landmarks?: (country: string, lat: number, lng: number, opts: { mode: "loaded" | "load"; radiusMeters: number; limit: number }) => Promise<NearbyLandmark[] | undefined>
}

const languages = new Map<string, Intl.DisplayNames | null>()
function countryName(code: string, language = "en") {
  try {
    if (!languages.has(language)) {
      if (languages.size >= 32) languages.clear()
      const supported = Intl.DisplayNames?.supportedLocalesOf(language).length
      languages.set(language, supported ? new Intl.DisplayNames(language, { type: "region", fallback: "none" }) : null)
    }
    return languages.get(language)?.of(code) ?? code
  } catch {
    return code
  }
}

function formatter(language: string) {
  const countries = new Map<string, string>()
  const names = new Map<string, string>()
  let lastCountry: string, lastRegion: string, lastName: string
  let formatted = ""
  return (hit: Hit) => {
    const { country, region, name } = hit
    if (lastCountry === country && lastRegion === region && lastName === name) return formatted
    lastCountry = country
    lastRegion = region
    lastName = name
    const key = country + "\0" + region + "\0" + name
    const known = names.get(key)
    if (known !== undefined) {
      formatted = known
      return formatted
    }
    let land = countries.get(country)
    if (land === undefined) {
      land = countryName(country, language)
      countries.set(country, land)
    }
    formatted = [name, region !== name && region, land.toLowerCase() !== name.toLowerCase() && land].filter(Boolean).join(", ")
    if (names.size >= 4096) names.clear()
    names.set(key, formatted)
    return formatted
  }
}

const round = (x: number) => Math.round(x * 1e4) / 1e4
const radians = Math.PI / 180
function distance(lat: number, lng: number, hit: Hit) {
  const dy = Math.sin(((hit.lat - lat) * radians) / 2)
  const dx = Math.sin(((hit.lng - lng) * radians) / 2)
  const a = dy * dy + Math.cos(lat * radians) * Math.cos(hit.lat * radians) * dx * dx
  return Math.round(100 * 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)))) / 100
}

function validate(lat: number, lng: number) {
  if (!(typeof lat === "number" && Math.abs(lat) <= 90 && typeof lng === "number" && Math.abs(lng) <= 180))
    throw new TypeError(`reverseGeocode takes a latitude and a longitude in degrees, got ${String(lat)}, ${String(lng)}`)
}

function coordinates(points: readonly Point[] | Columns | Interleaved) {
  if (points instanceof Float64Array || points instanceof Float32Array) {
    if (points.length % 2) throw new TypeError("Expected interleaved latitude/longitude pairs")
    for (let i = 0; i < points.length; i += 2) validate(points[i], points[i + 1])
    return { lats: points, lngs: undefined, length: points.length / 2 }
  }
  if ("lats" in points) {
    const { lats, lngs } = points
    if (!lats || !lngs || !Number.isSafeInteger(lats.length) || lats.length < 0 || lats.length !== lngs.length)
      throw new TypeError("Expected equal numbers of latitudes and longitudes")
    for (let i = 0; i < lats.length; i++) validate(lats[i], lngs[i])
    return { lats, lngs, length: lats.length }
  }
  if (!Array.isArray(points)) throw new TypeError("Expected points or coordinate columns")
  const lats = new Float64Array(points.length)
  const lngs = new Float64Array(points.length)
  for (let i = 0; i < points.length; i++) {
    const { lat, lng } = points[i]
    validate(lat, lng)
    lats[i] = lat
    lngs[i] = lng
  }
  return { lats, lngs, length: points.length }
}

const abortError = () => new DOMException("Reverse geocoding aborted", "AbortError")
function check(signal?: AbortSignal) {
  if (signal?.aborted) throw abortError()
}

function wait<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(abortError())
    signal.addEventListener("abort", abort, { once: true })
    if (signal.aborted) abort()
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort))
  })
}

export function connectReverse(open: () => Promise<ReverseMap>, hooks?: Hooks) {
  let loading: Promise<ReverseMap> | undefined
  function load(signal?: AbortSignal) {
    check(signal)
    loading ??= open().catch((error) => {
      loading = undefined
      throw error
    })
    return wait(loading, signal)
  }

  async function preload({ signal }: ReverseOptions = {}): Promise<void> {
    await load(signal)
  }

  let locale: string | undefined
  let format: ReturnType<typeof formatter>
  function formatFor(language = "en") {
    if (locale !== language) {
      locale = language
      format = formatter(language)
    }
    return format
  }

  function nearby(hit: Hit, lat: number, lng: number, format: ReturnType<typeof formatter>): Nearby {
    const { name, region, country, match } = hit
    // Missing centres are stored at 0,0 or the South Pole.
    const lost = (!hit.lat && !hit.lng) || hit.lat <= -90
    return {
      name,
      formatted: format(hit),
      region: region || null,
      country,
      // Even points in the same region can straddle a timezone boundary.
      timezone: timezoneOf(country, lat, lng, region),
      match,
      distanceKm: lost || match === "region" ? null : distance(lat, lng, hit),
      lat: round(lost ? lat : hit.lat),
      lng: round(lost ? lng : hit.lng),
    }
  }

  function addLandmarks(result: Nearby, lat: number, lng: number, options: ReverseOptions) {
    const { landmarks: mode, radiusMeters = 2000, landmarkLimit: limit = 3 } = options
    if (!hooks?.landmarks || !mode || mode === "none") return
    return hooks.landmarks(result.country, lat, lng, { mode, radiusMeters, limit }).then((landmarks) => {
      if (landmarks) result.landmarks = landmarks
    })
  }

  async function reverseGeocode(lat: number, lng: number, options: ReverseOptions = {}): Promise<Nearby | null> {
    validate(lat, lng)
    const map = await load(options.signal)
    check(options.signal)
    const hit = map.reverse(lat, lng)
    if (!hit) return null
    const result = nearby(hit, lat, lng, formatFor(options.language))
    const pending = addLandmarks(result, lat, lng, options)
    if (pending) await wait(pending, options.signal)
    return result
  }

  function reverseGeocodeBatch(points: readonly Point[], options?: ReverseOptions): Promise<(Nearby | null)[]>
  /** Columns and interleaved buffers are borrowed until the promise settles. */
  function reverseGeocodeBatch(points: Columns, options?: ReverseOptions): Promise<(Nearby | null)[]>
  function reverseGeocodeBatch(points: Interleaved, options?: ReverseOptions): Promise<(Nearby | null)[]>
  async function reverseGeocodeBatch(points: readonly Point[] | Columns | Interleaved, options: ReverseOptions = {}): Promise<(Nearby | null)[]> {
    check(options.signal)
    const { lats, lngs, length } = coordinates(points)
    if (!length) return []
    const map = await load(options.signal)
    check(options.signal)
    const hits = map.reverseBatch(lats, lngs, true)
    const results = new Array<Nearby | null>(length)
    const format = formatFor(options.language)
    let pending: Promise<void>[] | undefined
    for (let i = 0; i < length; i++) {
      const hit = hits[i]
      if (!hit) {
        results[i] = null
        continue
      }
      const lat = lngs ? lats[i] : lats[2 * i]
      const lng = lngs ? lngs[i] : lats[2 * i + 1]
      const result = nearby(hit, lat, lng, format)
      results[i] = result
      if (hooks?.landmarks) {
        const work = addLandmarks(result, lat, lng, options)
        if (work) (pending ??= []).push(work)
      }
    }
    if (pending) await wait(Promise.all(pending), options.signal)
    return results
  }

  return { reverseGeocode, reverseGeocodeBatch, preload }
}
