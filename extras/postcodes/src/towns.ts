import { sizeOf } from "../../../forward/table/src/grid.ts"

/** Town names in Latin letters, folded: no accents, no punctuation, and "saint" in full. */
export const fold = (s: string) =>
  s.normalize("NFKD").replace(/\p{M}/gu, "").normalize("NFC").toLowerCase().replace(/œ/g, "oe").replace(/ß/g, "ss").replace(/ł/g, "l").replace(/ø/g, "o").replace(/æ/g, "ae").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\bst\b/g, "saint").replace(/\bste\b/g, "sainte")

/** The same, with a letter of its own for hyphens and apostrophes inside a word, so that "Wailly" isn't found in "Wailly-Beaucamp". Positions agree with fold's. */
export const JOINT = "\ua7f7"
export const foldJoined = (s: string) => fold(s.replace(/(?<=\p{L})['’-](?=\p{L})/gu, JOINT))

export type Town = { name: string; region: string; lat: number; lng: number; population: number }
export type Towns = {
  /** Every place of one country within `km` of a point. */
  (country: string, lat: number, lng: number, km: number): Town[]
  /** Every name of a country, to tell how it spells them. */
  names?: (country: string) => string[]
}

/**
 * Reads the places.bin of forward/both, or names.txt and places.bin of forward/table. Nothing is unpacked before the first question, and then
 * only the countries asked about.
 */
export function openTowns(places: ArrayBuffer, names?: ArrayBuffer): Towns {
  const [count, , namesLength] = new Uint32Array(places, 0, 3)
  if (!names && namesLength < count) throw new Error("This places.bin has its names in names.txt")
  let read: Required<Towns> | undefined
  const towns = () => (read ??= unpackTowns(places, names))
  return Object.assign((...question: Parameters<Towns>) => towns()(...question), { names: (country: string) => towns().names(country) })
}

function unpackTowns(places: ArrayBuffer, names?: ArrayBuffer): Required<Towns> {
  const [count, bits, first, regionsLength, cellsLength] = new Uint32Array(places, 0, 5)
  const bytes = new Uint8Array(places, 20)
  const namesBytes = names ? new Uint8Array(names) : bytes.subarray(0, first)
  const rest = bytes.subarray(names ? 0 : first)
  const cells = rest.subarray(regionsLength, regionsLength + cellsLength)
  const populations = rest.subarray(regionsLength + cellsLength)
  // Places come by region, so a country is a few stretches of the list. Every name and cell is one after the other, so all have to be passed once.
  const starts = new Uint32Array(count + 1)
  for (let i = 0, at = 0; at < namesBytes.length && i < count; ) if (namesBytes[at++] === 10) starts[++i] = at
  starts[count] = namesBytes.length + (namesBytes[namesBytes.length - 1] === 10 ? 0 : 1)
  type Stretch = { from: number; to: number; at: number; name: string }
  const countries = new Map<string, Stretch[]>()
  let i = 0, at = 0
  for (const line of new TextDecoder().decode(rest.subarray(0, regionsLength)).split("\n")) {
    const [country, , name, size] = line.split("\t")
    const stretch = { from: i, to: i + +size, at, name }
    countries.get(country)?.push(stretch) ?? countries.set(country, [stretch])
    while (i < stretch.to) if (cells[at++] < 128) i++
  }
  const lat = new Float32Array(count), lng = new Float32Array(count)
  const unpacked = new Set<string>()
  /** The grid's cells follow a Hilbert curve. This is fromCell in forward/table/src/grid.ts without an array for each place. */
  function unpack(country: string) {
    unpacked.add(country)
    const n = 1 << bits
    for (const { from, to, at } of countries.get(country) ?? []) for (let i = from, c = at, cell = 0; i < to; i++) {
      for (let scale = 1, byte = 128; byte > 127; scale *= 128) cell += ((byte = cells[c++]) & 127) * scale
      let x = 0, y = 0
      for (let s = 1, d = cell; s < n; s <<= 1, d >>= 2) {
        const right = (d >> 1) & 1, up = (d & 1) ^ right
        if (!up) { const swap = right ? s - 1 - x : x; x = right ? s - 1 - y : y; y = swap }
        x += s * right
        y += s * up
      }
      lat[i] = ((y + 0.5) / n) * 180 - 90
      lng[i] = ((x + 0.5) / n) * 360 - 180
    }
  }
  const decoder = new TextDecoder()
  const nameOf = (i: number) => decoder.decode(namesBytes.subarray(starts[i], starts[i + 1] - 1))
  function near(country: string, y: number, x: number, km: number) {
    if (!unpacked.has(country)) unpack(country)
    const found: Town[] = []
    const high = km / 111.2, wide = high / Math.max(0.05, Math.cos((y * Math.PI) / 180))
    for (const { from, to, name } of countries.get(country) ?? [])
      for (let i = from; i < to; i++)
        if (Math.abs(lat[i] - y) <= high && Math.abs(lng[i] - x) <= wide)
          found.push({ name: nameOf(i), region: name, lat: lat[i], lng: lng[i], population: sizeOf(populations[i], names ? first : 8) })
    return found
  }
  return Object.assign(near, {
    names: (country: string) => (countries.get(country) ?? []).flatMap(({ from, to }) => decoder.decode(namesBytes.subarray(starts[from], starts[to] - 1)).split("\n")),
  })
}
