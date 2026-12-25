export type Bounds = { south: number; west: number; north: number; east: number }
export type Kind = "town" | "region" | "country" | "postcode" | "point"
/** What a part answers, before it's shaped. */
export type Hit = { kind: Kind; name: string; region?: string | null; country: string | null; lat: number; lng: number; confidence: number; bounds?: Bounds }
export type Place = Omit<Hit, "region"> & { region: string | null; timezone: string }

const round = (x: number, digits: number) => Math.round(x * 10 ** digits) / 10 ** digits

/** The one place that decides what an answer looks like. */
export const toPlace = ({ kind, name, region, country, lat, lng, confidence, bounds }: Hit, timezone: string): Place => ({
  kind, name, region: region || null, country, lat: round(lat, 4), lng: round(lng, 4), confidence: round(confidence, 2), timezone, ...(bounds && { bounds }),
})
