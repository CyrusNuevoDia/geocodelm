export type Place = {
  name: string
  region: string | null
  /** ISO code. */
  country: string
  /** The middle of the place, 4 decimals. */
  lat: number
  lng: number
  /** The chance that this is right, 0 to 1. */
  confidence: number
}
export type Options = {
  /** The ISO code of the country the place is in. Only that country's pack is loaded then. */
  country?: string
  /** A point the place is likely to be near. */
  near?: { lat: number; lng: number }
}
/** The place a text names, or null when it names none. */
export function geocode(text: string, options?: Options): Promise<Place | null>
export type Nearby = Omit<Place, "confidence"> & {
  /** Whether the point is inside the place, near it (within 30 km), or only in its region. */
  match: "inside" | "near" | "region"
}
/** The place at a point, or null at sea. */
export function reverseGeocode(lat: number, lng: number): Promise<Nearby | null>
