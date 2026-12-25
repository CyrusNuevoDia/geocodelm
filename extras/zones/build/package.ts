// node extras/zones/build/package.ts <reverse package> <forward package> <out folder>
//
// Puts the zone readers on two finished packages, so that test/score.ts can ask them. extras/api does this for real.
import { cpSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"

const [reverse, forward, out] = process.argv.slice(2).map((folder) => resolve(folder))
const dist = `${out}/dist`
rmSync(dist, { recursive: true, force: true })
mkdirSync(dist, { recursive: true })
for (const [from, to] of [[reverse, "reverse"], [forward, "forward"]]) cpSync(realpathSync(`${from}/dist`), `${dist}/${to}`, { recursive: true })
cpSync(realpathSync(resolve(import.meta.dirname, "../dist/index.js")), `${dist}/zones.js`)
writeFileSync(`${dist}/index.js`, `import * as places from "./reverse/index.js"
import * as names from "./forward/index.js"
import { zoneOfPoint, zoneOfTown } from "./zones.js"
export async function open() {
  const [map, finder] = await Promise.all([places.open(), names.open()])
  const at = (lat, lng) => map.reverse(lat, lng)
  return {
    reverse: (lat, lng) => { const hit = at(lat, lng); return { ...hit, timezone: zoneOfPoint(lat, lng, hit, at) } },
    forward: (text, options) => { const hit = finder.forward(text, options); return hit && { ...hit, timezone: zoneOfTown(hit) } },
  }
}
`)
