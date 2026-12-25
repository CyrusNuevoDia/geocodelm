import { evalSet, places, aliases } from "./common.ts"
for (const l of [true, false]) {
  const e = evalSet(l)
  let c = 0
  console.log(l, e.length, [100, 300, 600, 1000, 2000, 3000, 5000].map((n) => `${n}:${e.slice(0, n).reduce((s, a) => s + a.pi, 0).toFixed(3)} pop${places[e[Math.min(n, e.length) - 1].i].population}`).join("  "))
}
