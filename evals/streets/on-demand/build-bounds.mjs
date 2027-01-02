// A city name can cross administrative boundaries. Bound the actual indexed
// coordinates for each (city, region), including points the map puts at sea.
import { mkdirSync, writeFileSync } from "node:fs"
import { atlas, dictionary } from "./atlas.mjs"
import { open } from "../../../models/reverse/5mb/dist/index.js"

const map = await open()
// Small inhabited islands can disappear when coastlines are simplified. Only
// infer a region for a known address, and only when the first ring of land
// samples agrees. Never change the reverse map's open-water behavior.
function island(lat, lng) {
  const scale = Math.max(0.01, Math.cos(lat * Math.PI / 180))
  const ys = new Float64Array(16), xs = new Float64Array(16)
  for (const km of [3, 6, 12, 24]) {
    for (let i = 0; i < ys.length; i++) {
      const angle = 2 * Math.PI * i / ys.length
      ys[i] = Math.max(-90, Math.min(90, lat + Math.sin(angle) * km / 111.2))
      xs[i] = (lng + Math.cos(angle) * km / (111.2 * scale) + 540) % 360 - 180
    }
    const { country, region } = map.label(ys, xs)
    let found = -1
    for (let i = 0; i < ys.length; i++) {
      if (country[i] < 0) continue
      if (found >= 0 && found !== region[i]) return -1
      found = region[i]
    }
    if (found >= 0) return found
  }
  return -1
}

const { points } = atlas()
const cities = dictionary("city")
const bounds = cities.map(() => new Map())
const lats = new Float64Array(1024), lngs = new Float64Array(1024)
for (let page = 0; page < points.length; page++) {
  const [x, y, , , city] = points.get(page)
  const n = Math.min(1024, points.count - 1024 * page)
  for (let j = 0; j < n; j++) {
    lats[j] = y[j] / 1e7
    lngs[j] = x[j] / 1e7
  }
  const { region, country } = map.label(lats, lngs)
  for (let j = 0; j < n; j++) {
    if (!city[j]) continue
    const id = country[j] < 0 ? island(lats[j], lngs[j]) : region[j]
    const regions = bounds[city[j]]
    const box = regions.get(id)
    if (box) {
      box[0] = Math.min(box[0], x[j])
      box[1] = Math.min(box[1], y[j])
      box[2] = Math.max(box[2], x[j])
      box[3] = Math.max(box[3], y[j])
    } else regions.set(id, [x[j], y[j], x[j], y[j]])
  }
}
points.close()
mkdirSync("datasets/v8/build", { recursive: true })
writeFileSync("datasets/v8/build/bounds.json", JSON.stringify(bounds.map((map, i) => [cities[i], [...map]])))
