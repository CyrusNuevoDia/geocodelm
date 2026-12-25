// open() reads the files beside this one. create(files) takes them as { name: ArrayBuffer }, for browsers and Workers,
// where codec.wasm may also be a compiled WebAssembly.Module.
const FILES = ["codec.wasm", "head.json", "weights.bin", "numbers.bin", "names.bin", "borders.bin"]
const ROWS = 128
const UNIT = 1024
const CHUNK = 1 << 20
const CACHE = 32 << 20 // bytes of decoded tiles. names_read borrows all of it

type Files = Record<string, ArrayBuffer | WebAssembly.Module>

export async function open() {
  const { readFile } = await import("node:fs/promises")
  const bytes = async (name: string) => {
    const file = await readFile(new URL(name, import.meta.url))
    return [name, file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength)]
  }
  return create(Object.fromEntries(await Promise.all(FILES.map(bytes))))
}

export async function create(files: Files) {
  const code = files["codec.wasm"]
  const codec = (code instanceof WebAssembly.Module ? await WebAssembly.instantiate(code) : (await WebAssembly.instantiate(code)).instance).exports as any
  const text = (name: string) => new TextDecoder().decode(files[name] as ArrayBuffer)
  const head = JSON.parse(text("head.json"))
  const view = <T>(Kind: new (b: ArrayBuffer, at: number, n: number) => T, at: number, n: number) => new Kind(codec.memory.buffer, at, n)
  const place = (bytes: Uint8Array) => {
    const at = codec.alloc(bytes.length)
    view(Uint8Array, at, bytes.length).set(bytes)
    return at
  }

  const packed = new Uint8Array(files["numbers.bin"] as ArrayBuffer)
  const columns: Record<string, Uint32Array> = {}
  let from = 0
  for (const [name, count, bytes] of head.columns) {
    const source = place(packed.subarray(from, (from += bytes)))
    const target = codec.alloc(count * 4)
    codec.numbers_read(source, bytes, target, count)
    columns[name] = view(Uint32Array, target, count).slice()
  }

  const { towns, sea } = head
  const cols = Int32Array.from(columns.cols)
  const rowStart = new Int32Array(ROWS + 1)
  cols.forEach((n, row) => (rowStart[row + 1] = rowStart[row] + n))
  const tiles = rowStart[ROWS]
  const tileTown = new Int32Array(tiles + 1)
  const townTile = new Int32Array(towns)
  const cx = new Uint16Array(towns)
  const cy = new Uint16Array(towns)
  for (let tile = 0, town = 0; tile < tiles; tile++) {
    tileTown[tile] = town
    for (let left = columns.counts[tile], spot = 0; left > 0; left--, town++) {
      spot += columns.spots[town]
      for (let bit = 0; bit < 10 - head.blur; bit++) {
        cx[town] |= ((spot >> (2 * bit)) & 1) << (bit + head.blur)
        cy[town] |= ((spot >> (2 * bit + 1)) & 1) << (bit + head.blur)
      }
      cx[town] += (1 << head.blur) >> 1
      cy[town] += (1 << head.blur) >> 1
      townTile[town] = tile
    }
    tileTown[tile + 1] = town
  }
  const pop = Float32Array.from(columns.people, (p) => p * head.popStep)
  const depth = Uint8Array.from(columns.depths)
  const recent = (size: number) => {
    const list = Int32Array.from({ length: size }, (_, i) => i)
    return (at: number) => {
      const value = list[at]
      list.copyWithin(1, 0, at)
      list[0] = value
      return value
    }
  }
  const nextRegion = recent(sea - towns)
  const regionOf = Int32Array.from(columns.regions, (at) => towns + nextRegion(at))

  const directory = new Int32Array(columns.tiles.length * 6)
  const nextExtra = recent(sea - towns + 1)
  const extras = Int32Array.from(columns.extras, (at) => (at > sea - towns ? at - (sea - towns) - 1 : towns + nextExtra(at)))
  for (let i = 0, id = 0, offset = 0, at = 0; i < columns.tiles.length; i++) {
    directory.set([(id += columns.tiles[i]), columns.fineness[i], columns.sizes[i], offset, columns.extra_counts[i], at], i * 6)
    offset += columns.sizes[i]
    at += columns.extra_counts[i]
  }

  const raw = (a: ArrayBufferView) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength)
  const pointers = [cols, rowStart, tileTown, townTile, cx, cy, pop, depth, regionOf].map((a) => place(raw(a)))
  codec.reader_new(towns, sea, head.ruralDepth, head.coast, head.always, ...pointers, place(raw(directory)), columns.tiles.length, place(raw(extras)), place(new Uint8Array(files["borders.bin"] as ArrayBuffer)), CACHE)
  const weights = new Int16Array(files["weights.bin"] as ArrayBuffer)
  const perNet = codec.net_size()
  head.scales.forEach((scale: number, net: number) => {
    codec.net_load(net, place(raw(Float32Array.from(weights.subarray(net * perNet, (net + 1) * perNet), (w) => w * scale))))
  })

  const countries: string[] = head.countries.split(" ")
  const countryOf = Int32Array.from(head.regions.flatMap((count: number, country: number) => Array(count).fill(country)))
  const owners = new Uint8Array(countryOf.length + towns)
  owners.set(countryOf)
  regionOf.forEach((region, town) => (owners[countryOf.length + town] = countryOf[region - towns]))
  const spelled = new Uint8Array(files["names.bin"] as ArrayBuffer)
  const lines = (letters: Uint8Array) => new TextDecoder().decode(letters).split("\n")
  const mixed = head.mixed && { from: place(spelled), to: codec.alloc(head.letters), owners: place(owners) }
  const read = (count: number) => lines(view(Uint8Array, mixed.to, codec.names_read(mixed.from, spelled.length, mixed.to, mixed.owners, count)))
  // Names mixed from eight contexts take most of a second at 2 MB. The regions come first, and the towns wait until one is asked for.
  let names = mixed ? read(countryOf.length) : lines(spelled)
  let waiting = !!mixed
  const townName = (id: number) => {
    if (waiting) names = read(owners.length), waiting = false
    return names[countryOf.length + id]
  }
  const countryNames = new Intl.DisplayNames(["en"], { type: "region" })
  const antarctica = towns + countryOf.indexOf(countries.indexOf("AQ"))

  let room = 0
  let lat = 0
  let lng = 0
  let out = 0
  let next = 0
  let sure = 0
  const reserve = (n: number) => {
    if (n <= room) return
    room = n === 1 ? 1 : CHUNK
    ;[lat, lng, out, next, sure] = [8, 8, 4, 4, 4].map((size) => codec.alloc(size * room))
  }
  const settle = (label: number, atLat: number) => (label === sea ? (atLat < -66 ? antarctica : -1) : label)
  const regionLabel = (label: number) => (label < towns ? regionOf[label] : label) - towns

  function town(id: number) {
    const tile = townTile[id]
    let row = 0
    while (rowStart[row + 1] <= tile) row++
    const region = regionOf[id] - towns
    return {
      name: townName(id),
      region: names[region] || undefined,
      country: countries[countryOf[region]],
      lat: +(-90 + ((row + (cy[id] + 0.5) / UNIT) * 180) / ROWS).toFixed(4),
      lng: +(-180 + ((tile - rowStart[row] + (cx[id] + 0.5) / UNIT) * 360) / cols[row]).toFixed(4),
      population: +(2 ** pop[id] - 1).toPrecision(2),
    }
  }

  function reverse(atLat: number, atLng: number) {
    reserve(1)
    view(Float64Array, lat, 1)[0] = atLat
    view(Float64Array, lng, 1)[0] = atLng
    codec.locate(lat, lng, out, next, sure, 1)
    const label = settle(view(Int32Array, out, 1)[0], atLat)
    if (label < 0) return null
    const confidence = +view(Float32Array, sure, 1)[0].toFixed(3)
    if (label < towns) {
      const found = town(label)
      return { ...found, city: found.name, confidence }
    }
    const region = names[label - towns]
    const country = countries[countryOf[label - towns]]
    return { lat: atLat, lng: atLng, name: region || countryNames.of(country), city: null, region: region || undefined, country, confidence }
  }

  /** Ids for many points at once, -1 for none. */
  function label(lats: Float64Array, lngs: Float64Array) {
    const n = lats.length
    const found = { town: new Int32Array(n).fill(-1), region: new Int32Array(n).fill(-1), country: new Int32Array(n).fill(-1) }
    for (let start = 0; start < n; start += CHUNK) {
      const count = Math.min(CHUNK, n - start)
      reserve(Math.max(2, count))
      view(Float64Array, lat, count).set(lats.subarray(start, start + count))
      view(Float64Array, lng, count).set(lngs.subarray(start, start + count))
      codec.locate(lat, lng, out, next, 0, count)
      const labels = view(Int32Array, out, count)
      for (let i = 0; i < count; i++) {
        const value = settle(labels[i], lats[start + i])
        if (value < 0) continue
        const region = regionLabel(value)
        if (value < towns) found.town[start + i] = value
        if (names[region]) found.region[start + i] = region
        found.country[start + i] = countryOf[region]
      }
    }
    return found
  }

  return { reverse, label, towns, town }
}
