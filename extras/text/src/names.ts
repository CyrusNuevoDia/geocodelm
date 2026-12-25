import { fromCell } from "../../../forward/table/src/grid.ts"
import { parseReadings } from "../../../forward/table/src/sounds.ts"
import { abbreviate, fold, isForeign, romanise } from "../../../forward/table/src/text.ts"
import { openHints } from "../../../forward/table/src/words.ts"

export type Town = { name: string; region: string; country: string; lat: number; lng: number }
/** `main` is false for another name of the place. `size` is the base-2 logarithm of its population. `written` says whether the place is
 * known to be written in just these Chinese characters, since many names sound alike, and is missing where nobody can tell. */
export type Holder = { id: number; main: boolean; size: number; written?: boolean }
/** What the rest needs to know about names. A package can offer this itself (NOTES.md), and otherwise `readNames` makes it from the package's files. */
export type Names = {
  /** Every place with exactly this name, biggest first. */
  find(text: string): Holder[]
  /** Whether `find` can tell how a name is written. A small package has no room for that. */
  tells: boolean
  town(id: number): Town
  /** The regions and countries this text can mean, or nothing. */
  area(text: string): Set<number> | undefined
  inside(id: number, area: Set<number>): boolean
  isCountry(area: number): boolean
  /** The country an area is, or is in. */
  countryOf(area: number): string
}

/** Another name of a big place against the main name of a smaller one, in doublings of population. */
const OTHER_NAME = 3
/** How much a place deserves to be meant by its name, in doublings of population. */
export const standing = ({ size, main, written }: Holder) => Math.max(size, 7) - (main ? 0 : OTHER_NAME) + (written ? 30 : 0)
export const biggest = (holders: Holder[]) => holders.toSorted((a, b) => standing(b) - standing(a))

const PLACES = 2 ** 18
const [MAIN, LATIN, FOREIGN] = [0, 1, 2]

const start = 0x811c9dc5
const step = (h: number, code: number) => Math.imul(h ^ code, 0x01000193)
/** The low bits of the loop above are poor, so mix once more. */
const finish = (h: number) => (Math.imul(h ^ (h >>> 15), 0x85ebca6b) ^ (h >>> 13)) >>> 0
function hash(key: string) {
  let h = start
  for (let i = 0; i < key.length; i++) h = step(h, key.charCodeAt(i))
  return finish(h)
}

/** The names that forward/both remembers as hashes. For Chinese characters the hash is of the characters themselves (encoder/src/memory.ts). */
function readMemory(file: ArrayBuffer, places: number) {
  const [count, soundBits, planes] = new Uint32Array(file, 0, 3)
  const bytes = new Uint8Array(file, 20)
  const owners = new Uint32Array(count)
  const starts = new Uint32Array(2 ** soundBits + 1)
  for (let i = 0, value = 0; i < count; i++) {
    let gap = 0
    for (let p = planes - 1; p >= 0; p--) gap = gap * 256 + bytes[p * count + i]
    value += gap
    const sound = Math.floor(value / places)
    owners[i] = value - sound * places
    starts[sound + 1]++
  }
  for (let h = 0; h < 2 ** soundBits; h++) starts[h + 1] += starts[h]
  return (text: string) => {
    let h = start
    for (let i = 0; i < text.length; i++) h = step(h, text.charCodeAt(i))
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
    const sound = ((h ^ (h >>> 16)) >>> 0) >>> (32 - soundBits)
    return owners.subarray(starts[sound], starts[sound + 1])
  }
}

