import {
  applyContextFilter, dedupeSuggestions, foldSuggest, highlightMatch, parseSuggestQuery, querySuggestIndex,
  type SuggestCandidate, type SuggestIndex,
} from "../../../models/autocomplete/index.ts"
import { describe, matchCode, type Entity } from "./places.ts"
import { clean, LONGEST, query, wait } from "./query.ts"
import { isOneEdit, softC } from "./spelling.ts"
import type { Suggestion, SuggestOptions } from "./types.d.ts"

export type Ranked = SuggestCandidate & { matchedBy: Suggestion["matchedBy"]; evidence?: Entity["evidence"] }

export async function globalSuggestions(input: string, options: SuggestOptions, load: () => Promise<SuggestIndex>) {
  const raw = query(input)
  const opts = clean(options)
  if (raw.length > LONGEST) return
  const parsed = parseSuggestQuery(raw)
  const prefix = parsed.placeRaw
  if (!parsed.placePrefix) return
  const { country, countries, limit = 5, signal, kinds, bbox, near } = opts
  if (country && countries && !countries.includes(country)) return
  const pool = parsed.contextPrefix ? Math.max(60, limit * 10) : limit * 2
  const global = await wait(load(), signal)
  const filters = {
    limit: Math.max(20, pool),
    countries: country ? new Set([country]) : countries && new Set(countries),
    kinds: kinds && new Set(kinds), bbox, near, radiusKm: opts.radiusKm,
  }
  const hits: Ranked[] = querySuggestIndex(global, parsed, filters).map(hit => {
    // The index can recover both errors itself. Preserve the same evidence
    // as the retry below when a soft C and a dropped letter explain the name.
    const typed = parsed.placePrefix
    const corrected = hit.kind === "town" && hit.spelling !== "alias" && typed.length >= 8 && softC.test(typed) &&
      foldSuggest(hit.name).length === typed.length + 1 && isOneEdit(typed.replace(softC, "c"), foldSuggest(hit.name))
    return { ...hit, matchedBy: "global", evidence: corrected ? { exact: false, edits: 2 } : undefined }
  })
  // A soft C written as S can coincide with a dropped letter. Retry only on
  // long misses so short prefixes never gain a second edit.
  if (!hits.length && parsed.placePrefix.length >= 8 && softC.test(parsed.placePrefix)) {
    const placePrefix = parsed.placePrefix.replace(softC, "c")
    for (const hit of querySuggestIndex(global, { ...parsed, placePrefix }, filters)) {
      const target = foldSuggest(hit.name)
      if (hit.kind !== "town" || hit.spelling === "alias" || target.length !== placePrefix.length + 1 || !isOneEdit(placePrefix, target)) continue
      hits.push({ ...hit, matchedBy: "global", highlights: [], evidence: { exact: false, edits: 2 } })
    }
  }
  return { raw, opts, prefix, parsed, pool, hits, limit }
}

export function finishSuggestions({ raw, opts, hits, parsed, limit }: NonNullable<Awaited<ReturnType<typeof globalSuggestions>>>) {
  const kept = dedupeSuggestions(applyContextFilter(hits, parsed.contextPrefix), limit)
  return kept.map(hit => {
    if (hit.locate) hit.region = hit.locate()
    const highlights = hit.highlights ?? highlightMatch(hit.name, parsed.placeRaw)
    return { ...describe(hit, opts), matchCode: matchCode(raw, hit, opts), highlights, score: hit.score, matchedBy: hit.matchedBy }
  })
}
