// node reverse/final/build/holes.mjs <finest package> <package folder>...
//
// Land that a package calls sea, or a country it calls by another's name, against the finest package on a grid of 0.05
// degrees: how much in all, and the largest pieces. The benchmark samples too few points in empty country to show a hole.
import { resolve } from "node:path"

const step = 0.05, across = 7200, up = 3000, south = -60
const open = async (dir) => (await import(resolve(dir, "dist/index.js"))).open()
const lats = Float64Array.from({ length: across * up }, (_, i) => south + (Math.floor(i / across) + 0.5) * step)
const lngs = Float64Array.from({ length: across * up }, (_, i) => -180 + ((i % across) + 0.5) * step)
const area = (i) => (step * 111.2) ** 2 * Math.cos((lats[i] * Math.PI) / 180)
const [finest, ...others] = process.argv.slice(2)
const truth = (await open(finest)).label(lats, lngs).country
for (const dir of others) {
  const { country } = (await open(dir)).label(lats, lngs)
  const wrong = { "called sea": (i) => truth[i] >= 0 && country[i] < 0, "sea called land": (i) => truth[i] < 0 && country[i] >= 0 }
  for (const [what, is] of Object.entries(wrong)) {
    const seen = new Uint8Array(across * up), pieces = []
    let all = 0
    for (let start = 0; start < seen.length; start++) {
      if (seen[start] || !is(start)) continue
      let km2 = 0
      const queue = [start]
      seen[start] = 1
      while (queue.length) {
        const i = queue.pop()
        km2 += area(i)
        for (const j of [i - 1, i + 1, i - across, i + across]) if (j >= 0 && j < seen.length && !seen[j] && is(j)) seen[j] = 1, queue.push(j)
      }
      all += km2
      pieces.push([km2, start])
    }
    pieces.sort((a, b) => b[0] - a[0])
    console.log(`${dir}: ${Math.round(all)} km2 ${what}. Largest: ${pieces.slice(0, 12).map(([km2, i]) => `${Math.round(km2)} at ${lats[i].toFixed(1)}, ${lngs[i].toFixed(1)}`).join("; ")}`)
  }
}
