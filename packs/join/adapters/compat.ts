import type { BBox, CandidateOptions, Geocoder, GeocoderConfig, Nearby, Place, PlaceKind, ReverseOptions } from "../dist/index.js"

export type GoogleLatLng = { lat: number; lng: number }
export type GoogleBounds =
  | { north: number; south: number; east: number; west: number }
  | { northeast: GoogleLatLng; southwest: GoogleLatLng }
export type GoogleGeocodeRequest = {
  address?: string
  location?: GoogleLatLng
  componentRestrictions?: { country?: string | readonly string[]; postalCode?: string }
  bounds?: GoogleBounds
  language?: string
  limit?: number
  signal?: AbortSignal
}
export type GoogleLocationType = "APPROXIMATE" | "GEOMETRIC_CENTER"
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
  geocode(request: GoogleGeocodeRequest): Promise<GoogleGeocodeResponse>
}

export type MapboxFeatureType = "country" | "region" | "postcode" | "place" | "poi"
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
  feature_type: MapboxFeatureType
  full_address: string
  name: string
  name_preferred: string
  place_formatted: string
  coordinates: {
    longitude: number
    latitude: number
    accuracy: "approximate" | "point"
  }
  bbox: [number, number, number, number]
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
  forward(query: string, options?: MapboxForwardOptions): Promise<MapboxV6FeatureCollection>
  reverse(lng: number, lat: number, options?: MapboxReverseOptions): Promise<MapboxV6FeatureCollection>
}

export type PhotonSearchOptions = {
  lat?: number
  lon?: number
  bbox?: BBox
  lang?: string
  limit?: number
  country?: string
  countries?: readonly string[]
  layer?: string | readonly string[]
  signal?: AbortSignal
}
export type PhotonReverseOptions = {
  lang?: string
  radius?: number
  signal?: AbortSignal
}
export type PhotonProperties = {
  osm_type: "N" | "R"
  name: string
  city?: string
  state?: string
  country: string
  countrycode: string
  postcode?: string
  type: string
  /** Photon extent order: [west, north, east, south]. */
  extent: [number, number, number, number]
}
export type PhotonFeature = {
  type: "Feature"
  geometry: { type: "Point"; coordinates: [number, number] }
  properties: PhotonProperties
}
export type PhotonFeatureCollection = {
  type: "FeatureCollection"
  features: PhotonFeature[]
}
export type PhotonCompat = {
  search(query: string, options?: PhotonSearchOptions): Promise<PhotonFeatureCollection>
  reverse(lat: number, lon: number, options?: PhotonReverseOptions): Promise<PhotonFeatureCollection>
}

export function createGoogleCompat(geocoder?: Geocoder | GeocoderConfig): GoogleCompat {
  const sdk = resolveClient(geocoder)
  return {
    async geocode(request) {
      const language = request.language
      if (request.location) {
        const hit = await (await sdk()).reverseGeocode(request.location.lat, request.location.lng, {
          language, signal: request.signal,
        })
        return hit ? { status: "OK", results: [nearbyToGoogle(hit, language)] } : { status: "ZERO_RESULTS", results: [] }
      }
      const raw = request.address?.trim() ?? ""
      const postal = request.componentRestrictions?.postalCode?.trim() ?? ""
      const query = raw && postal && !raw.includes(postal) ? `${raw} ${postal}` : raw || postal
      if (!query) return { status: "ZERO_RESULTS", results: [] }
      const options: CandidateOptions = { language, signal: request.signal }
      if (request.limit !== undefined) options.limit = request.limit
      applyCountries(options, request.componentRestrictions?.country)
      if (request.bounds) {
        const box = googleBoundsToBBox(request.bounds)
        options.bbox = box
        options.near = bboxCenter(box)
      }
      const hits = await (await sdk()).candidates(query, options)
      if (!hits.length) return { status: "ZERO_RESULTS", results: [] }
      return { status: "OK", results: hits.map(hit => placeToGoogle(hit, language)) }
    },
  }
}

export function createMapboxCompat(geocoder?: Geocoder | GeocoderConfig): MapboxCompat {
  const sdk = resolveClient(geocoder)
  return {
    async forward(query, opts = {}) {
      if (!query.trim()) return { type: "FeatureCollection", features: [] }
      const options: CandidateOptions = {
        language: opts.language, limit: opts.limit, bbox: opts.bbox, signal: opts.signal,
      }
      applyCountries(options, opts.country)
      if (opts.proximity) {
        options.near = Array.isArray(opts.proximity)
          ? { lng: opts.proximity[0], lat: opts.proximity[1] }
          : "longitude" in opts.proximity
            ? { lng: opts.proximity.longitude, lat: opts.proximity.latitude }
            : { lng: opts.proximity.lng, lat: opts.proximity.lat }
      }
      if (opts.types?.length) {
        const kinds = mapKinds(opts.types)
        if (!kinds.length) return { type: "FeatureCollection", features: [] }
        options.kinds = kinds
      }
      const hits = await (await sdk()).candidates(query, options)
      return { type: "FeatureCollection", features: hits.map(hit => placeToMapbox(hit, opts.language)) }
    },
    async reverse(lng, lat, opts = {}) {
      const hit = await (await sdk()).reverseGeocode(lat, lng, {
        language: opts.language, landmarks: opts.landmarks, signal: opts.signal,
      })
      return { type: "FeatureCollection", features: hit ? [nearbyToMapbox(hit, opts.language)] : [] }
    },
  }
}

