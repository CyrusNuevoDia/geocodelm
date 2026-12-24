// Finds long strips where a package's country differs from the rows just above and below, which agree with each other.
const at = process.argv[2]
const g = await (await import(new URL(`../../${at}/index.js`, import.meta.url).href)).open()
const W = 3600, STEP = 0.02
let strips: [number, number, number, number][] = [], rows = 0
const row = (lat: number) => { rows++; return g.label(new Float64Array(W).fill(lat), Float64Array.from({ length: W }, (_, x) => -180 + (x + 0.5) / 10)).country.slice() as Int32Array }
const list: Int32Array[] = []
for (let lat = -56; lat < 84; lat += STEP) list.push(row(lat))
// A strip up to 0.2 degrees thick, at least 3 degrees long.
let area = 0
for (let y = 0; y < list.length; y++) for (let x = 0; x < W; x++) {
  let end = x
  while (end < W && y > 0 && list[y][end] !== list[y - 1][end]) end++
  if (end - x >= 30) {
    let deep = 0
    while (deep < 13 && list[y + deep] && list[y + deep][(x + end) >> 1] === list[y][(x + end) >> 1]) deep++
    const back = list[y + deep]
    if (back && deep < 13 && Array.from({ length: end - x }, (_, i) => x + i).filter((i) => back[i] === list[y - 1][i]).length > 0.9 * (end - x)) { strips.push([-56 + y * STEP, deep * STEP, -180 + x / 10, -180 + end / 10]); area += (end - x) * deep }
  }
  x = Math.max(x, end)
}
console.log(at, "strips", strips.length, "; share of the map", (100 * area / list.length / W).toFixed(4) + "%")
for (const [lat, deep, a, b] of strips.slice(0, 9)) { const mid = (a + b) / 2, name = (h: any) => h ? `${h.name}, ${h.country}` : "sea"; console.log(`  lat ${lat.toFixed(2)} thick ${deep.toFixed(2)} lng ${a.toFixed(1)} to ${b.toFixed(1)}: says ${name(g.reverse(lat + 0.005, mid))}, just below ${name(g.reverse(lat - 0.03, mid))}`) }
