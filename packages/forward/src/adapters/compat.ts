import type { BBox, CandidateOptions, Geocoder, GeocoderConfig, Nearby, Place, PlaceKind, QueryInput, ReverseOptions } from "../../../../dist/index.js"

export type GoogleLatLng = { lat: number; lng: number }
export type GoogleBounds =
  | { north: number; south: number; east: number; west: number }
  | { northeast: GoogleLatLng; southwest: GoogleLatLng }
export type GoogleGeocodeRequest = {
  address?: QueryInput
  location?: GoogleLatLng
  componentRestrictions?: { country?: string | readonly string[]; postalCode?: string }
  bounds?: GoogleBounds
  language?: string
  limit?: number
  signal?: AbortSignal
}
export type GoogleLocationType = "APPROXIMATE" | "GEOMETRIC_CENTER" | "ROOFTOP" | "RANGE_INTERPOLATED"
export type GoogleAddressComponent = {
  long_name: string
  short_name: string
  types: string[]
}
export type GoogleGeocodeResult = {
  place_id: string
  formatted_address: string
  geometry: {
    location: GoogleLatLng
    location_type: GoogleLocationType
    viewport: { northeast: GoogleLatLng; southwest: GoogleLatLng }
  }
  address_components: GoogleAddressComponent[]
  types: string[]
}
export type GoogleGeocodeResponse = {
  status: "OK" | "ZERO_RESULTS"
  results: GoogleGeocodeResult[]
}
export type GoogleCompat = {
  stats(): HybridStats
  geocode(request: GoogleGeocodeRequest): Promise<GoogleGeocodeResponse>
}

export type MapboxFeatureType = "country" | "region" | "postcode" | "place" | "poi" | "address" | "street" | "district" | "locality" | "neighborhood" | "secondary_address"
export type MapboxForwardOptions = {
  country?: string | readonly string[]
  proximity?: readonly [number, number] | { lng: number; lat: number } | { longitude: number; latitude: number }
  bbox?: BBox
  types?: readonly (MapboxFeatureType | PlaceKind | string)[]
  language?: string
  limit?: number
  signal?: AbortSignal
}
export type MapboxReverseOptions = {
  language?: string
  landmarks?: ReverseOptions["landmarks"]
  signal?: AbortSignal
}
export type MapboxContext = {
  country?: { name: string; country_code: string }
  region?: { name: string }
  place?: { name: string }
  postcode?: { name: string }
}
export type MapboxV6Properties = {
  mapbox_id: string
  /** Local IANA time zone. Escalated provider responses may omit it. */
  timezone?: string | null
  feature_type: MapboxFeatureType
  full_address: string
  name: string
  name_preferred?: string
  place_formatted: string
  coordinates: {
    longitude: number
    latitude: number
    accuracy?: "rooftop" | "parcel" | "point" | "interpolated" | "approximate" | "intersection"
  }
  bbox?: [number, number, number, number]
  context: MapboxContext
}
export type MapboxV6Feature = {
  type: "Feature"
  id: string
  geometry: { type: "Point"; coordinates: [number, number] }
  properties: MapboxV6Properties
}
export type MapboxV6FeatureCollection = {
  type: "FeatureCollection"
  features: MapboxV6Feature[]
}
export type MapboxCompat = {
  stats(): HybridStats
  forward(query: QueryInput, options?: MapboxForwardOptions): Promise<MapboxV6FeatureCollection>
  reverse(lng: number, lat: number, options?: MapboxReverseOptions): Promise<MapboxV6FeatureCollection>
}

export type HybridConfig = {
  /** Auto also sends numbered street addresses directly to the provider. */
  mode?: "auto" | "low-confidence" | "never"
  apiKey?: string
  endpoint?: string
  fetch?: typeof fetch
  /** Receives the Google request or a Mapbox request with query or lng/lat and options. */
  escalate?: (req: unknown) => Promise<unknown>
  /** Keep up to 10,000 responses in this client. Disable for restricted provider data. */
  cacheEscalations?: boolean
  minConfidence?: number
}
export type HybridStats = {
  localHits: number
  escalatedHits: number
  escalationCacheHits: number
  estimatedSavingsUSD: number
}
export type CompatOptions = { hybrid?: HybridConfig }

