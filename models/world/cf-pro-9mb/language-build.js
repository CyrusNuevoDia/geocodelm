import { fold } from "./common.js"

export function profiles(places) {
  const background = new Float64Array(676).fill(1)
  const counts = new Map()
  for (const p of places) {
    const key = fold(p.name)
    if (!/^[a-z]+$/.test(key)) continue
    if (!counts.has(p.country)) counts.set(p.country, new Float64Array(676))
    const bins = counts.get(p.country)
    for (let j = 1; j < key.length; j++) {
      const i = (key.charCodeAt(j - 1) - 97) * 26 + key.charCodeAt(j) - 97
      bins[i]++
      background[i]++
    }
  }
  const sum = (a) => a.reduce((x, y) => x + y)
  const total = sum(background),
    profiles = {}
  for (const [cc, bins] of counts) {
    const n = sum(bins)
    if (n < 6000) continue
    const profile = Array.from(bins, (v, i) => {
      const expected = background[i] / total
      const ratio = (v / expected + 1200) / (n + 1200)
      return 80 + Math.round(Math.max(-8, Math.min(8, 4 * Math.log(ratio))))
    })
    profiles[cc] = String.fromCharCode(...profile)
  }
  return profiles
}
