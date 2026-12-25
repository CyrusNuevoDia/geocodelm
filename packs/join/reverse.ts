// reverseGeocode() over a package of reverse/final. Its files come from whoever calls connectReverse().
type Hit = { name: string; region: string; country: string; lat: number; lng: number; match: "inside" | "near" | "region" }
type Map = { reverse(lat: number, lng: number): Hit | null }
export type Nearby = { name: string; region: string | null; country: string; lat: number; lng: number; match: Hit["match"] }

const round = (x: number) => Math.round(x * 1e4) / 1e4

export function connectReverse(open: () => Promise<Map>) {
  let loading: Promise<Map> | undefined
  /** Calls at the same moment share a load, and the next call tries a failed one again. */
  const load = () => (loading ??= open().catch((error) => ((loading = undefined), Promise.reject(error))))
  /** The place at a point on land, or null at sea. */
  return async function reverseGeocode(lat: number, lng: number): Promise<Nearby | null> {
    if (!(typeof lat === "number" && Math.abs(lat) <= 90 && typeof lng === "number" && Math.abs(lng) <= 180)) throw new TypeError(`reverseGeocode takes a latitude and a longitude in degrees, got ${String(lat)}, ${String(lng)}`)
    const hit = (await load()).reverse(lat, lng)
    if (!hit) return null
    // A few hundred towns have no centre on file: theirs reads 0, 0 or the South Pole.
    const lost = (!hit.lat && !hit.lng) || hit.lat <= -90
    return { name: hit.name, region: hit.region || null, country: hit.country, lat: round(lost ? lat : hit.lat), lng: round(lost ? lng : hit.lng), match: hit.match }
  }
}
