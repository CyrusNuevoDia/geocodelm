// node extras/text/build/near.ts   How the first answer changes with what distance costs and fame is worth, on the tuning half's shared names with a point.
import { readFileSync } from "node:fs"
import { kilometres } from "../src/index.ts"
import { readNames, standing } from "../src/names.ts"
import { read } from "./files.ts"

const names = readNames(read("data/text/package"))
const rows = readFileSync("data/text-test/tuning.jsonl", "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)).filter((r) => r.test === "shared" && r.options.near)
const north = (lat: number, lng: number) => (km: number) => ({ lat: lat + km / 111.2, lng })
/** How far from the smaller town it still wins against its big namesake. */
const DUELS = { "Paris TX": ["Paris", "US", north(33.66, -95.56)], "London ON": ["London", "CA", north(42.98, -81.23)], "Birmingham AL": ["Birmingham", "US", north(33.52, -86.8)], "Portland ME": ["Portland", "US", north(43.66, -70.26), 1] } as const
for (const beside of [10, 30])
  for (const farther of [1.1, 2, 3, 4])
    for (const fame of [0, 3, 4.5, 6]) {
      const best = (text: string, near: any) => names.find(text).map((h) => ({ h, t: names.town(h.id) })).map((x) => ({ ...x, w: standing(x.h) + fame * Math.min(3, Math.max(0, x.h.size - 18)) - farther * Math.log2(beside + kilometres(near, x.t)) })).sort((a, b) => b.w - a.w)[0]?.t
      const right = (kind: string) => { const of = rows.filter((r) => r.kind.includes(kind)); return ((100 * of.filter((r) => { const t = best(r.text, r.options.near); return t && kilometres(t, r) <= r.km }).length) / of.length).toFixed(1) }
      const reach = Object.entries(DUELS).map(([name, [text, country, at]]) => `${name} ${[0, 10, 20, 30, 50, 75, 100, 150, 200, 300, 500].filter((km) => { const t = best(text, at(km)); return t?.country === country && kilometres(t, at(0)) < 25 }).at(-1) ?? "never"}`)
      console.log(`from ${beside} km, ${farther} a doubling, fame ${fame}: smaller ${right("smaller")}, biggest ${right("biggest")}; ${reach.join(", ")}`)
    }
