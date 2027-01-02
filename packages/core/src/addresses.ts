import { wait } from "./query.ts"
import type { AssetConfig } from "./types.d.ts"

export type Address = {
  number: string
  street: string
  place: string
  city: string
  postcode: string
  lat: number
  lon: number
}
type Reader = {
  geocode(input: string): Promise<Address[]>
  reverseGeocode(lat: number, lng: number): Promise<(Address & { distance: number })[]>
}
type Module = { createReader(): Reader; MapUnavailable: typeof Error }

export function addressLine(hit: Address) {
  return [hit.number, hit.street || hit.place].filter(Boolean).join(" ")
}

export function addresses(config: AssetConfig, load: () => Promise<Module>) {
  // A caller supplying a private data source must never contact the public map.
  if (config.r2 || config.baseUrl || config.fetch) return
  let reader: Reader | undefined
  async function first<T>(query: (db: Reader) => Promise<T[]>) {
    const module = await load()
    reader ??= module.createReader()
    try {
      const [hit] = await query(reader)
      return hit
    } catch (error) {
      if (!(error instanceof module.MapUnavailable)) throw error
      // Keep the installed place map usable offline.
    }
  }
  return {
    forward: (input: string, signal?: AbortSignal) => wait(first(db => db.geocode(input)), signal),
    reverse: (lat: number, lng: number, signal?: AbortSignal) => wait(first(db => db.reverseGeocode(lat, lng)), signal),
    clear() { reader = undefined },
  }
}

export type Addresses = ReturnType<typeof addresses>
