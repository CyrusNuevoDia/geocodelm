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

export type Hit = Omit<Town, "population"> & { city: string | null; match: "inside" | "near" | "region"; confidence: number }

function cached<T>(decode: (id: number) => T) {
  const values = new Map<number, T>()
  return (id: number) => {
    const value = values.get(id)
    if (value !== undefined) return value
    const result = decode(id)
    if (values.size >= 4096) values.clear()
    values.set(id, result)
    return result
  }
}

// Set by build/package.sh.
declare const NAMES: boolean // the 5 and 10 MB packages keep their names in a file of their own
declare const CITY_RIGHT: number // how often a city was right on my tuning points, and how often a region was
declare const REGION_RIGHT: number
const CIRCLE_GUESS = 0.5 // not measured: the benchmark has no answers for cities without an area
const BATCH = 16384
const CELLS = 180 * 360
const HEAD = 56 // bytes, as in file.h
const MIDDLE = 9 // as in towns.h
const RAD = Math.PI / 180
const REACH = 30 / 6371 // angular radius of a 30 km spherical cap
const SIN_REACH = Math.sin(REACH)
const LIMIT = Math.sin(REACH / 2) ** 2
const RADIUS = REACH * 2000 / RAD
const countryNames = Intl.DisplayNames && new Intl.DisplayNames(["en"], { type: "region" }) // the Vatican has no regions to name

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
  const file = new Uint8Array(files["map.bin"] as ArrayBuffer)
  const plain = new Uint8Array((files["names.bin"] as ArrayBuffer) ?? 0)
  const names = plain.length && put(wasm.reserve(plain.length), plain)
  put(wasm.table(7), file.subarray(0, HEAD))
  put(wasm.room(file.length), file)
  return reader(wasm, wasm.open(names))
}

