import type { Nearby, Place, Suggestion } from "../dist/index.js"

export type GeoJSONPoint = { type: "Point"; coordinates: [number, number] }
export type GeoJSONFeature<P> = {
  type: "Feature"
  id?: string
  bbox?: [number, number, number, number]
  geometry: GeoJSONPoint
  properties: P
}
export type GeoJSONFeatureCollection<P> = {
  type: "FeatureCollection"
  features: GeoJSONFeature<P>[]
}
export type PlaceProperties = Omit<Place, "id" | "lat" | "lng" | "viewport" | "confidence"> &
  Partial<Pick<Place, "confidence"> & Pick<Suggestion, "score" | "matchedBy">>
export type NearbyProperties = Omit<Nearby, "lat" | "lng">

export function placeToFeature(place: Place | Suggestion): GeoJSONFeature<PlaceProperties> {
  const { id, lng, lat, viewport, ...properties } = place
  return {
    type: "Feature", id, bbox: [...viewport],
    geometry: { type: "Point", coordinates: [lng, lat] }, properties,
  }
}

export function placesToFeatureCollection(places: readonly (Place | Suggestion)[]): GeoJSONFeatureCollection<PlaceProperties> {
  return { type: "FeatureCollection", features: places.map(placeToFeature) }
}

export function nearbyToFeature(nearby: Nearby): GeoJSONFeature<NearbyProperties> {
  const { lng, lat, ...properties } = nearby
  return { type: "Feature", geometry: { type: "Point", coordinates: [lng, lat] }, properties }
}
