import type { BBox, CandidateOptions, Geocoder, GeocoderConfig, Nearby, Place, ReverseOptions, Suggestion } from "../../../../dist/index.js"

type Location = { lat: number; lng: number }
type Corners = [[number, number], [number, number]]
export type LeafletLike<C = Location, B = unknown> = {
  latLng(lat: number, lng: number): C
  latLngBounds(southWest: [number, number], northEast: [number, number]): B
}
export type LeafletAdapterOptions = CandidateOptions & Pick<ReverseOptions, "landmarks">
export type LeafletGeocodingResult<C = Location, B = Corners, P = Place | Suggestion | Nearby> = {
  name: string
  center: C
  bbox: B
  html?: string
  properties: P
}
type Context = { signal?: AbortSignal }
export type LeafletGeocoder<C = Location, B = Corners> = {
  geocode(query: string, context?: Context): Promise<LeafletGeocodingResult<C, B, Place | Suggestion>[]>
  suggest(query: string, context?: Context): Promise<LeafletGeocodingResult<C, B, Suggestion>[]>
  reverse(location: Location, scale?: number): Promise<LeafletGeocodingResult<C, B, Nearby>[]>
}

export function createLeafletGeocoder<C, B>(L: LeafletLike<C, B>, source?: Geocoder | GeocoderConfig, defaults?: LeafletAdapterOptions): LeafletGeocoder<C, B>
export function createLeafletGeocoder(L?: undefined, source?: Geocoder | GeocoderConfig, defaults?: LeafletAdapterOptions): LeafletGeocoder
export function createLeafletGeocoder(L?: LeafletLike<unknown>, source?: Geocoder | GeocoderConfig, defaults: LeafletAdapterOptions = {}): LeafletGeocoder<unknown, unknown> {
  let pending: Promise<Geocoder> | undefined
  const sdk = () => source && "candidates" in source ? source :
    pending ??= import("../../../../dist/index.js").then(({ createGeocoder }) => createGeocoder(source))
  const { landmarks, ...options } = defaults
  const { minConfidence, ...suggestOptions } = options

  function result<P extends Place | Suggestion | Nearby>(hit: P) {
    const { lat, lng } = hit
    const viewport: BBox = "viewport" in hit ? hit.viewport : [lng, lat, lng, lat]
    const [west, south, east, north] = viewport
    const corners: Corners = [[south, west], [north, east]]
    return {
      name: hit.formatted, properties: hit,
      center: L ? L.latLng(lat, lng) : { lat, lng },
      bbox: L ? L.latLngBounds(...corners) : corners,
    }
  }

  return {
    async geocode(query, context) {
      const hits = await (await sdk()).candidates(query, { ...options, signal: context?.signal ?? options.signal })
      return hits.map(result)
    },
    async suggest(query, context) {
      const hits = await (await sdk()).suggest(query, { ...suggestOptions, signal: context?.signal ?? options.signal })
      return hits.map(result)
    },
    async reverse({ lat, lng }) {
      const hit = await (await sdk()).reverseGeocode(lat, lng, {
        language: options.language, landmarks, signal: options.signal,
      })
      return hit ? [result(hit)] : []
    },
  }
}