/** A house number with a street designator, or a numbered street followed by a locality. */
export function needsRooftop(query: QueryInput): boolean {
  const text = typeof query === "string" ? query : query.street ?? ""
  const parts = text.split(/[,;\n]/).map(part => part.trim()).filter(Boolean)
  // Short house numbers before a street name also cover streets without a suffix.
  // Keep postcode-first searches like "75002 Paris, France" local.
  if ((typeof query !== "string" || parts.length > 1) && /^\d{1,4}[a-z]?(?:[-/]\d+)?\s+\p{L}/iu.test(parts[0] ?? "")) return true
  return parts.some(street => {
    const leading = /^\d{1,6}[a-z]?(?:[-/]\d+)?\s+/iu.exec(street)
    if (!leading && !/\s+\d{1,6}[a-z]?$/iu.test(street)) return false
    // A suffix follows the street name. A leading "St." or "Dr." can be part of a town.
    const suffix = /\s(?:street|st|road|rd|avenue|ave|av|boulevard|blvd|lane|ln|drive|dr|parkway|pkwy|way|court|ct|place|pl|square|sq|terrace|ter|highway|hwy|circle|cir|close|crescent)\b\.?/iu.exec(street)
    if (suffix && (leading ? suffix.index > leading[0].length : /^\s+\d/.test(street.slice(suffix.index + suffix[0].length)))) return true
    return /\b(?:rue|chemin|route|allée|calle|avenida|via|viale|rua|plaza|platz)\b|(?:straße|strasse|straat|str\.)(?:$|\s)/iu.test(street)
  })
}

export function createGoogleCompat(geocoder?: Geocoder | GeocoderConfig, options?: CompatOptions): GoogleCompat {
  const sdk = resolveClient(geocoder)
  const client = hybridClient<GoogleGeocodeRequest, GoogleGeocodeResponse>(options?.hybrid, googleURL, googleResponse)
  return {
    stats: client.stats,
    async geocode(request) {
      const { language, signal, location, componentRestrictions, bounds, limit } = request
      const postal = componentRestrictions?.postalCode?.trim()
      const query = typeof request.address === "object" ? request.address : request.address?.trim() || postal || ""
      if (!location) {
        signal?.throwIfAborted()
        if (!queryText(query) || (postal && conflictsWithPostal(query, postal))) return { status: "ZERO_RESULTS", results: [] }
      }
      return await client.lookup(location ? "" : query, request, signal, async () => {
        const api = await sdk()
        const options: CandidateOptions = { language, signal, limit }
        applyCountries(options, componentRestrictions?.country)
        if (bounds) options.near = bboxCenter(googleBoundsToBBox(bounds))
        if (location) {
          const hit = await api.reverseGeocode(location.lat, location.lng, { language, signal })
          if (!hit || (options.countries && !options.countries.includes(hit.country)) ||
              (postal && !await matchesPostal(api, hit, postal, signal))) return
          return { value: { status: "OK", results: [nearbyToGoogle(hit, language)] } }
        }
        // Search the full candidate window before applying the caller's limit.
        if (postal && (limit === undefined || (Number.isInteger(limit) && limit >= 1 && limit <= 20))) options.limit = 20
        let hits = await candidates(api, query, options)
        if (postal) {
          const lookups = new Map<string, Promise<Place[]>>()
          const valid = await Promise.all(hits.map(hit => matchesPostal(api, hit, postal, signal, lookups)))
          hits = hits.filter((_, i) => valid[i]).slice(0, limit ?? 5)
        }
        if (!hits.length) return
        return {
          value: { status: "OK", results: hits.map(hit => placeToGoogle(hit, language)) },
          confidence: hits[0].confidence,
        }
      }) ?? { status: "ZERO_RESULTS", results: [] }
    },
  }
}

type MapboxRequest = { query: QueryInput; options: MapboxForwardOptions } | { lng: number; lat: number; options: MapboxReverseOptions }

