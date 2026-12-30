import { plain } from "../../core/src/spelling.ts"
import type { GeocoderConfig, Options } from "../../core/src/types.d.ts"
import { calibrate, type GateAnswer } from "./ranking.ts"

/** Below this the packs aren't sure enough, and the world package is asked too. */
export const UNSURE = 0.9
/** An answer less likely than this is none. */
export const LEAST = 0.2
/** The same when the caller names the country. Some packs' confidences are too low, and a cut at 0.2 would cost 0.7 points of the towns. */
const LEAST_GIVEN = 0.05

export function threshold(options: Options, config: GeocoderConfig) {
  return options.minConfidence ?? config.minConfidence ?? (options.country ? LEAST_GIVEN : LEAST)
}

// Keep the pack's own uncertainty when we can account for the whole name.
// Coverage alone can match a person's first and last names to two places.
export function confidenceFor(text: string, answer: GateAnswer, weights?: number[]) {
  const { kind, evidence, confidence, covered, isGivenCountry } = answer
  if (isGivenCountry && evidence?.codeOnly && evidence.exact && evidence.postcode) {
    // A formatted leading postal code is stronger evidence than an arbitrary
    // number after a label like "Client". Require the actual stored code.
    const leading = /^(\d+[- ]\d+)\s+\p{L}/u.exec(text.trim())
    if (leading && leading[1].replace(/[- ]/, "") === evidence.postcode) return confidence
  }
  if (covered === 1 && evidence?.edits === 0 && (kind === "area" || kind === "town")) {
    const query = plain(text), name = plain(answer.name)
    if (kind === "area") {
      if (evidence.exact && query === name) return confidence
      // Packs expand municipal names (e.g. Township). Extending this to towns
      // would let product numbers beginning with "model" match Model Town.
      const municipality = isGivenCountry && confidence >= UNSURE && /^(.+) \d{4,6}$/.exec(query)
      if (municipality && name.startsWith(municipality[1] + " ")) return confidence
    }
    // Transport suffixes may have been stripped from the settlement name.
    if (evidence.exact && query.startsWith(name + " ") && /^(?:international airport|airport|airfield|airpark|heliport|station|hauptbahnhof)$/.test(query.slice(name.length + 1)))
      return confidence
  }
  return calibrate(text, answer, weights)
}
