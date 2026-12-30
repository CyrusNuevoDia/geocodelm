// node models/countries/rules/asia/try/peek.ts <ISO> <search>...: what the reader sees.
import { raw } from "../build/store.ts"
import { openStore } from "../read.ts"
const [country, ...searches] = process.argv.slice(2)
const pack = openStore(raw(country, +(process.env.MOST ?? 1e6)))
const { level, lat, lng, parent, local, latin, weight } = pack.store
const show = (id: number): string => `${local(id).join("/")}|${latin(id)}${parent[id] > 0 ? " < " + show(parent[id]) : ""}`
for (const s of searches) {
  const t = pack.cut(s)
  console.log("\n" + s, "=>", t.chars.join(""), t.said.join(""))
  for (const m of pack.matches(t).slice(0, 40)) console.log("   match", t.chars.slice(m.start, m.end).join(""), m.typed, m.group, m.letters, m.street ? "street" : "", m.short ? "short" : "", m.ids.length, m.ids.filter((i) => level[i] < 4).slice(0, 5).map(show).join("; "))
  for (const r of pack.readings(s).slice(0, 6)) console.log("  ", r.score.toFixed(1), "L" + level[r.id], weight[r.id].toFixed(1), show(r.id), lat[r.id].toFixed(2), lng[r.id].toFixed(2), JSON.stringify(r))
}