function reader(wasm: Exports, towns: number) {
  const labels = wasm.count(0), loose = wasm.count(4)
  const inAreas = towns - loose // the rest are cities known only by a circle
  // towns.h allocates Middle[net.label_count] immediately before Town[] (table 0).
  // After open, locate never reads those three doubles per label again. Work backwards
  // from the aligned table so any padding is at the start of our scratch space.
  const available = (labels - loose) * 24
  const needed = BATCH * 28 + (towns * 2 + CELLS + 1) * 4
  const batch = needed <= available ? wasm.table(0) - available : wasm.reserve(needed)

  // Memory no longer grows from here on, so views stay valid.
  const { buffer } = wasm.memory
  const view = (which: number, length: number) => new Int32Array(buffer, wasm.table(which), length)
  const facts = view(0, labels * 4) // name, population, x, y
  const kinds = view(1, labels * 2) // region, kind
  const letters = new Uint8Array(buffer, wasm.table(2))
  const regionNames = view(3, wasm.count(1))
  const countryCodes = view(4, wasm.count(2))
  const countryOf = view(5, wasm.count(1))
  const townOf = view(6, labels)
  const labelOf = new Int32Array(buffer, batch + BATCH * 28, towns)
  for (let l = 0; l < labels; l++) if (townOf[l] >= 0) labelOf[townOf[l]] = l

  const decoder = new TextDecoder()
  const text = (start: number) => capitals(decoder.decode(letters.subarray(start, letters.indexOf(0, start))))
  const lats = new Float64Array(buffer, batch, BATCH)
  const lngs = new Float64Array(buffer, batch + BATCH * 8, BATCH)
  const found = [16, 20, 24].map((offset) => new Int32Array(buffer, batch + BATCH * offset, BATCH))

  const nudge = 0.001 / 2000 // round up the WASM nudge in degrees
  function locate(count: number) {
    wasm.locate(batch, batch + BATCH * 8, count, batch + BATCH * 16, batch + BATCH * 20, batch + BATCH * 24)
    // Map::cross nudges x east by 0.00097 map units, past the final column at +180.
    // Check the western edge first, then just inside the eastern edge for clipped coasts.
    for (let i = 0; i < count; i++) {
      const lng = lngs[i]
      if (!(Math.abs(lng) >= 180 - nudge && Math.abs(lng) <= 180)) continue
      if (lng > 0) locateEdge(i, -180)
      if (found[2][i] < 0) locateEdge(i, 180 - 2 * nudge)
      lngs[i] = lng
    }
  }

  function locateEdge(i: number, lng: number) {
    lngs[i] = lng
    wasm.locate(lats.byteOffset + 8 * i, lngs.byteOffset + 8 * i, 1,
      found[0].byteOffset + 4 * i, found[1].byteOffset + 4 * i, found[2].byteOffset + 4 * i)
  }

  const region = cached((id) => (id < 0 ? "" : text(regionNames[id])))
  const country = cached((id) => (id < 0 ? "" : text(countryCodes[id])))
  const town = cached((id): Town => {
    const label = labelOf[id]
    const inside = kinds[label * 2]
    const at = label * 4
    const name = facts[at], steps = facts[at + 1], x = facts[at + 2], y = facts[at + 3]
    return { name: text(name), region: region(inside), country: country(countryOf[inside]), lat: y / 2000 - 90, lng: x / 2000 - 180, population: rounded(steps) }
  })

  // Group town IDs by square degree only when the first rural point needs them.
  function buildGrid() {
    const offsets = new Int32Array(buffer, labelOf.byteOffset + labelOf.byteLength, CELLS + 1).fill(0)
    const ids = new Int32Array(buffer, offsets.byteOffset + offsets.byteLength, towns)
    function cell(id: number) {
      const at = labelOf[id] * 4
      const row = Math.max(0, Math.min(179, Math.floor(facts[at + 3] / 2000)))
      const col = (Math.floor(facts[at + 2] / 2000) + 360) % 360
      return row * 360 + col
    }
    for (let id = 0; id < towns; id++) offsets[cell(id)]++
    for (let i = 1; i <= CELLS; i++) offsets[i] += offsets[i - 1]
    for (let id = towns - 1; id >= 0; id--) ids[--offsets[cell(id)]] = id
    return { offsets, ids }
  }
  let grid: ReturnType<typeof buildGrid> | undefined

  /** The town of this country whose centre is closest, if there's one within reach. */
  function nearest(lat: number, lng: number, inCountry: number) {
    const x = (lng + 180) * 2000
    const y = (lat + 90) * 2000
    const { offsets, ids } = (grid ??= buildGrid())
    const scale = Math.abs(lat) === 90 ? 0 : Math.cos(lat * RAD)
    // The cap spans every longitude if it touches a pole. Otherwise its widest
    // parallel is slightly wider than the planar radius / cos(latitude).
    const width = scale <= SIN_REACH ? 360000 : Math.asin(SIN_REACH / scale) * 2000 / RAD
    const left = Math.floor((x - width) / 2000)
    const right = Math.min(left + 359, Math.floor((x + width) / 2000))
    const bottom = Math.max(0, Math.floor((y - RADIUS) / 2000))
    const top = Math.min(179, Math.floor((y + RADIUS) / 2000))
    let best = LIMIT
    let id = -1
    for (let row = bottom; row <= top; row++) {
      for (let col = left; col <= right; col++) {
        const cell = row * 360 + ((col + 360) % 360)
        for (let j = offsets[cell]; j < offsets[cell + 1]; j++) {
          const i = ids[j]
          const label = labelOf[i]
          if (countryOf[kinds[label * 2]] !== inCountry) continue
          const cy = facts[label * 4 + 3]
          const dy = cy - y
          if (Math.abs(dy) > RADIUS) continue
          const delta = Math.abs(facts[label * 4 + 2] - x)
          const dx = Math.min(delta, 720000 - delta)
          if (dx > width) continue
          // Compare haversines directly without taking the inverse sine.
          const far = Math.sin(dy * RAD / 4000) ** 2 +
            scale * Math.cos((cy / 2000 - 90) * RAD) * Math.sin(dx * RAD / 4000) ** 2
          // The original scan broke ties in ascending town ID order.
          if (far < best || (far === best && i < id)) {
            best = far
            id = i
          }
        }
      }
    }
    return id
  }

  function hit(lat: number, lng: number, townId: number, regionId: number, countryId: number): Hit | null {
    if (countryId < 0) return null
    const placeId = townId < 0 ? nearest(lat, lng, countryId) : townId
    const place = placeId < 0 ? null : town(placeId)
    const city = townId < 0 ? null : place
    const area = region(regionId), code = country(countryId)
    return {
      lat: place?.lat ?? lat,
      lng: place?.lng ?? lng,
      name: place?.name ?? (area || countryNames?.of(code) || code),
      city: city && city.name,
      region: area,
      country: code,
      match: city ? "inside" : place ? "near" : "region",
      confidence: !city ? REGION_RIGHT : townId < inAreas || ((kinds[labelOf[townId] * 2 + 1] >> 8) & 255) === MIDDLE ? CITY_RIGHT : CIRCLE_GUESS,
    }
  }

  // Copy straight into the fixed WASM buffers, including interleaved input.
  function load(allLats: ArrayLike<number>, allLngs: ArrayLike<number> | undefined, from: number, count: number) {
    if (allLngs) {
      for (let i = 0; i < count; i++) {
        lats[i] = allLats[from + i]
        lngs[i] = allLngs[from + i]
      }
    } else {
      const pairs = allLats
      for (let i = 0; i < count; i++) {
        lats[i] = pairs[2 * (from + i)]
        lngs[i] = pairs[2 * (from + i) + 1]
      }
    }
    locate(count)
  }

  /** The ids of many points at once, -1 for none. */
  function label(allLats: Float64Array, allLngs: Float64Array) {
    const out = found.map(() => new Int32Array(allLats.length))
    for (let from = 0; from < allLats.length; from += BATCH) {
      const count = Math.min(BATCH, allLats.length - from)
      load(allLats, allLngs, from, count)
      for (const [i, ids] of out.entries()) ids.set(found[i].subarray(0, count), from)
    }
    const [town, region, country] = out
    return { town, region, country }
  }

  return {
    towns,
    town: (id: number) => ({ ...town(id) }),
    label,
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
      return hit(lat, lng, found[0][0], found[1][0], found[2][0])
    },
    reverseBatch(allLats: ArrayLike<number>, allLngs?: ArrayLike<number>, shareInside = false): (Hit | null)[] {
      const length = allLngs ? allLats.length : allLats.length / 2
      if (allLngs ? length !== allLngs.length : !Number.isInteger(length))
        throw new TypeError("Expected equal numbers of latitudes and longitudes")
      const results = new Array<Hit | null>(length)
      // The SDK consumes hits read-only. A track inside one town needs just one
      // decoded hit, but direct callers still get independent mutable results.
      let lastTown = -1, lastRegion = -1, lastCountry = -1
      let last: Hit | null = null
      for (let from = 0; from < length; from += BATCH) {
        const count = Math.min(BATCH, length - from)
        load(allLats, allLngs, from, count)
        for (let i = 0; i < count; i++) {
          const townId = found[0][i], regionId = found[1][i], countryId = found[2][i]
          if (shareInside && townId >= 0 && townId === lastTown && regionId === lastRegion && countryId === lastCountry) {
            results[from + i] = last
            continue
          }
          lastTown = townId
          lastRegion = regionId
          lastCountry = countryId
          last = hit(lats[i], lngs[i], townId, regionId, countryId)
          results[from + i] = last
        }
      }
      return results
    },
  }

  // Populations are stored in steps of a doubling, or half of one.
  function rounded(steps: number) {
    const people = 2 ** (steps / wasm.count(3)) - 1
    const digits = 10 ** Math.max(0, Math.floor(Math.log10(people + 1)) - 1)
    return Math.round(people / digits) * digits
  }
}
