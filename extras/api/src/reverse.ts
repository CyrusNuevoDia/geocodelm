import { zoneOfPoint } from "geocodelm/zones"
import { checkPoint } from "./check.ts"
import { once } from "./once.ts"
import { type Kind, type Place, toPlace } from "./place.ts"

type Files = Record<string, () => Promise<ArrayBuffer | WebAssembly.Module>>
type Hit = { name: string; city: string | null; region: string; country: string; lat: number; lng: number; confidence: number; match?: "inside" | "near" | "region" }
type Map = { reverse(lat: number, lng: number): Hit | null }
export type Create = (files: Record<string, ArrayBuffer | WebAssembly.Module>) => Promise<Map> | Map

/** Where no town is near, a package answers with the region, or the country if that has no name either. */
function kindOf({ name, city, region, match }: Hit): Kind {
  const isTown = match ? match !== "region" : city !== null || name !== region
  return isTown ? "town" : region ? "region" : "country"
}

export function connect(create: Create, files: Files) {
  const load = once(async () => {
    const map = await create(Object.fromEntries(await Promise.all(Object.entries(files).map(async ([name, read]) => [name, await read()]))))
    const at = (lat: number, lng: number) => map.reverse(lat, lng)
    const timezone = (lat: number, lng: number, hit = at(lat, lng)) => zoneOfPoint(lat, lng, hit, at)
    return {
      timezone: (lat: number, lng: number) => timezone(lat, lng),
      reverse(lat: number, lng: number): Place | null {
        const hit = at(lat, lng)
        return hit && toPlace({ ...hit, kind: kindOf(hit) }, timezone(lat, lng, hit))
      },
    }
  })
  return {
    open: load,
    async reverseGeocode(lat: number, lng: number) {
      checkPoint(lat, lng)
      return (await load()).reverse(lat, lng)
    },
  }
}
