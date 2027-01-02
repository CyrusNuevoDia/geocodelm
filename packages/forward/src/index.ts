import type { GeocoderConfig } from "../../core/src/types.d.ts"
import { connect, type Files } from "./geocoder.ts"

type Assets = Pick<Files, "addresses" | "countries" | "sizes" | "clear" | "reverse" | "worldLookup"> & {
  world: NonNullable<Files["world"]>
  apart: string[]
  read(name: string): Promise<ArrayBuffer>
}

// The bundle supplies platform-specific readers and the list of installed countries.
export function createSDK(assets: Assets, config: GeocoderConfig, budget: number) {
  const { read, apart, countries, ...engines } = assets
  return connect({
    ...engines,
    countries,
    router: () => read("router"),
    cities: () => read("cities"),
    words: () => read("words"),
    index: () => read("index"),
    rare: () => read("rare"),
    suggest: () => read("suggest"),
    pack: code => countries.includes(code) ? read(code) : undefined,
    apart: code => apart.includes(code) ? read(code + "-sights") : undefined,
  }, budget, config)
}
