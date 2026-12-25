// Every tuning search we have for text, and what counts as a right answer. Held rows are left out before anything is asked.
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { cases, isHeld, moreCases } from "../../../bench/cases.ts"
import { fold as foldBlank } from "../../../bench/noise.ts"
import { distanceKm } from "../../../bench/places.ts"
import { fold as foldArea } from "../../areas/test/shared.ts"
import type { Clue } from "../src/check.ts"

type Point = { lat: number; lng: number }
export type Search = { set: string; kind: string; group: string; text: string; clue?: Clue; point?: Point & { km: number }; fair?: ({ area: number } | ({ kind: string; km: number } & Point))[]; nothing?: true }

const lines = (path: string) => readFileSync(path, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l))
const known = new Map(JSON.parse(readFileSync("data/areas-test/areas.json", "utf8")).map((a: any) => [a.id, a]))

export function searches(): Search[] {
  const areas = lines("data/areas-test/tuning.jsonl").filter((r) => !/^coordinates/.test(r.kind))
    .map((r): Search => ({ set: "areas", kind: r.kind, group: `a${r.group}`, text: r.query, clue: r.options, fair: r.fair, ...(r.allow === "null" && { nothing: true as const }) }))
  const dev = lines("data/bench/dev.jsonl").filter((r) => r.kind !== "reverse")
    .map((r): Search => (r.kind === "fake" ? { set: "fakes", kind: "fake", group: r.query, text: r.query, nothing: true } : { set: "dev", kind: r.kind, group: `t${r.id}`, text: r.query, point: { lat: r.lat, lng: r.lng, km: 25 } }))
  const outside = [...cases, ...moreCases()].filter((c) => !c.kind.startsWith("reverse") && !isHeld(c.query))
    .map((c): Search => ({ set: "outside", kind: c.kind, group: c.query, text: c.query, point: c.truth }))
  const tuning = ({ text }: { text: string }) => createHash("sha256").update(`blanks:${foldBlank(text) || text}`).digest()[0] % 2 === 0
  const blanks = ["blanks", "blanks-more"].flatMap((name) => {
    const { nonplaces, places } = JSON.parse(readFileSync(`bench/${name}.json`, "utf8"))
    return [
      ...nonplaces.filter(tuning).map((b: any): Search => ({ set: "blanks", kind: "not a place", group: b.text, text: b.text, nothing: true })),
      ...places.filter(tuning).map((b: any): Search => ({ set: "blanks", kind: "real place", group: b.text, text: b.text, point: { lat: b.lat, lng: b.lng, km: 25 } })),
    ]
  })
  const shared = lines("data/text-test/tuning.jsonl").filter((r) => r.test === "shared")
    .map((r): Search => ({ set: "shared", kind: r.kind, group: r.frame, text: r.text, clue: r.options, point: { lat: r.lat, lng: r.lng, km: r.km } }))
  return [...areas, ...dev, ...outside, ...blanks, ...shared]
}

export function isRight({ point, fair }: Search, hit: Point & { name: string; country: string | null } | null | undefined, kind: string) {
  if (!hit) return false
  if (point) return distanceKm(hit.lat, hit.lng, point.lat, point.lng) <= point.km
  return !!fair?.some((f) => {
    if (!("area" in f)) return kind === f.kind && distanceKm(hit.lat, hit.lng, f.lat, f.lng) <= f.km
    const area: any = known.get(f.area)
    return hit.country === area.country && (area.kind === "country" ? kind === "country" || (area.territory && kind === "region") : kind === "region" && area.names.includes(foldArea(hit.name)))
  })
}