export function createMapboxCompat(geocoder?: Geocoder | GeocoderConfig, options?: CompatOptions): MapboxCompat {
  const sdk = resolveClient(geocoder)
  const client = hybridClient<MapboxRequest, MapboxV6FeatureCollection>(options?.hybrid, mapboxURL, mapboxResponse)
  return {
    stats: client.stats,
    async forward(query, options = {}) {
      if (!queryText(query)) return { type: "FeatureCollection", features: [] }
      return await client.lookup(query, { query, options }, options.signal, async () => {
        const { language, limit, bbox, signal, country, proximity, types } = options
        const local: CandidateOptions = { language, limit, bbox, signal }
        applyCountries(local, country)
        if (proximity) local.near = nearPoint(proximity)
        if (types?.length) {
          local.kinds = mapKinds(types)
          if (!local.kinds.length) return
        }
        const hits = await candidates(await sdk(), query, local)
        if (!hits.length) return
        return {
          value: { type: "FeatureCollection", features: hits.map(hit => placeToMapbox(hit, language)) },
          confidence: hits[0].confidence,
        }
      }) ?? { type: "FeatureCollection", features: [] }
    },
    async reverse(lng, lat, options = {}) {
      return await client.lookup("", { lng, lat, options }, options.signal, async () => {
        const hit = await (await sdk()).reverseGeocode(lat, lng, options)
        if (hit) return { value: { type: "FeatureCollection", features: [nearbyToMapbox(hit, options.language)] } }
      }) ?? { type: "FeatureCollection", features: [] }
    },
  }
}

// Flatten only for the provider URL and empty input check. Local validation needs the fields.
function queryText(query: QueryInput) {
  if (typeof query === "string") return query.trim()
  return [query.street, query.city ?? query.locality, query.region, query.postcode, query.country]
    .map(field => field?.trim()).filter(Boolean).join(", ")
}

function nearPoint(point: NonNullable<MapboxForwardOptions["proximity"]>) {
  if ("longitude" in point) return { lng: point.longitude, lat: point.latitude }
  if ("lng" in point) return point
  return { lng: point[0], lat: point[1] }
}

function normalizedPostal(code: string) {
  return code.replace(/[\s-]/g, "").toUpperCase()
}

// A town hit can discard a written postcode. Check it before testing proximity or escalating.
function conflictsWithPostal(query: QueryInput, postal: string) {
  if (typeof query !== "string") return !!query.postcode && normalizedPostal(query.postcode) !== normalizedPostal(postal)
  const code = query.match(/\b\d{5}(?:-\d{4})?\b/g)?.at(-1)
  if (!code || (query.startsWith(code + " ") && needsRooftop(query))) return false
  return normalizedPostal(code) !== normalizedPostal(postal)
}

async function candidates(api: Client, query: QueryInput, options: CandidateOptions) {
  const hits = await api.candidates(query, options)
  if (hits.length || typeof query !== "string" || options.countries || !/^\d{4,6}$/.test(query) ||
      (options.kinds && !options.kinds.includes("postcode"))) return hits
  // The SDK can abstain on a weak first country before reaching an exact postal match.
  // For exact codes use the country-pack floor, preserving confidence for Hybrid.
  const codes = await api.candidates(query, { ...options, kinds: ["postcode"], limit: 20, minConfidence: 0 })
  return codes.filter(hit => hit.postcode === query && hit.matchCode.postcode === "exact" && hit.confidence >= 0.05)
    .sort((a, b) => b.confidence - a.confidence).slice(0, options.limit ?? 5)
}

async function matchesPostal(api: Client, hit: Place | Nearby, postal: string, signal?: AbortSignal,
  lookups = new Map<string, Promise<Place[]>>()) {
  const matches = (code?: string) => !!code && normalizedPostal(code) === normalizedPostal(postal)
  if ("postcode" in hit && hit.postcode) return matches(hit.postcode)
  let lookup = lookups.get(hit.country)
  if (!lookup) {
    lookup = api.candidates(postal, { countries: [hit.country], kinds: ["postcode"], signal, limit: 20 })
    lookups.set(hit.country, lookup)
  }
  return (await lookup).some(code => {
    if (!matches(code.postcode) || code.country !== hit.country) return false
    const rad = Math.PI / 180
    const h = Math.sin((hit.lat - code.lat) * rad / 2) ** 2 +
      Math.cos(hit.lat * rad) * Math.cos(code.lat * rad) * Math.sin((hit.lng - code.lng) * rad / 2) ** 2
    return h <= Math.sin(25 / 12742) ** 2
  })
}

function withoutSignal(request: GoogleGeocodeRequest | MapboxRequest) {
  if ("options" in request) {
    const { signal, ...options } = request.options
    return { ...request, options }
  }
  const { signal, ...rest } = request
  return rest
}

function waitForRemote<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener("abort", abort, { once: true })
    if (signal.aborted) abort()
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort))
  })
}