export function createPhotonCompat(geocoder?: Geocoder | GeocoderConfig): PhotonCompat {
  const sdk = resolveClient(geocoder)
  return {
    async search(query, opts = {}) {
      if (!query.trim()) return { type: "FeatureCollection", features: [] }
      const options: CandidateOptions = {
        language: opts.lang, limit: opts.limit, bbox: opts.bbox, signal: opts.signal,
      }
      if (opts.country) options.country = opts.country.toUpperCase()
      if (opts.countries?.length) applyCountries(options, opts.countries)
      if (opts.lat !== undefined && opts.lon !== undefined) options.near = { lat: opts.lat, lng: opts.lon }
      if (opts.layer !== undefined) {
        const layers = typeof opts.layer === "string" ? opts.layer.split(",") : opts.layer
        const kinds = mapKinds(layers)
        if (!kinds.length) return { type: "FeatureCollection", features: [] }
        options.kinds = kinds
      }
      const hits = await (await sdk()).candidates(query, options)
      return { type: "FeatureCollection", features: hits.map(hit => placeToPhoton(hit, opts.lang)) }
    },
    async reverse(lat, lon, opts = {}) {
      const hit = await (await sdk()).reverseGeocode(lat, lon, {
        language: opts.lang,
        radiusMeters: opts.radius !== undefined ? opts.radius * 1000 : undefined,
        signal: opts.signal,
      })
      return { type: "FeatureCollection", features: hit ? [nearbyToPhoton(hit, opts.lang)] : [] }
    },
  }
}

type Client = Pick<Geocoder, "candidates" | "reverseGeocode">

function resolveClient(source?: Geocoder | GeocoderConfig): () => Client | Promise<Client> {
  let pending: Promise<Client> | undefined
  return () => {
    if (source && "candidates" in source) return source
    return pending ??= import("../dist/index.js").then(mod => source ? mod.createGeocoder(source) : mod)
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
  ["neighborhood", "area"], ["place", "town"], ["city", "town"], ["town", "town"], ["locality", "town"],
  ["postcode", "postcode"], ["poi", "sight"], ["sight", "sight"],
])

function mapKinds(values: readonly string[]): PlaceKind[] {
  const mapped = values.flatMap(value => kindLookup.get(value.trim().toLowerCase()) ?? [])
  return [...new Set(mapped)]
}

function applyCountries(options: CandidateOptions, raw?: string | readonly string[]) {
  if (!raw) return
  const list = (typeof raw === "string" ? raw.split(",") : raw).map(c => c.trim().toUpperCase()).filter(Boolean)
  if (list.length === 1) options.country = list[0]
  else if (list.length > 1) options.countries = list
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
      feature_type: featureType,
      full_address: hit.formatted,
      name: hit.name,
      name_preferred: hit.name,
      place_formatted: placeFormatted(hit.formatted, hit.name, hit.region, hit.country, language),
      coordinates: {
        longitude: hit.lng,
        latitude: hit.lat,
        accuracy: featureType === "poi" ? "point" : "approximate",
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
      feature_type: mapboxFeatureType(kind),
      full_address: hit.formatted,
      name: hit.name,
      name_preferred: hit.name,
      place_formatted: placeFormatted(hit.formatted, hit.name, hit.region, hit.country, language),
      coordinates: { longitude: hit.lng, latitude: hit.lat, accuracy: "approximate" },
      bbox: nearbyBox(hit),
      context: mapboxContext(hit.name, kind, hit.region, hit.country, undefined, language),
    },
  }
}

function photonType(kind: PlaceKind): string {
  switch (kind) {
    case "country": return "country"
    case "area": return "state"
    case "town": return "city"
    case "postcode": return "postcode"
    case "sight": return "poi"
  }
}

function toPhotonExtent([west, south, east, north]: readonly [number, number, number, number]): [number, number, number, number] {
  // Photon orders extent as [minLon, maxLat, maxLon, minLat].
  return [west, north, east, south]
}

function buildPhotonProperties(
  name: string,
  kind: PlaceKind,
  region: string | null,
  country: string,
  postcode: string | undefined,
  box: readonly [number, number, number, number],
  language?: string,
): PhotonProperties {
  const properties: PhotonProperties = {
    osm_type: kind === "sight" ? "N" : "R",
    name,
    country: countryName(country, language),
    countrycode: country,
    type: photonType(kind),
    extent: toPhotonExtent(box),
  }
  if (kind === "town" || (kind === "postcode" && name && name !== postcode)) properties.city = name
  const state = kind === "area" ? name : region
  if (state) properties.state = state
  if (postcode) properties.postcode = postcode
  return properties
}

function placeToPhoton(hit: Place, language?: string): PhotonFeature {
  return {
    type: "Feature",
    geometry: { type: "Point", coordinates: [hit.lng, hit.lat] },
    properties: buildPhotonProperties(hit.name, hit.kind, hit.region, hit.country, hit.postcode, hit.viewport, language),
  }
}

function nearbyToPhoton(hit: Nearby, language?: string): PhotonFeature {
  const kind: PlaceKind = hit.match === "region" ? "area" : "town"
  return {
    type: "Feature",
    geometry: { type: "Point", coordinates: [hit.lng, hit.lat] },
    properties: buildPhotonProperties(hit.name, kind, hit.region, hit.country, undefined, nearbyBox(hit), language),
  }
}
