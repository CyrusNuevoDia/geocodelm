// A worker that draws map tiles by asking the reverse package about their pixels.
const TILE = 256
// Asking about every pixel is wasteful: start coarse, then only look closer where neighbouring answers differ.
const COARSE = 8
const LAND = [[232, 214, 178], [203, 214, 184], [228, 199, 185], [211, 205, 221], [238, 226, 196], [190, 209, 201], [222, 208, 196], [216, 219, 176]]
const COUNTRY_LINE = [92, 74, 62], REGION_LINE = [163, 143, 124], TOWN_LINE = [186, 170, 150]

let geocoder, colours
const cancelled = new Set()

self.onmessage = async ({ data }) => {
  if (data.type === "open") {
    const { create } = await import(data.index)
    geocoder = await create(data.files)
    self.postMessage({ type: "ready" })
  } else if (data.type === "colours") colours = data.colours
  else if (data.type === "survey") survey(data)
  else if (data.type === "cancel") cancelled.add(data.key)
  else if (data.type === "tile") await tile(data)
}

const lngOf = (x, world) => (x / world) * 360 - 180
const latOf = (y, world) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / world))) * 180) / Math.PI

/** Which countries touch, so neighbours never share a colour. */
function survey({ width, height }) {
  const lats = new Float64Array(width * height), lngs = new Float64Array(width * height)
  for (let i = 0; i < lats.length; i++) {
    lngs[i] = (((i % width) + 0.5) / width) * 360 - 180
    lats[i] = 84 - ((Math.floor(i / width) + 0.5) / height) * 144
  }
  const { country } = geocoder.label(lats, lngs)
  const touching = new Map()
  const link = (a, b) => {
    if (a < 0 || b < 0 || a === b) return
    for (const [p, q] of [[a, b], [b, a]]) (touching.get(p) ?? touching.set(p, new Set()).get(p)).add(q)
  }
  for (let i = 0; i < country.length; i++) {
    for (let step = 1; step < 5; step++) {
      if ((i % width) + step < width) link(country[i], country[i + step])
      if (i + step * width < country.length) link(country[i], country[i + step * width])
    }
  }
  const colours = []
  for (const [id, near] of [...touching].sort((a, b) => b[1].size - a[1].size)) {
    const used = new Set([...near].map((n) => colours[n]))
    const free = LAND.map((_, c) => (c + id) % LAND.length).find((c) => !used.has(c))
    colours[id] = free ?? id % LAND.length
  }
  self.postMessage({ type: "colours", colours })
}

async function tile({ key, x, y, level }) {
  const world = TILE * 2 ** level
  // One extra pixel to the right and below lets borders line up between tiles.
  const n = TILE + 1
  const town = new Int32Array(n * n), region = new Int32Array(n * n), country = new Int32Array(n * n)
  const rowLat = Float64Array.from({ length: n }, (_, j) => latOf(y * TILE + j + 0.5, world))
  const ask = (at) => {
    const answer = geocoder.label(Float64Array.from(at, (i) => rowLat[Math.floor(i / n)]), Float64Array.from(at, (i) => lngOf(x * TILE + (i % n) + 0.5, world)))
    at.forEach((i, k) => { town[i] = answer.town[k]; region[i] = answer.region[k]; country[i] = answer.country[k] })
  }
  const same = (a, b) => town[a] === town[b] && region[a] === region[b] && country[a] === country[b]

  let at = []
  for (let j = 0; j < n; j += COARSE) for (let i = 0; i < n; i += COARSE) at.push(j * n + i)
  ask(at)
  for (let step = COARSE; ; step /= 2) {
    if (step === COARSE || step === 1) await send(key, town, region, country, n, step, level)
    if (step === 1) break
    // Let a cancel message in before doing more work.
    await new Promise((done) => setTimeout(done))
    if (cancelled.delete(key)) return self.postMessage({ type: "dropped", key })
    const half = step / 2
    at = []
    for (let j = 0; j < n; j += half) {
      for (let i = 0; i < n; i += half) {
        if (i % step === 0 && j % step === 0) continue
        const left = i - (i % step), top = j - (j % step)
        const right = Math.min(n - 1, left + step), bottom = Math.min(n - 1, top + step)
        const a = top * n + left, p = j * n + i
        if (same(a, top * n + right) && same(a, bottom * n + left) && same(a, bottom * n + right)) {
          town[p] = town[a]; region[p] = region[a]; country[p] = country[a]
        } else at.push(p)
      }
    }
    if (at.length) ask(at)
  }
}

/** A small, steady lightness shift per area, so neighbours within a country stay distinguishable. */
const shade = (id, amount) => (((Math.imul(id + 1, 2654435761) >>> 24) / 255) * 2 - 1) * amount

async function send(key, town, region, country, n, step, level) {
  const image = new ImageData(TILE, TILE), out = image.data
  const regions = level >= 3, towns = level >= 8
  for (let j = 0; j < TILE; j++) {
    for (let i = 0; i < TILE; i++) {
      const p = (j - (j % step)) * n + (i - (i % step)), o = (j * TILE + i) * 4
      const c = country[p], r = region[p], t = town[p]
      const right = p + step, below = p + step * n
      if (c < 0) {
        // The sea shows through, apart from a coastline.
        if (step === 1 && (country[right] >= 0 || country[below] >= 0)) out.set([120, 141, 143, 255], o)
        continue
      }
      let colour = LAND[colours[c] ?? c % LAND.length]
      const shift = (regions ? shade(r, 5) : 0) + (towns && t >= 0 ? shade(t, 9) - 8 : 0)
      if (step === 1) {
        if (country[right] !== c || country[below] !== c) colour = COUNTRY_LINE
        else if (regions && (region[right] !== r || region[below] !== r)) colour = REGION_LINE
        else if (towns && (town[right] !== t || town[below] !== t)) colour = TOWN_LINE
      }
      out[o] = colour[0] + shift; out[o + 1] = colour[1] + shift; out[o + 2] = colour[2] + shift; out[o + 3] = 255
    }
  }
  const bitmap = await createImageBitmap(image)
  self.postMessage({ type: "tile", key, bitmap, done: step === 1 }, [bitmap])
}
