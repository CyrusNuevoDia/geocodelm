// The simplest thing that could work, as the baseline to beat: English names from GeoNames' two small tables, "a, b" as a position,
// and forward/both for the rest. It gives no extents, and takes the middle from the forward package's own guess.
import { readFileSync } from "node:fs"
import { open as openForward } from "../../../forward/both/10mb/dist/index.js"
import { DATA, fold, type Options } from "./shared.ts"

const table = (file: string) => readFileSync(`${DATA}/geonames/${file}`, "utf8").trimEnd().split("\n").filter((l) => !l.startsWith("#")).map((l) => l.split("\t"))

export async function open() {
  const forward = await openForward()
  const areas = new Map<string, { kind: string; name: string; region: string | null; country: string }>()
  for (const [code, name] of table("admin1CodesASCII.txt")) if (!areas.has(fold(name))) areas.set(fold(name), { kind: "region", name, region: name, country: code.split(".")[0] })
  for (const [country, iso3, , , name] of table("countryInfo.txt")) for (const n of [name, iso3]) areas.set(fold(n), { kind: "country", name, region: null, country })
  return {
    forward(text: string, _options?: Options) {
      const [, lat, lng] = /^\s*(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)\s*$/.exec(text)?.map(Number) ?? []
      if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { kind: "point", name: "", region: null, country: null, lat, lng, confidence: 1 }
      const hit = forward.forward(text)
      const area = areas.get(fold(text))
      return area ? { lat: hit?.lat ?? 0, lng: hit?.lng ?? 0, confidence: 1, ...area } : hit
    },
  }
}
