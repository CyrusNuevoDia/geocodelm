import type { Pack } from "../engine/index.ts"

/**
 * East Asian packs with the region names that `apply.ts` put into their header, for the packs of Korea, Hong Kong, Macau and Taiwan. All others come back as they are.
 * The same inside the reader: `regions` from the header into the store, and in models/countries/rules/asia/open.ts `region: store.regions?.[shown] ?? shown`.
 */
export function withRegions(buffer: ArrayBuffer, pack: Pack): Pack {
  const view = new DataView(buffer)
  if (view.getUint32(0) !== 0x41534941) return pack
  const { regions }: { regions?: Record<string, string> } = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, view.getUint32(4, true))))
  if (!regions) return pack
  const shown = (region: string | null) => (region && regions[region]) ?? region
  return { ...pack, regionAt: (lat, lng) => shown(pack.regionAt(lat, lng)), find: (text, limit) => pack.find(text, limit).map((f) => ({ ...f, region: shown(f.region) })) }
}