function hybridClient<Request extends GoogleGeocodeRequest | MapboxRequest, Result>(config: HybridConfig | undefined,
  urlFor: (request: Request, config: HybridConfig) => URL, parse: (value: unknown) => Result) {
  if (config?.minConfidence !== undefined && !(config.minConfidence >= 0 && config.minConfidence <= 1))
    throw new RangeError("minConfidence must be between 0 and 1")
  const enabled = config?.mode !== "never" && !!(config?.escalate || config?.apiKey || config?.endpoint)
  const cache = new Map<string, Promise<Result>>()
  let localHits = 0, escalatedHits = 0, escalationCacheHits = 0

  async function remote(request: Request, hybrid: HybridConfig, signal?: AbortSignal) {
    if (hybrid.escalate) {
      // Shared work must never inherit the first caller's cancellation.
      const input = !signal && hybrid.cacheEscalations !== false ? withoutSignal(request) : request
      return parse(await hybrid.escalate(input))
    }
    const response = await (hybrid.fetch ?? fetch)(urlFor(request, hybrid), { signal })
    if (!response.ok) throw new Error("Geocoding request failed (HTTP " + response.status + ")")
    return parse(await response.json())
  }

  return {
    stats(): HybridStats {
      return { localHits, escalatedHits, escalationCacheHits, estimatedSavingsUSD: (localHits + escalationCacheHits) / 200 }
    },
    async lookup(query: QueryInput, request: Request, signal: AbortSignal | undefined,
      local: () => Promise<{ value: Result; confidence?: number } | undefined>) {
      signal?.throwIfAborted()
      if (!enabled || config?.mode === "low-confidence" || !needsRooftop(query)) {
        const hit = await local()
        if (hit && (!enabled || hit.confidence === undefined || hit.confidence >= (config?.minConfidence ?? 0))) {
          localHits++
          return hit.value
        }
      }
      if (!enabled || !config) return
      signal?.throwIfAborted()
      const key = config.cacheEscalations === false ? undefined : JSON.stringify(request, (name, value) => {
        if (name === "signal") return
        if (value && typeof value === "object" && !Array.isArray(value))
          return Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]]))
        return value
      })
      const saved = key && cache.get(key)
      if (saved) {
        const result = await waitForRemote(saved, signal)
        escalationCacheHits++
        return structuredClone(result)
      }
      const pending = remote(request, config, key ? undefined : signal).then(result => {
        escalatedHits++
        return result
      })
      if (key) {
        if (cache.size >= 10_000) cache.delete(cache.keys().next().value!)
        cache.set(key, pending)
        pending.catch(() => {
          if (cache.get(key) === pending) cache.delete(key)
        })
      }
      const result = await waitForRemote(pending, signal)
      return key ? structuredClone(result) : result
    },
  }
}

function googleURL(request: GoogleGeocodeRequest, config: HybridConfig) {
  const url = new URL(config.endpoint ?? "https://maps.googleapis.com/maps/api/geocode/json")
  const params = url.searchParams
  const { address, location, bounds, componentRestrictions, language } = request
  if (location) params.set("latlng", [location.lat, location.lng].join(","))
  else if (address) params.set("address", queryText(address))
  if (bounds) {
    const [w, s, e, n] = googleBoundsToBBox(bounds)
    params.set("bounds", `${s},${w}|${n},${e}`)
  }
  const options: CandidateOptions = {}
  applyCountries(options, componentRestrictions?.country)
  if (options.countries && options.countries.length > 1) throw new Error("Google requires one country per request")
  const components = (options.countries ?? []).map(code => "country:" + code)
  if (componentRestrictions?.postalCode) components.push("postal_code:" + componentRestrictions.postalCode)
  if (components.length) params.set("components", components.join("|"))
  if (language) params.set("language", language)
  if (config.apiKey) params.set("key", config.apiKey)
  return url
}

function mapboxURL(request: MapboxRequest, config: HybridConfig) {
  const operation = "query" in request ? "forward" : "reverse"
  const url = new URL(config.endpoint ?? "https://api.mapbox.com/search/geocode/v6/" + operation)
  const params = url.searchParams
  if ("query" in request) {
    const { country, proximity, bbox, types, limit } = request.options
    params.set("q", queryText(request.query))
    if (country) params.set("country", typeof country === "string" ? country : country.join(","))
    if (proximity) {
      const { lng, lat } = nearPoint(proximity)
      params.set("proximity", [lng, lat].join(","))
    }
    if (bbox) params.set("bbox", bbox.join(","))
    if (types?.length) params.set("types", types.join(","))
    if (limit !== undefined) params.set("limit", String(limit))
  } else {
    params.set("longitude", String(request.lng))
    params.set("latitude", String(request.lat))
  }
  if (request.options.language) params.set("language", request.options.language)
  if (config.apiKey) params.set("access_token", config.apiKey)
  return url
}

