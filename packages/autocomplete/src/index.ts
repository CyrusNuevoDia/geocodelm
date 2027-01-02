import { openSuggestIndex, type SuggestIndex } from "../../../models/autocomplete/index.ts"
import type { Address } from "../../core/src/addresses.ts"
import { describe, kilometres } from "../../core/src/places.ts"
import { plain } from "../../core/src/spelling.ts"
import { wait } from "../../core/src/query.ts"
import { finishSuggestions, globalSuggestions } from "../../core/src/suggestions.ts"
import type { Options, SuggestOptions } from "../../core/src/types.d.ts"

// The standalone picker owns one index, with no router or country-pack dependencies.
type Picker = (street: string, city: string) => Promise<Address[]>
export function connectAutocomplete(read: () => Promise<ArrayBuffer>, clear: () => Promise<void>,
  open?: () => Promise<{ createPicker(): Picker }>) {
  let picker: Picker | undefined
  let loading: Promise<SuggestIndex> | undefined
  function load() {
    if (loading) return loading
    const work = read().then(openSuggestIndex).catch(error => {
      if (loading === work) loading = undefined
      throw error
    })
    return loading = work
  }
  return {
    async suggest(input: string, options: SuggestOptions = {}) {
      const result = await globalSuggestions(input, options, load)
      if (!result) return []
      const match = open && /^(\d\S*)\s+([^,]+),\s*([^,]+)$/.exec(result.raw.trim())
      if (!match) return finishSuggestions(result)
      const [, number, street, city] = match
      const { opts, limit } = result
      const local = await globalSuggestions(city, { ...opts, bbox: undefined, radiusKm: undefined, kinds: ["town"] }, load)
      const town = local && finishSuggestions(local).find(hit => plain(hit.name) === plain(city))
      if (!town || (opts.kinds && !opts.kinds.includes(town.kind))) return []
      picker ??= (await open()).createPicker()
      const rows = await wait(picker(street, town.name), opts.signal)
      const hits = []
      for (const row of rows) {
        if (!row.number.startsWith(number) || row.city !== town.name || plain(row.street) !== plain(street)) continue
        const { lat, lon: lng } = row
        const [w, s, e, n] = opts.bbox ?? [-180, -90, 180, 90]
        if (lat < s || lat > n || (w <= e ? lng < w || lng > e : lng < w && lng > e)) continue
        if (kilometres(town, { lat, lng }) > 100) continue
        if (opts.near && opts.radiusKm && kilometres(opts.near, { lat, lng }) > opts.radiusKm) continue
        const name = row.number + " " + row.street
        const place = describe({ ...town, name, lat, lng, postcode: row.postcode }, opts)
        hits.push({ ...town, ...place, lat, lng, name, formatted: name + ", " + town.formatted,
          id: "address:" + lat + "," + lng + ":" + name, highlights: [] })
      }
      hits.sort((a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name))
      return hits.slice(0, limit)
    },
    async preload({ signal }: Pick<Options, "signal"> = {}) {
      signal?.throwIfAborted()
      await wait(load(), signal)
    },
    clearCache() {
      loading = undefined
      picker = undefined
      return clear()
    },
  }
}
