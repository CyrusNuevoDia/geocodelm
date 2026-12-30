import { openSuggestIndex, type SuggestIndex } from "../../../models/autocomplete/index.ts"
import { wait } from "../../core/src/query.ts"
import { finishSuggestions, globalSuggestions } from "../../core/src/suggestions.ts"
import type { Options, SuggestOptions } from "../../core/src/types.d.ts"

// The standalone picker owns one index, with no router or country-pack dependencies.
export function connectAutocomplete(read: () => Promise<ArrayBuffer>, clear: () => Promise<void>) {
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
      return result ? finishSuggestions(result) : []
    },
    async preload({ signal }: Pick<Options, "signal"> = {}) {
      signal?.throwIfAborted()
      await wait(load(), signal)
    },
    clearCache() {
      loading = undefined
      return clear()
    },
  }
}
