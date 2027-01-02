import type { Addresses } from "../../core/src/addresses.ts"
import { connectReverse } from "./reverse.ts"

type OpenMap = Parameters<typeof connectReverse>[0]

export function createReverseGeocoder(open: OpenMap, clear: () => Promise<void>, addresses?: Addresses) {
  let sdk = connectReverse(open, { addresses })
  return {
    reverseGeocode: (...args: Parameters<typeof sdk.reverseGeocode>) => sdk.reverseGeocode(...args),
    reverseGeocodeBatch: (...args: Parameters<typeof sdk.reverseGeocodeBatch>) => sdk.reverseGeocodeBatch(...args),
    preload: (opts?: Parameters<typeof sdk.preload>[0]) => sdk.preload(opts),
    clearCache() { addresses?.clear(); sdk = connectReverse(open, { addresses }); return clear() },
  }
}
