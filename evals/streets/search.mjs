import { plain, streetKey, numberKey } from "./names.mjs"

const radians = Math.PI / 180
export const metres = (lon, lat, x, y) =>
  111195 * Math.hypot((lon - x) * Math.cos(0.5 * (lat + y) * radians), lat - y)

export function house({ numbers, suffixes, suffix }, i) {
  return (numbers[i] < 0 ? "" : String(numbers[i])) + suffixes[suffix[i]]
}

export function open(data) {
  const {
    city: { cc },
    numbers,
    lon,
    lat,
    names,
    starts,
    postal,
    postcodes,
    source,
  } = data
  const total = numbers.length
  const streets = new Map(),
    byName = new Map()
  const keys = names.map((n) => streetKey(cc, n))
  const nextHouse = new Int32Array(total).fill(-1)
  const road = new Uint32Array(total)
  const zip = postcodes.map(plain)
  const key = (i) => (!data.suffix[i] && numbers[i] >= 0 ? String(numbers[i]) : numberKey(cc, house(data, i)))
  for (let j = 0; j < names.length; j++) {
    const map = new Map()
    streets.set(keys[j], j)
    byName.set(j, map)
    for (let i = starts[j]; i < starts[j + 1]; i++) {
      road[i] = j
      const label = key(i)
      nextHouse[i] = map.get(label) ?? -1
      map.set(label, i)
    }
  }

  function pick(j, label, postcode = "") {
    const first = byName.get(j)?.get(label)
    if (first === undefined) return -1
    if (nextHouse[first] === -1) return first
    const wanted = postcode && plain(postcode)
    let best = -1,
      score = -1
    for (let i = first; i !== -1; i = nextHouse[i]) {
      const rank = source[i] + (wanted && zip[postal[i]] === wanted ? 4 : 0)
      if (rank > score) {
        best = i
        score = rank
      }
    }
    return best
  }
  function find(street, number, postcode) {
    return pick(streets.get(streetKey(cc, street)), numberKey(cc, number), postcode)
  }
  // The same street and house number can exist in several suburbs.
  // Keep the primary match first, unless the caller supplied a postcode.
  function choices(i, postcode = "", limit = 5) {
    if (i < 0) return []
    const first = byName.get(road[i]).get(key(i))
    if (nextHouse[first] === -1) return [i]
    const wanted = postcode && plain(postcode)
    const result = []
    for (let k = first; k !== -1; k = nextHouse[k]) result.push(k)
    const priority = (k) => (wanted && zip[postal[k]] === wanted ? 8 : 0) + (k === i ? 4 : 0) + source[k]
    return result.sort((a, b) => priority(b) - priority(a)).slice(0, limit)
  }
  function get(i) {
    if (i < 0) return null
    return {
      street: names[road[i]],
      number: house(data, i),
      postcode: postcodes[postal[i]],
      lat: lat[i],
      lon: lon[i],
    }
  }
  return { data, streets, keys, road, key, pick, find, get, choices, byName, nextHouse }
}

export function spatial({ lon, lat }) {
  const next = new Int32Array(lon.length)
  const grid = new Map()
  const size = 30
  const scaleY = 111195 / size
  const scaleX = scaleY * Math.cos(lat[0] * radians)
  const stride = 1 << 21
  const cell = (x, y) => Math.floor(x * scaleX) * stride + Math.floor(y * scaleY)
  for (let i = 0; i < lon.length; i++) {
    const id = cell(lon[i], lat[i])
    next[i] = grid.get(id) ?? -1
    grid.set(id, i)
  }
  function scan(x, y, radius, visit) {
    const c = Math.cos(y * radians)
    const rx = radius / (111195 * c)
    const ry = radius / 111195
    const maxX = Math.floor((x + rx) * scaleX),
      maxY = Math.floor((y + ry) * scaleY)
    for (let ix = Math.floor((x - rx) * scaleX); ix <= maxX; ix++) {
      for (let iy = Math.floor((y - ry) * scaleY); iy <= maxY; iy++) {
        for (let i = grid.get(ix * stride + iy) ?? -1; i !== -1; i = next[i]) {
          const dx = (lon[i] - x) * c * 111195,
            dy = (lat[i] - y) * 111195
          const d2 = dx * dx + dy * dy
          if (d2 <= radius * radius) visit(i, d2)
        }
      }
    }
  }
  function nearest(x, y) {
    let best = -1,
      dist = Infinity
    function take(i, d2) {
      if (d2 < dist || (d2 === dist && i < best)) {
        dist = d2
        best = i
      }
    }
    scan(x, y, 20, take)
    if (best === -1) scan(x, y, 100, take)
    return best
  }
  return { scan, nearest }
}
