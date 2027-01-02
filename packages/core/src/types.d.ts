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
  /** Distance to the matched address or place centre in km, or null for regions and missing centres. */
  distanceKm: number | null
  landmarks?: NearbyLandmark[]
}

/** Degrees. A west edge greater than east crosses the antimeridian. */
export type BBox = readonly [west: number, south: number, east: number, north: number]
export type PlaceKind = "country" | "area" | "town" | "postcode" | "sight"

export type MatchStatus = "exact" | "fuzzy" | "inferred" | "not_applicable"
export type MatchCode = {
  country: MatchStatus
  region: MatchStatus
  locality: MatchStatus
  postcode: MatchStatus
  edits: 0 | 1 | 2
}

export type StructuredQuery = {
  street?: string
  city?: string
  locality?: string
  region?: string
  postcode?: string
  country?: string
}
export type QueryInput = string | StructuredQuery
export type BatchQuery = QueryInput | { query: QueryInput; options?: Options } | { text: string; options?: Options }

export type Place = {
  /** Stable for this build. */
  id: string
  name: string
  formatted: string
  region: string | null
  /** Two-letter ISO country code. */
  country: string
  timezone: string | null
  matchCode: MatchCode
  kind: PlaceKind
  lat: number
  lng: number
  /** Estimated probability of a correct match, from 0 to 1. */
  confidence: number
  /** Estimated map framing, not an administrative boundary. */
  viewport: BBox
  postcode?: string
  /** Great-circle distance from near, in kilometres. */
  distanceKm?: number
}
export type Suggestion = Omit<Place, "confidence"> & {
  /** Half-open UTF-16 ranges in the displayed name. Empty for unmatched spellings. */
  highlights?: readonly (readonly [start: number, end: number])[]
  /** Higher scores rank first. */
  score: number
  matchedBy: "global" | "pack" | "sight"
}

export type Options = {
  /** A two-letter country code. US also searches Puerto Rico. */
  country?: string
  /** Strict allowlist. Up to three countries bypass routing. */
  countries?: readonly string[]
  /** Bias ranking towards this point without excluding distant matches. */
  near?: { lat: number; lng: number }
  /** With near, exclude suggestions farther than this positive distance in kilometres. */
  radiusKm?: number
  bbox?: BBox
  kinds?: readonly PlaceKind[]
  /** Defaults to 0.05 with country and 0.2 otherwise. */
  minConfidence?: number
  /** BCP-47 locale for country names, English by default. */
  language?: string
  /** Cancels this caller's wait. Other callers can still use the shared download. */
  signal?: AbortSignal
}
export type CandidateOptions = Options & {
  /** From 1 to 20, default 5. */
  limit?: number
}
export type SuggestOptions = Omit<CandidateOptions, "minConfidence"> & {
  /** Also fetch relevant country packs for unscoped prefixes. */
  loadPacks?: boolean
}
export type BatchOptions = Options & {
  /** Maximum simultaneous lookups, default 8. */
  concurrency?: number
}
export type PreloadOptions = Pick<Options, "country" | "countries" | "signal"> & {
  /** Guess a country from the time zone or locale when no country is specified. */
  auto?: boolean
  router?: boolean
  suggest?: boolean
  reverse?: boolean
}
export type AssetConfig = {
  /** Read objects from an R2 bucket instead of fetching URLs. */
  r2?: { get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null> }
  r2Prefix?: string
  /** Root of the files directory. */
  baseUrl?: string
  /** Opaque streams are decompressed locally. HTTP delegates Content-Encoding to fetch. */
  transport?: "opaque" | "http"
  /** Persistent caching uses the browser Cache API when available. */
  cache?: "memory" | "persistent"
  fetch?: typeof fetch
}
export type GeocoderConfig = AssetConfig & {
  /** The world model is the default. A callback runs when local lookup has no answer. */
  fallback?: "world" | "none" | ((text: string, options: Options) => Promise<Place | null>)
  minConfidence?: number
  /** Budget in bytes for decoded assets in this instance. */
  cacheBytes?: number
}

export type Geocoder = {
  geocode(query: QueryInput, options?: Options): Promise<Place | null>
  candidates(query: QueryInput, options?: CandidateOptions): Promise<Place[]>
  suggest(prefix: string, options?: SuggestOptions): Promise<Suggestion[]>
  geocodeBatch(queries: readonly BatchQuery[], options?: BatchOptions): Promise<(Place | null)[]>
  reverseGeocode(lat: number, lng: number, options?: ReverseOptions): Promise<Nearby | null>
  reverseGeocodeBatch(points: readonly { lat: number; lng: number }[], options?: ReverseOptions): Promise<(Nearby | null)[]>
  preload(options?: PreloadOptions): Promise<void>
  clearCache(): Promise<void>
}

/** Create an independent decoded cache and configure the asset source. */
export function createGeocoder(config?: GeocoderConfig): Geocoder
export const geocode: Geocoder["geocode"]
export const candidates: Geocoder["candidates"]
export const suggest: Geocoder["suggest"]
export const geocodeBatch: Geocoder["geocodeBatch"]
export const reverseGeocode: Geocoder["reverseGeocode"]
export const reverseGeocodeBatch: Geocoder["reverseGeocodeBatch"]
export const preload: Geocoder["preload"]
export const clearCache: Geocoder["clearCache"]
/** Node scorer interface. Loads every country up front for synchronous lookups. */
export type Scorer = {
  forward(text: string, options?: Options): Place | null
  candidates(text: string, options?: CandidateOptions): Place[]
}
