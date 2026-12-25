// node build/check.mjs <package>: every name must come back as it was, and label() must agree with reverse().
import fs from "node:fs"
const root = new URL("..", import.meta.url)
const { open } = await import(new URL(`${process.argv[2]}/dist/index.js`, root))
const map = await open()
const labels = new Uint32Array(fs.readFileSync(new URL(process.argv[3] + "/labels.u32", root)).buffer.slice(0))
const truth = fs.readFileSync(new URL("work/names_plain.txt", root), "utf8").split("\n")
let id = 0, wrong = 0
for (const l of labels) if (l & 0x3ffff) { const t = map.town(id++); if (t.name !== truth[(l & 0x3ffff) - 1]) { if (wrong++ < 5) console.log(t, truth[(l & 0x3ffff) - 1]) } }
console.log(id, "towns", map.towns, "names wrong:", wrong)
const n = 2_000_000, lats = new Float64Array(n), lngs = new Float64Array(n)
for (let i = 0; i < n; i++) (lats[i] = Math.asin(Math.random() * 1.98 - 0.99) * 57.29577951), (lngs[i] = Math.random() * 360 - 180)
map.label(lats, lngs)
let at = performance.now()
const all = map.label(lats, lngs)
console.log(Math.round(n / (performance.now() - at) * 1000), "points a second,", (all.country.filter((c) => c >= 0).length / n * 100).toFixed(1), "% land")
let apart = 0
for (let i = 0; i < 20000; i++) { const r = map.reverse(lats[i], lngs[i]); if ((r === null) !== (all.country[i] < 0) || (r && (r.city ?? null) !== (all.town[i] < 0 ? null : map.town(all.town[i]).name))) apart++ }
console.log("reverse and label disagree:", apart)
for (const [name, a, b] of [["Paris", 48.8566, 2.3522], ["Dresden", 51.05, 13.74], ["Shibuya", 35.66, 139.7], ["Times Square", 40.758, -73.985], ["Lagos", 6.45, 3.4], ["Mumbai", 19.07, 72.88], ["Dubai", 25.2, 55.27], ["Karachi", 24.86, 67.01], ["Vatican", 41.9029, 12.4534], ["Sahara", 23.5, 3], ["Atlantic", 30, -40], ["Fiji", -17.8, 177.97], ["South Pole", -89, 0]]) console.log(name, JSON.stringify(map.reverse(a, b)))
