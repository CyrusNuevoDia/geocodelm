import type { CandidateOptions, Geocoder, GeocoderConfig, Nearby, Place, PlaceKind, ReverseOptions, Suggestion } from "../../../../dist/index.js"

export type MapLibreAdapterOptions = Pick<CandidateOptions,
  "country" | "countries" | "kinds" | "language" | "limit" | "minConfidence"> & Pick<ReverseOptions, "landmarks">
export type MaplibreGeocoderApiConfig = {
  query?: string | readonly number[]
  countries?: string | readonly string[]
  types?: string | readonly string[]
  language?: string
  limit?: number
  proximity?: readonly number[] | { longitude: number; latitude: number }
  bbox?: readonly number[]
  reverseMode?: "distance" | "score"
}
type PlaceProperties = Omit<Place, "id" | "lat" | "lng" | "viewport" | "confidence"> &
  Partial<Pick<Place, "confidence"> & Omit<Suggestion, keyof Place>>
type NearbyProperties = Omit<Nearby, "lat" | "lng">
export type CarmenGeojsonFeature<P = PlaceProperties | NearbyProperties> = {
  type: "Feature"
  id?: string
  bbox?: [number, number, number, number]
  geometry: { type: "Point"; coordinates: [number, number] }
  properties: P
  center: [number, number]
  text: string
  place_name: string
  place_type: string[]
}
type Collection<P> = { type: "FeatureCollection"; features: CarmenGeojsonFeature<P>[] }
export type MapLibreGeocoder = {
  forwardGeocode(config: MaplibreGeocoderApiConfig): Promise<Collection<PlaceProperties>>
  getSuggestions(config: MaplibreGeocoderApiConfig): Promise<{ suggestions: { text: string; placeId: string }[] }>
  searchByPlaceId(config: MaplibreGeocoderApiConfig): Promise<{ place: CarmenGeojsonFeature<PlaceProperties> | undefined }>
  reverseGeocode(config: MaplibreGeocoderApiConfig): Promise<Collection<NearbyProperties>>
}

export function createMapLibreGeocoder(source?: Geocoder | GeocoderConfig, options?: MapLibreAdapterOptions): MapLibreGeocoder {
  const defaults = options ?? {}
  let pending: Promise<Geocoder> | undefined
  const sdk = () => source && "candidates" in source ? source :
    pending ??= import("../../../../dist/index.js").then(({ createGeocoder }) => createGeocoder(source))
  const cache = new Map<string, Suggestion>()
  function remember(hit: Suggestion) {
    cache.delete(hit.id)
    cache.set(hit.id, hit)
    if (cache.size > 256) cache.delete(cache.keys().next().value!)
  }

  async function forwardGeocode(config: MaplibreGeocoderApiConfig): Promise<Collection<PlaceProperties>> {
    const options = searchOptions(config, defaults)
    const hits = options && typeof config.query === "string" ?
      await (await sdk()).candidates(config.query, options) : []
    return { type: "FeatureCollection", features: hits.map(placeToFeature) }
  }

  return {
    forwardGeocode,
    async getSuggestions(config) {
      const options = searchOptions(config, defaults)
      if (!options || typeof config.query !== "string") return { suggestions: [] }
      const { minConfidence, ...suggestOptions } = options
      const hits = await (await sdk()).suggest(config.query, suggestOptions)
      hits.forEach(remember)
      return { suggestions: hits.map(hit => ({ text: hit.formatted, placeId: hit.id })) }
    },
    async searchByPlaceId(config) {
      const hit = typeof config.query === "string" && cache.get(config.query)
      if (!hit) return { place: undefined }
      remember(hit)
      return { place: placeToFeature(hit) }
    },
    async reverseGeocode({ query, language }) {
      const point = coordinates(query)
      if (!point) return { type: "FeatureCollection", features: [] }
      const [lng, lat] = point
      const hit = await (await sdk()).reverseGeocode(lat, lng, {
        language: language?.split(",")[0] || defaults.language, landmarks: defaults.landmarks,
      })
      return { type: "FeatureCollection", features: hit ? [nearbyToFeature(hit)] : [] }
    },
  }
}

function placeToFeature({ id, viewport, lng, lat, ...properties }: Place | Suggestion): CarmenGeojsonFeature<PlaceProperties> {
  return { ...carmen(lng, lat, properties), id, bbox: [...viewport] }
}

function nearbyToFeature({ lng, lat, ...properties }: Nearby) {
  return carmen(lng, lat, properties)
}

function carmen<P extends PlaceProperties | NearbyProperties>(lng: number, lat: number, p: P): CarmenGeojsonFeature<P> {
  return {
    type: "Feature", geometry: { type: "Point", coordinates: [lng, lat] }, properties: p,
    center: [lng, lat], text: p.name, place_name: p.formatted,
    place_type: ["kind" in p ? p.kind : p.match === "region" ? "area" : "town"],
  }
}

const kinds = new Map<string, PlaceKind>([
  ["country", "country"], ["region", "area"], ["district", "area"], ["area", "area"],
  ["postcode", "postcode"], ["place", "town"], ["locality", "town"], ["town", "town"],
  ["city", "town"], ["neighborhood", "area"], ["poi", "sight"], ["sight", "sight"],
])

function list(value: string | readonly string[] = []) {
  return (typeof value === "string" ? value.split(",") : value).map(s => s.trim()).filter(Boolean)
}

function searchOptions(config: MaplibreGeocoderApiConfig, defaults: MapLibreAdapterOptions): CandidateOptions | undefined {
  const { landmarks, ...forward } = defaults
  const options: CandidateOptions = forward
  const { limit, language, bbox, proximity } = config
  if (limit !== undefined) options.limit = limit
  if (language) options.language = language.split(",")[0]
  const countries = list(config.countries)
  if (countries.length) {
    delete options.country
    options.countries = countries.map(code => code.toUpperCase())
  }
  const types = list(config.types)
  if (types.length) {
    options.kinds = types.flatMap(type => kinds.get(type.toLowerCase()) ?? [])
    if (!options.kinds.length) return
  }
  if (bbox) {
    if (bbox.length !== 4) return
    options.bbox = [bbox[0], bbox[1], bbox[2], bbox[3]]
  }
  if (proximity) options.near = "longitude" in proximity ?
    { lng: proximity.longitude, lat: proximity.latitude } : { lng: proximity[0], lat: proximity[1] }
  return options
}

function coordinates(query: MaplibreGeocoderApiConfig["query"]) {
  if (!query) return
  const pair = typeof query === "string" ? query.split(",").map(s => s.trim() ? Number(s) : NaN) : query
  if (pair.length !== 2 || !pair.every(Number.isFinite)) return
  // Text defaults to latitude first unless only longitude can fit the first value.
  const [lng, lat] = typeof query === "string" && Math.abs(pair[0]) <= 90 ? [pair[1], pair[0]] : pair
  if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return [lng, lat]
}