/** Reads the files that forward/both ships: every name as a hash, sorted, eight bytes each. */
export function readNames(files: Record<string, ArrayBuffer>): Names {
  const file = files["places.bin"]
  const bytes = new Uint8Array(file)
  const [count, bits, namesLength, regionsLength, cellsLength] = new Uint32Array(file.slice(0, 20))
  let at = 20
  const section = (length: number) => bytes.slice(at, (at += length))
  const names = section(namesLength)
  const regionLines = new TextDecoder().decode(section(regionsLength)).split("\n").map((line) => line.split("\t"))
  const packed = section(cellsLength)
  const sizes = section(count)
  const aliases = new Uint8Array(files["aliases.txt"])
  const sounds = new TextDecoder().decode(files["chinese.txt"] ?? files["sounds.txt"])
  const chinese = parseReadings(files["chinese.txt"] ? sounds : sounds.split("\n\n\n")[1])
  const readHan = (han: string) => chinese.get(han) ?? ""

  const memory = files["memory.bin"]
  // Packages short of room keep an almost empty memory, which can't tell anyone that a name is wrong.
  const remembered = memory && new Uint32Array(memory, 0, 1)[0] > count * 2 ? readMemory(memory, count) : undefined

  const regions = regionLines.map(([country, code, name]) => ({ country, code, name }))
  const regionOf = new Uint16Array(count)
  const cells = new Uint32Array(count)
  for (let r = 0, i = 0, c = 0; r < regions.length; r++)
    for (let cell = 0, end = i + +regionLines[r][3]; i < end; i++) {
      let scale = 1
      let byte: number
      do {
        byte = packed[c++]
        cell += (byte & 127) * scale
        scale *= 128
      } while (byte > 127)
      cells[i] = cell
      regionOf[i] = r
    }

  // Hash, place and kind share a number, so that sorting needs no index beside it.
  let entries = new Float64Array(1 << 20)
  let used = 0
  const add = (h: number, place: number, kind: number) => {
    if (used === entries.length) {
      const wider = new Float64Array(used * 2)
      wider.set(entries)
      entries = wider
    }
    entries[used++] = (h * PLACES + place) * 4 + kind
  }
  const starts = new Uint32Array(count + 1)
  for (let i = 0, from = 0; i < count; i++) {
    let end = names.indexOf(10, from)
    if (end < 0) end = names.length
    starts[i + 1] = end + 1
    const name = new TextDecoder().decode(names.subarray(from, end))
    const key = fold(name)
    for (const text of new Set([key, abbreviate(key), fold(name, true)])) add(hash(text), i, MAIN)
    from = end + 1
  }
  for (let i = 0, place = 0, h = start, length = 0, kind = LATIN; i < aliases.length; i++) {
    const code = aliases[i]
    if (code > 10) {
      h = step(h, code)
      length++
      continue
    }
    if (length) add(finish(h), place, kind)
    // An empty name separates those in Latin letters from those that were romanised.
    else if (code === 9) kind = FOREIGN
    h = start
    length = 0
    if (code === 10) [place, kind] = [place + 1, LATIN]
  }
  entries = entries.slice(0, used).sort()

  const countries = [...new Set(regions.map((r) => r.country))]
  const hints = openHints(regions, countries, readHan)
  const countryOf = regions.map((r) => regions.length + countries.indexOf(r.country))

  return {
    tells: !!remembered,
    find(text) {
      const foreign = isForeign(text)
      const key = foreign ? romanise(text, readHan) : fold(text)
      const found = new Map<number, Holder>()
      if (key.length < 2) return []
      for (const form of new Set([key, abbreviate(key)])) {
        const wanted = hash(form)
        const least = wanted * PLACES * 4
        let [low, high] = [0, used]
        while (low < high) {
          const middle = (low + high) >> 1
          if (entries[middle] < least) low = middle + 1
          else high = middle
        }
        for (; low < used && entries[low] < least + PLACES * 4; low++) {
          const rest = entries[low] - least
          const kind = rest % 4
          const id = (rest - kind) / 4
          // "Hope" isn't a town just because a Cyrillic name sounds like it. The other way round, "Самара" is stored as Samara.
          if (!foreign && kind === FOREIGN) continue
          if (!found.get(id)?.main) found.set(id, { id, main: foreign || kind === MAIN, size: sizes[id] / 8 })
        }
      }
      const holders = [...found.values()].sort((a, b) => b.size - a.size)
      if (!holders.length || !remembered || !/^\p{sc=Han}+$/u.test(text)) return holders
      const owners = remembered(text)
      for (const holder of holders) holder.written = owners.includes(holder.id)
      return holders.sort((a, b) => +b.written! - +a.written!)
    },
    town(id) {
      const [lat, lng] = fromCell(cells[id], bits)
      const { country, name: region } = regions[regionOf[id]]
      return { name: new TextDecoder().decode(names.subarray(starts[id], starts[id + 1] - 1)), region, country, lat, lng }
    },
    area(text) {
      const key = romanise(text, readHan)
      return hints.get(key) ?? hints.get(abbreviate(key))
    },
    isCountry: (area) => area >= regions.length,
    countryOf: (area) => countries[area - regions.length] ?? regions[area].country,
    inside: (id, area) => area.has(regionOf[id]) || area.has(countryOf[regionOf[id]]),
  }
}
