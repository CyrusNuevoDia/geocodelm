import { wait } from "./query.ts"
import type { AssetConfig, Nearby } from "./types.d.ts"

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
  forward(input: string): Promise<(Address & { country: string; region: string }) | undefined>
  reverse(lat: number, lng: number, needsPlace: boolean): Promise<{
    address?: Address & { distance: number }
    hit?: Pick<Nearby, "name" | "lat" | "lng" | "country" | "match"> & { region: string } | null
  }>
}
type Module = { createReader(): Reader; MapUnavailable: typeof Error }

export function addressLine(hit: Address) {
  return [hit.number, hit.street || hit.place].filter(Boolean).join(" ")
}

export function addresses(config: AssetConfig, load: () => Promise<Module>) {
  // A caller supplying a private data source must never contact the public map.
  if (config.r2 || config.baseUrl || config.fetch) return
  let reader: Reader | undefined
  async function lookup<T>(query: (db: Reader) => Promise<T>) {
    const module = await load()
    reader ??= module.createReader()
    try {
      return await query(reader)
    } catch (error) {
      if (!(error instanceof module.MapUnavailable)) throw error
      // Keep the installed place map usable offline.
    }
  }
  return {
    forward: (input: string, signal?: AbortSignal) => wait(lookup(db => db.forward(input)), signal),
    reverse: (lat: number, lng: number, needsPlace: boolean, signal?: AbortSignal) =>
      wait(lookup(db => db.reverse(lat, lng, needsPlace)), signal),
    clear() { reader = undefined },
  }
}

export type Addresses = ReturnType<typeof addresses>
