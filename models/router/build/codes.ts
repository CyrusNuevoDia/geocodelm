// node models/router/build/codes.ts : which postcodes of 3 to 5 digits each country has, from GeoNames' postcode file, to datasets/packs/router/codes.bin,
// and the same as a list with no names yet (see known.ts), to datasets/packs/router/known-0.bin.
// Longer codes are left out. Their first three digits, which the reader sees anyway, already say nearly as much, and there are millions.
import { readFileSync, writeFileSync } from "node:fs"
import { brotliCompressSync } from "node:zlib"

const countries = readFileSync("datasets/geonames/countryInfo.txt", "utf8").split("\n").filter((l) => l.trim() && l[0] !== "#").map((l) => l.split("\t")[0]).sort()
const found = new Map<string, Set<number>>()
for (const line of readFileSync("datasets/geonames-postcodes/allCountries.txt", "utf8").trimEnd().split("\n")) {
  const [country, code] = line.split("\t", 2)
  const m = /^(?:[A-Z]{1,2}[- ]?)?(?:(\d{3}) (\d{2})|(\d{2})-(\d{3})|(\d{4,5})-\d{3}|(\d{4}) ?[A-Z]{2}|(\d{3,5})(?: CEDEX.*| SP .*)?)$/.exec(code)
  const digits = m?.slice(1).filter(Boolean).join("")
  if (!digits || !countries.includes(country)) continue
  const key = `${country} ${digits.length}`
  ;(found.get(key) ?? found.set(key, new Set()).get(key)!).add(+digits)
}
// For each country and length: country, digits, how many (u16), then the steps from one code to the next, 7 bits a byte.
const out: number[] = []
const sizes: string[] = []
for (const [key, set] of [...found].sort()) {
  const [country, digits] = key.split(" ")
  if (set.size > 65_535) continue
  const part = [countries.indexOf(country), +digits, set.size & 255, set.size >> 8]
  let last = -1
  for (const code of [...set].sort((a, b) => a - b)) {
    let step = code - last - 1
    for (; step > 127; step >>= 7) part.push((step & 127) | 128)
    part.push(step)
    last = code
  }
  out.push(...part)
  sizes.push(`${key} ${set.size} ${brotliCompressSync(Uint8Array.from(part)).length}`)
}
writeFileSync("datasets/packs/router/codes.bin", Uint8Array.from(out))
writeFileSync("datasets/packs/router/known-0.bin", Buffer.concat([new Uint8Array(Uint32Array.of(out.length).buffer), Uint8Array.from(out), new Uint8Array(Uint32Array.of(1, 0).buffer), new Uint8Array(2)]))
console.log(sizes.join(", "), `\n${out.length} bytes, ${brotliCompressSync(Uint8Array.from(out)).length} after brotli`)