function googleResponse(value: unknown): GoogleGeocodeResponse {
  if (!value || typeof value !== "object" || !("status" in value) ||
      (value.status !== "OK" && value.status !== "ZERO_RESULTS") || !("results" in value) || !Array.isArray(value.results))
    throw new Error("Unsuccessful Google Geocoding response")
  return value as GoogleGeocodeResponse
}

function mapboxResponse(value: unknown): MapboxV6FeatureCollection {
  if (!value || typeof value !== "object" || !("type" in value) || value.type !== "FeatureCollection" ||
      !("features" in value) || !Array.isArray(value.features)) throw new Error("Invalid Mapbox Geocoding response")
  return value as MapboxV6FeatureCollection
}

type Client = Pick<Geocoder, "candidates" | "reverseGeocode">

function resolveClient(source?: Geocoder | GeocoderConfig): () => Client | Promise<Client> {
  let pending: Promise<Client> | undefined
  return () => {
    if (source && "candidates" in source) return source
    return pending ??= import("../../../../dist/index.js").then(mod => source ? mod.createGeocoder(source) : mod)
  }
}

const displayNames = new Map<string, Intl.DisplayNames | null>()
function countryName(code: string, language?: string): string {
  const locale = language?.split(",")[0]?.trim() || "en"
  let formatter = displayNames.get(locale)
  if (formatter === undefined) {
    try { formatter = new Intl.DisplayNames([locale], { type: "region" }) } catch { formatter = null }
    displayNames.set(locale, formatter)
  }
  return formatter?.of(code) ?? code
}

const kindLookup = new Map<string, PlaceKind>([
  ["country", "country"], ["region", "area"], ["state", "area"], ["district", "area"], ["area", "area"],
  ["place", "town"], ["city", "town"], ["town", "town"], ["locality", "town"],
  ["postcode", "postcode"], ["poi", "sight"], ["sight", "sight"],
])

function mapKinds(values: readonly string[]): PlaceKind[] {
  const mapped = values.flatMap(value => kindLookup.get(value.trim().toLowerCase()) ?? [])
  return [...new Set(mapped)]
}

function applyCountries(options: CandidateOptions, raw?: string | readonly string[]) {
  if (!raw) return
  const list = (typeof raw === "string" ? raw.split(",") : raw).map(c => c.trim().toUpperCase()).filter(Boolean)
  if (list.length) options.countries = list
}

function googleBoundsToBBox(bounds: GoogleBounds): [number, number, number, number] {
  if ("northeast" in bounds) {
    return [bounds.southwest.lng, bounds.southwest.lat, bounds.northeast.lng, bounds.northeast.lat]
  }
  return [bounds.west, bounds.south, bounds.east, bounds.north]
}

function bboxCenter([west, south, east, north]: readonly [number, number, number, number]): { lat: number; lng: number } {
  const lng = west <= east ? (west + east) / 2 : (((west + east + 360) / 2 + 180) % 360) - 180
  return { lat: (south + north) / 2, lng }
}

function nearbyBox(hit: Nearby): [number, number, number, number] {
  const delta = hit.match === "region" ? 0.5 : 0.02
  return [
    Math.max(-180, hit.lng - delta),
    Math.max(-90, hit.lat - delta),
    Math.min(180, hit.lng + delta),
    Math.min(90, hit.lat + delta),
  ]
}

function reverseId(hit: Nearby): string {
  return `reverse:${hit.country}:${hit.name}:${hit.lat.toFixed(4)},${hit.lng.toFixed(4)}`
}

function googleTypes(kind: PlaceKind): string[] {
  switch (kind) {
    case "country": return ["country", "political"]
    case "area": return ["administrative_area_level_1", "political"]
    case "town": return ["locality", "political"]
    case "postcode": return ["postal_code"]
    case "sight": return ["point_of_interest", "establishment"]
  }
}

function googleComponents(
  name: string,
  kind: PlaceKind,
  region: string | null,
  country: string,
  postcode: string | undefined,
  language?: string,
): GoogleAddressComponent[] {
  const components: GoogleAddressComponent[] = []
  if (kind === "sight") {
    components.push({ long_name: name, short_name: name, types: ["point_of_interest", "establishment"] })
  } else if (kind === "town" || (kind === "postcode" && name && name !== postcode)) {
    components.push({ long_name: name, short_name: name, types: ["locality", "political"] })
  }
  const state = kind === "area" ? name : region
  if (state) {
    components.push({ long_name: state, short_name: state, types: ["administrative_area_level_1", "political"] })
  }
  components.push({ long_name: countryName(country, language), short_name: country, types: ["country", "political"] })
  if (postcode) {
    components.push({ long_name: postcode, short_name: postcode, types: ["postal_code"] })
  }
  return components
}

