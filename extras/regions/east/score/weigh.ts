// node extras/regions/east/score/weigh.ts <forward package> <east .bin> [least confidence] [--misses] [--group=<name>]
//
// The tuning half of extras/regions/test, kind by kind: how often the module answers, how often it's right,
// what the forward package gets on those same searches, and what both get when the module is asked first.
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { distanceKm } from "../../../../bench/places.ts"
import { isHeld, rows, type Row } from "../../test/rows.ts"
import { open } from "../src/index.ts"

const args = process.argv.slice(2)
const [dir, bin, least = "0.5"] = args.filter((a) => !a.startsWith("--"))
const group = args.find((a) => a.startsWith("--group="))?.slice(8)
const forward = await (await import(pathToFileURL(resolve(dir, "dist/index.js")).href)).open()
const regions = open(new Uint8Array(readFileSync(bin)))
const right = (r: Row, hit?: { lat: number; lng: number } | null) => !!hit && distanceKm(hit.lat, hit.lng, r.lat, r.lng) <= r.km

const judged = rows.filter((r) => !isHeld(r) && (group ? r.group === group : ["china", "japan", "australia"].includes(r.group))).map((r) => {
  const list = regions.read(r.query)
  const own = list[0]
  const other = forward.forward(r.query)
  const again = regions.rewrite(r.query).map((q) => forward.forward(q))[0]
  const fired = !!own && own.confidence >= +least
  return { ...r, own, list, other, fired, ownRight: right(r, own), inList: list.some((h) => right(r, h)), otherRight: right(r, other), rewritten: right(r, again ?? other), both: right(r, fired ? own : other) }
})
type Judged = (typeof judged)[number]
const of = (list: Judged[], key: (r: Judged) => boolean) => String(list.filter(key).length).padStart(4)
const line = (label: string, list: Judged[]) => {
  const fired = list.filter((r) => r.fired)
  console.log(`${label.padEnd(40)} ${String(list.length).padStart(4)} | answers ${of(list, (r) => !!r.own)}, right ${of(list, (r) => r.ownRight)}, in list ${of(list, (r) => r.inList)} | at ${least}+ ${String(fired.length).padStart(4)}, right ${of(fired, (r) => r.ownRight)}, forward right there ${of(fired, (r) => r.otherRight)} | forward ${of(list, (r) => r.otherRight)}, rewritten ${of(list, (r) => r.rewritten)}, both ${of(list, (r) => r.both)}  ${((100 * list.filter((r) => r.both).length) / list.length).toFixed(0)}%`)
}
for (const g of new Set(judged.map((r) => r.group))) {
  const these = judged.filter((r) => r.group === g)
  const kinds = [...new Set(these.map((r) => r.kind))]
  for (const kind of kinds) {
    const list = these.filter((r) => r.kind === kind)
    line(kind, list)
    if (args.includes("--misses")) for (const r of list.filter((r) => !r.both)) console.log(`      ${r.query} (${r.lat.toFixed(2)},${r.lng.toFixed(2)}) own ${r.own ? `${r.own.name}, ${r.own.region}, ${r.own.country} ${r.own.confidence} ${Math.round(distanceKm(r.own.lat, r.own.lng, r.lat, r.lng))} km` : "-"} | forward ${r.other?.name}, ${r.other?.country} ${r.other?.confidence?.toFixed(2)}`)
  }
  line(`ALL ${g}`, these)
  const mean = (key: (r: Judged) => boolean) => (kinds.reduce((sum, k) => { const l = these.filter((r) => r.kind === k); return sum + l.filter(key).length / l.length }, 0) / kinds.length * 100).toFixed(1)
  console.log(`mean over kinds: forward ${mean((r) => r.otherRight)}, both ${mean((r) => r.both)}\n`)
}
console.log("confidence of the module: answers, right, forward right there")
const answered = judged.filter((r) => r.own)
for (const [low, high] of [[0, 0.2], [0.2, 0.4], [0.4, 0.6], [0.6, 0.8], [0.8, 0.9], [0.9, 0.95], [0.95, 1.01]]) {
  const bin = answered.filter((r) => r.own.confidence >= low && r.own.confidence < high)
  if (bin.length) console.log(`  ${low} to ${high}: ${bin.length}, ${of(bin, (r) => r.ownRight)}, ${of(bin, (r) => r.otherRight)}`)
}
