import { fromCell } from "./grid.ts"

export type Region = { country: string; code: string; name: string }

/** Every place: names, coordinates, sizes and regions, as build.ts packed them. */
export function openAtlas(file: ArrayBuffer) {
  const bytes = new Uint8Array(file)
  const [count, bits, namesLength, regionsLength, cellsLength] = new Uint32Array(file.slice(0, 20))
  let at = 20
  const section = (length: number) => bytes.subarray(at, (at += length))
  const text = (length: number) => new TextDecoder().decode(section(length))
  // One long string, cut on demand: a quarter of a million small strings would cost more memory than the names do.
  const names = text(namesLength)
  const ends = new Uint32Array(count)
  for (let i = 0, end = -1; i < count; i++) ends[i] = end = i === count - 1 ? names.length : names.indexOf("\n", end + 1)
  const regions: Region[] = []
  const regionOf = new Uint16Array(count)
  const cells = new Uint32Array(count)
  const lines = text(regionsLength).split("\n")
  const packed = section(cellsLength)
  // A copy, so that the file itself can be freed.
  const populations = section(count).slice()
  let i = 0
  let c = 0
  for (const line of lines) {
    const [country, code, name, size] = line.split("\t")
    let cell = 0
    for (const end = i + +size; i < end; i++) {
      let scale = 1
      let byte: number
      do {
        byte = packed[c++]
        cell += (byte & 127) * scale
        scale *= 128
      } while (byte > 127)
      cells[i] = cell
      regionOf[i] = regions.length
    }
    regions.push({ country, code, name })
  }
  return {
    count,
    names,
    ends,
    regions,
    regionOf,
    populations,
    name: (i: number) => names.slice(i ? ends[i - 1] + 1 : 0, ends[i]),
    at: (i: number) => fromCell(cells[i], bits),
  }
}
export type Atlas = ReturnType<typeof openAtlas>
