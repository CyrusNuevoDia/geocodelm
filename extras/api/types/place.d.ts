export type Bounds = {
  south: number
  /** Above `east` where the area crosses the 180th meridian. */
  west: number
  north: number
  east: number
}

export type Place = {
  /** "point" is a position typed as text, and "postcode" the town of a postcode. */
  kind: "town" | "region" | "country" | "postcode" | "point"
  name: string
  region: string | null
  /** Two letters, as in ISO 3166. Null only for a typed position far from any town. */
  country: string | null
  /** The middle of the place, or the typed position itself. */
  lat: number
  lng: number
  /** The chance that this is what was meant, from 0 to 1. */
  confidence: number
  /** The IANA name, such as "Europe/Paris". A whole country or region has the zone where most of its people live. */
  timezone: string
  /** Of regions and countries only. */
  bounds?: Bounds
}
