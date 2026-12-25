type Files = Record<string, ArrayBuffer | WebAssembly.Module>
type Exports = {
  memory: WebAssembly.Memory
  __wasm_call_ctors(): void
  reserve(bytes: number): number
  room(bytes: number): number
  open(names: number): number
  table(which: number): number
  count(which: number): number
  locate(lats: number, lngs: number, count: number, town: number, region: number, country: number): void
}
type Town = { name: string; region: string; country: string; lat: number; lng: number; population: number }

// Set by build/package.sh.
declare const NAMES: boolean // the 5 and 10 MB packages keep their names in a file of their own
declare const CITY_RIGHT: number // how often a city was right on my tuning points, and how often a region was
declare const REGION_RIGHT: number
const CIRCLE_GUESS = 0.5 // not measured: the benchmark has no answers for cities without an area
const BATCH = 65536
const HEAD = 56 // bytes, as in file.h
const MIDDLE = 9 // as in towns.h
const NEARBY_KM = 30
const countryNames = new Intl.DisplayNames(["en"], { type: "region" }) // the Vatican has no regions to name

/** Names are stored in lower case. A 1 marks a letter whose case isn't the usual one for its place in the word. */
const capitals = (name: string) =>
  name.replace(/(?<=^|[ \-'’‘ʻ(/.])(\x01?)([^])|\x01([^])/g, (_, mark, first, inner) => {
    const letter = inner ?? first
    const capital = letter.toUpperCase()
    return (inner || !mark) && capital.length === 1 ? capital : letter
  })

export async function open() {
  const names = ["map.bin", "map.wasm", ...(NAMES ? ["names.bin"] : [])]
  const read = import.meta.url.startsWith("file:")
    ? await import("node:fs").then((fs) => async (url: URL) => new Uint8Array(fs.readFileSync(url)).buffer)
    : (url: URL) => fetch(url).then((r) => r.arrayBuffer())
  const files = await Promise.all(names.map((name) => read(new URL(name, import.meta.url))))
  return create(Object.fromEntries(names.map((name, i) => [name, files[i]])))
}

/** Takes the files of dist/. Workers can't compile WASM at run time, so there "map.wasm" is the imported module. */
export async function create(files: Files) {
  const code = files["map.wasm"]
  const instance = code instanceof WebAssembly.Module ? await WebAssembly.instantiate(code) : (await WebAssembly.instantiate(code)).instance
  const wasm = instance.exports as unknown as Exports
  wasm.__wasm_call_ctors()
  const put = (at: number, bytes: Uint8Array) => (new Uint8Array(wasm.memory.buffer, at).set(bytes), at)
  const [file, plain] = ["map.bin", "names.bin"].map((name) => new Uint8Array((files[name] as ArrayBuffer) ?? 0))
  const names = plain.length && put(wasm.reserve(plain.length), plain)
  put(wasm.table(7), file.subarray(0, HEAD))
  put(wasm.room(file.length), file)
  const towns = wasm.open(names)
  const inAreas = towns - wasm.count(4) // the rest are cities known only by a circle
  const batch = wasm.reserve(BATCH * 28)

  // Memory no longer grows from here on, so views stay valid.
  const { buffer } = wasm.memory
  const view = (which: number, length: number) => new Int32Array(buffer, wasm.table(which), length)
  const labels = wasm.count(0)
  const facts = view(0, labels * 4) // name, population, x, y
  const kinds = view(1, labels * 2) // region, kind
  const letters = new Uint8Array(buffer, wasm.table(2))
  const regionNames = view(3, wasm.count(1))
  const countryCodes = view(4, wasm.count(2))
  const countryOf = view(5, wasm.count(1))
  const townOf = view(6, labels)
  const labelOf = new Int32Array(towns)
  for (let l = 0; l < labels; l++) if (townOf[l] >= 0) labelOf[townOf[l]] = l

  const decoder = new TextDecoder()
  const text = (start: number) => capitals(decoder.decode(letters.subarray(start, letters.indexOf(0, start))))
  const lats = new Float64Array(buffer, batch, BATCH)
  const lngs = new Float64Array(buffer, batch + BATCH * 8, BATCH)
  const found = [16, 20, 24].map((offset) => new Int32Array(buffer, batch + BATCH * offset, BATCH))

  const locate = (count: number) => wasm.locate(batch, batch + BATCH * 8, count, batch + BATCH * 16, batch + BATCH * 20, batch + BATCH * 24)
  const region = (id: number) => (id < 0 ? "" : text(regionNames[id]))
  const country = (id: number) => (id < 0 ? "" : text(countryCodes[id]))

  function town(id: number): Town {
    const label = labelOf[id]
    const inside = kinds[label * 2]
    const [name, steps, x, y] = facts.subarray(label * 4, label * 4 + 4)
    return { name: text(name), region: region(inside), country: country(countryOf[inside]), lat: y / 2000 - 90, lng: x / 2000 - 180, population: rounded(steps) }
  }

  /** The town of this country whose centre is closest, if there's one within reach. */
  function nearest(lat: number, lng: number, inCountry: number) {
    const x = (lng + 180) * 2000
    const y = (lat + 90) * 2000
    const shrink = Math.cos((lat * Math.PI) / 180) ** 2
    let best = (NEARBY_KM * 2000) / 111.2
    best *= best
    let id = -1
    for (let i = 0; i < towns; i++) {
      const at = labelOf[i] * 4
      const far = (facts[at + 2] - x) ** 2 * shrink + (facts[at + 3] - y) ** 2
      if (far < best && countryOf[kinds[labelOf[i] * 2]] === inCountry) [best, id] = [far, i]
    }
    return id < 0 ? null : town(id)
  }

  return {
    towns,
    town,
    /**
     * Null at sea. `match` says what `name` is: "inside" is the town, municipality or district whose area holds the point,
     * "near" the closest town of the same country, and "region" the region or country, where no town is within 30 km.
     * `city` is `name` again, or null in no town. A city without an area, such as Karachi, has a circle for one. So has the
     * middle of a city whose centre is in an area named after a district, such as Zhengzhou.
     */
    reverse(lat: number, lng: number) {
      lats[0] = lat
      lngs[0] = lng
      locate(1)
      const [[townId], [regionId], [countryId]] = found
      if (countryId < 0) return null
      const city = townId < 0 ? null : town(townId)
      const place = city ?? nearest(lat, lng, countryId)
      const where = { region: region(regionId), country: country(countryId) }
      return {
        lat: place?.lat ?? lat,
        lng: place?.lng ?? lng,
        name: place?.name ?? (where.region || countryNames.of(where.country) || where.country),
        city: city && city.name,
        ...where,
        match: city ? "inside" : place ? "near" : "region",
        confidence: !city ? REGION_RIGHT : townId < inAreas || ((kinds[labelOf[townId] * 2 + 1] >> 8) & 255) === MIDDLE ? CITY_RIGHT : CIRCLE_GUESS,
      }
    },
    /** The ids of many points at once, -1 for none. */
    label(allLats: Float64Array, allLngs: Float64Array) {
      const out = found.map(() => new Int32Array(allLats.length))
      for (let from = 0; from < allLats.length; from += BATCH) {
        const count = Math.min(BATCH, allLats.length - from)
        lats.set(allLats.subarray(from, from + count))
        lngs.set(allLngs.subarray(from, from + count))
        locate(count)
        for (const [i, ids] of out.entries()) ids.set(found[i].subarray(0, count), from)
      }
      const [town, region, country] = out
      return { town, region, country }
    },
  }

  // Populations are stored in steps of a doubling, or half of one.
  function rounded(steps: number) {
    const people = 2 ** (steps / wasm.count(3)) - 1
    const digits = 10 ** Math.max(0, Math.floor(Math.log10(people + 1)) - 1)
    return Math.round(people / digits) * digits
  }
}
