import { clean } from "../../core/src/query.ts"
import type { BatchOptions, BatchQuery, Options, Place, QueryInput } from "../../core/src/types.d.ts"
import { normalizeInput, zipPlus4 } from "./address.ts"

function isBatchWrapper(row: BatchQuery): row is Exclude<BatchQuery, QueryInput> {
  return typeof row === "object" && row !== null && ("query" in row || "text" in row || "options" in row)
}

function batchKey(input: QueryInput, opts: Options, signalId?: number) {
  const { country, countries, kinds, bbox, near, radiusKm, language, minConfidence } = opts
  // Keep ZIP+4 distinct from an unscoped five-digit number while ignoring delivery routes.
  const zip = typeof input === "string" && (!country || country === "US") && zipPlus4.test(input)
  const fields = typeof input === "string"
    ? [zip ? input.replace(zipPlus4, "$1") : input]
    : [input.street, input.city, input.locality, input.region, input.postcode, input.country]
  // Both the model (e.g. airport codes) and a caller's fallback can distinguish case.
  return JSON.stringify([fields, zip, country, countries, kinds, bbox, near?.lat, near?.lng, radiusKm, language, minConfidence, signalId])
}

export async function geocodeBatch(
  forward: (input: QueryInput, options: Options) => Promise<Place | null>,
  room: number,
  queries: readonly BatchQuery[],
  options: BatchOptions = {},
) {
  const { concurrency = 8, ...defaults } = clean(options)
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw new TypeError("concurrency must be a positive integer")
  if (!Array.isArray(queries)) throw new TypeError("queries must be an array")
  const result: (Place | null)[] = new Array(queries.length)
  // Keep settled promises too. Different cancellation scopes must never share a lookup.
  const cache = new Map<string, Promise<Place | null>>()
  const signals = new Map<AbortSignal, number>()
  let next = 0
  async function run() {
    while (next < queries.length) {
      defaults.signal?.throwIfAborted()
      const i = next++, row = queries[i]
      let input: QueryInput, overrides: Options | undefined
      if (isBatchWrapper(row)) {
        input = "query" in row ? row.query : row.text
        if (input === undefined) throw new TypeError("Expected a batch query or text")
        overrides = row.options
      } else input = row
      const signal = overrides?.signal ?? defaults.signal
      const opts = overrides ? clean({ ...defaults, ...overrides, signal }) : defaults
      const normalized = normalizeInput(input, opts)
      if (normalized === null) {
        result[i] = null
        continue
      }
      if (signal && !signals.has(signal)) signals.set(signal, signals.size)
      const key = batchKey(normalized, opts, signal && signals.get(signal))
      let work = cache.get(key)
      if (!work) {
        if (defaults.signal && signal && signal !== defaults.signal) opts.signal = AbortSignal.any([defaults.signal, signal])
        work = forward(normalized, opts)
        cache.set(key, work)
      }
      const hit = await work
      result[i] = hit && { ...hit, matchCode: { ...hit.matchCode }, viewport: [...hit.viewport] }
    }
  }
  await Promise.all(Array.from({ length: Math.min(room <= 60e6 ? 1 : concurrency, queries.length) }, run))
  return result
}
