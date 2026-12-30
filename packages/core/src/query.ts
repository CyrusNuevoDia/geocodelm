import type { CandidateOptions } from "./types.d.ts"

export const LONGEST = 300 // letters. Nobody writes an address longer than this, and the time grows with the length.

export function query(text: string) {
  if (typeof text !== "string") throw new TypeError("Expected a string")
  return text.toWellFormed()
}

function countryCode(value: string) {
  if (typeof value !== "string" || !/^[a-z]{2}$/i.test(value)) throw new TypeError("Expected a two-letter country code")
  const code = value.toUpperCase()
  return code === "UK" ? "GB" : code
}

export function checkConfidence(value?: number) {
  if (value !== undefined && !(typeof value === "number" && value >= 0 && value <= 1)) throw new TypeError("minConfidence must be between 0 and 1")
}

export function clean<T extends CandidateOptions>(options: T): T {
  if (!options || typeof options !== "object" || Array.isArray(options)) throw new TypeError("Expected an options object")
  const { country, countries, kinds, bbox, near, radiusKm, limit, signal } = options
  if (countries !== undefined && (!Array.isArray(countries) || !countries.length)) throw new TypeError("countries must be a nonempty array")
  if (kinds !== undefined && (!Array.isArray(kinds) || !kinds.length || ![...kinds].every((k) => ["area", "country", "town", "postcode", "sight"].includes(k)))) throw new TypeError("Expected an array of place kinds")
  if (bbox !== undefined && (!Array.isArray(bbox) || bbox.length !== 4 || ![...bbox].every((x, i) => Number.isFinite(x) && Math.abs(x) <= (i % 2 ? 90 : 180)) || bbox[1] > bbox[3])) throw new TypeError("Expected [west, south, east, north] in degrees")
  if (near !== undefined && !(near && Number.isFinite(near.lat) && Number.isFinite(near.lng) && Math.abs(near.lat) <= 90 && Math.abs(near.lng) <= 180)) throw new TypeError("Expected near.lat and near.lng in degrees")
  if (radiusKm !== undefined && (!Number.isFinite(radiusKm) || radiusKm <= 0)) throw new TypeError("radiusKm must be finite and positive")
  if (limit !== undefined && !(Number.isInteger(limit) && limit >= 1 && limit <= 20)) throw new TypeError("limit must be an integer from 1 to 20")
  checkConfidence(options.minConfidence)
  signal?.throwIfAborted()
  return { ...options, country: country === undefined ? undefined : countryCode(country), countries: countries && [...new Set(Array.from(countries, countryCode))] }
}

/** Shared work never receives a caller's signal. The caller can stop waiting at any point. */
export function wait<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"))
    signal.addEventListener("abort", abort, { once: true })
    if (signal.aborted) abort()
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort))
  })
}