function placeToGoogle(hit: Place, language?: string): GoogleGeocodeResult {
  const [west, south, east, north] = hit.viewport
  return {
    place_id: hit.id,
    formatted_address: hit.formatted,
    geometry: {
      location: { lat: hit.lat, lng: hit.lng },
      location_type: hit.kind === "sight" ? "GEOMETRIC_CENTER" : "APPROXIMATE",
      viewport: { northeast: { lat: north, lng: east }, southwest: { lat: south, lng: west } },
    },
    address_components: googleComponents(hit.name, hit.kind, hit.region, hit.country, hit.postcode, language),
    types: googleTypes(hit.kind),
  }
}

function nearbyToGoogle(hit: Nearby, language?: string): GoogleGeocodeResult {
  const kind: PlaceKind = hit.match === "region" ? "area" : "town"
  const [west, south, east, north] = nearbyBox(hit)
  return {
    place_id: reverseId(hit),
    formatted_address: hit.formatted,
    geometry: {
      location: { lat: hit.lat, lng: hit.lng },
      location_type: "APPROXIMATE",
      viewport: { northeast: { lat: north, lng: east }, southwest: { lat: south, lng: west } },
    },
    address_components: googleComponents(hit.name, kind, hit.region, hit.country, undefined, language),
    types: googleTypes(kind),
  }
}

function mapboxFeatureType(kind: PlaceKind): MapboxFeatureType {
  switch (kind) {
    case "country": return "country"
    case "area": return "region"
    case "town": return "place"
    case "postcode": return "postcode"
    case "sight": return "poi"
  }
}

function placeFormatted(formatted: string, name: string, region: string | null, country: string, language?: string): string {
  const prefix = name + ", "
  if (formatted.startsWith(prefix)) return formatted.slice(prefix.length)
  return [region, countryName(country, language)].filter(Boolean).join(", ")
}

function mapboxContext(
  name: string,
  kind: PlaceKind,
  region: string | null,
  country: string,
  postcode: string | undefined,
  language?: string,
): MapboxContext {
  const context: MapboxContext = {
    country: { name: countryName(country, language), country_code: country },
  }
  const state = kind === "area" ? name : region
  if (state) context.region = { name: state }
  if (kind === "town" || (kind === "postcode" && name && name !== postcode)) context.place = { name }
  if (postcode) context.postcode = { name: postcode }
  return context
}

function placeToMapbox(hit: Place, language?: string): MapboxV6Feature {
  const featureType = mapboxFeatureType(hit.kind)
  return {
    type: "Feature",
    id: hit.id,
    geometry: { type: "Point", coordinates: [hit.lng, hit.lat] },
    properties: {
      mapbox_id: hit.id,
      timezone: hit.timezone,
      feature_type: featureType,
      full_address: hit.formatted,
      name: hit.name,
      name_preferred: hit.name,
      place_formatted: placeFormatted(hit.formatted, hit.name, hit.region, hit.country, language),
      coordinates: {
        longitude: hit.lng,
        latitude: hit.lat,
      },
      bbox: [...hit.viewport],
      context: mapboxContext(hit.name, hit.kind, hit.region, hit.country, hit.postcode, language),
    },
  }
}

function nearbyToMapbox(hit: Nearby, language?: string): MapboxV6Feature {
  const kind: PlaceKind = hit.match === "region" ? "area" : "town"
  const id = reverseId(hit)
  return {
    type: "Feature",
    id,
    geometry: { type: "Point", coordinates: [hit.lng, hit.lat] },
    properties: {
      mapbox_id: id,
      timezone: hit.timezone,
      feature_type: mapboxFeatureType(kind),
      full_address: hit.formatted,
      name: hit.name,
      name_preferred: hit.name,
      place_formatted: placeFormatted(hit.formatted, hit.name, hit.region, hit.country, language),
      coordinates: { longitude: hit.lng, latitude: hit.lat },
      bbox: nearbyBox(hit),
      context: mapboxContext(hit.name, kind, hit.region, hit.country, undefined, language),
    },
  }
}
