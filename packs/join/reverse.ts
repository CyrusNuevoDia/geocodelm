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
type Hit = Point & { name: string; region: string; country: string; match: Nearby["match"] }
type ReverseMap = {
  reverse(lat: number, lng: number): Hit | null
  reverseBatch(lats: Float64Array, lngs: Float64Array): (Hit | null)[]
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

  function nearby(hit: Hit | null, lat: number, lng: number, options: ReverseOptions): Nearby | null | Promise<Nearby> {
    if (!hit) return null
    const { name, region, country, match } = hit
    // Missing centres are stored at 0,0 or the South Pole.
    const lost = (!hit.lat && !hit.lng) || hit.lat <= -90
    const land = countryName(country, options.language)
    const result: Nearby = {
      name,
      formatted: [name, region !== name && region, land.toLowerCase() !== name.toLowerCase() && land].filter(Boolean).join(", "),
      region: region || null,
      country,
      timezone: timezoneOf(country, lat, lng, region),
      match,
      distanceKm: lost || match === "region" ? null : distance(lat, lng, hit),
      lat: round(lost ? lat : hit.lat),
      lng: round(lost ? lng : hit.lng),
    }
    const { landmarks: mode, radiusMeters = 2000, landmarkLimit: limit = 3 } = options
    if (!hooks?.landmarks || !mode || mode === "none") return result
    return hooks.landmarks(country, lat, lng, { mode, radiusMeters, limit }).then((landmarks) => {
      if (landmarks) result.landmarks = landmarks
      return result
    })
  }

  async function reverseGeocode(lat: number, lng: number, options: ReverseOptions = {}): Promise<Nearby | null> {
    validate(lat, lng)
    const map = await load(options.signal)
    check(options.signal)
    const result = nearby(map.reverse(lat, lng), lat, lng, options)
    return result instanceof Promise ? wait(result, options.signal) : result
  }

  async function reverseGeocodeBatch(points: readonly Point[], options: ReverseOptions = {}): Promise<(Nearby | null)[]> {
    check(options.signal)
    const lats = new Float64Array(points.length)
    const lngs = new Float64Array(points.length)
    for (let i = 0; i < points.length; i++) {
      const { lat, lng } = points[i]
      validate(lat, lng)
      lats[i] = lat
      lngs[i] = lng
    }
    if (!points.length) return []
    const map = await load(options.signal)
    check(options.signal)
    const hits = map.reverseBatch(lats, lngs)
    return wait(Promise.all(hits.map((hit, i) => nearby(hit, lats[i], lngs[i], options))), options.signal)
  }

  return { reverseGeocode, reverseGeocodeBatch, preload }
}
