// Answers from the truth itself, so anything under 100 is a fault in the scorer or the rows.
import { readFileSync } from "node:fs"
import { OUT, type Area, type Options, type Row } from "../shared.ts"

export async function open() {
  const rows = ["tuning", "held"].flatMap((half) => readFileSync(`${OUT}/${half}.jsonl`, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l) as Row))
  const areas = new Map((JSON.parse(readFileSync(`${OUT}/areas.json`, "utf8")) as (Area & { main: string; lat: number; lng: number })[]).map((a) => [a.id, a]))
  const truth = new Map(rows.map((r) => [JSON.stringify([r.query, r.options]), r]))
  return {
    forward(text: string, options?: Options) {
      const fair = truth.get(JSON.stringify([text, options]))!.fair[0]
      if (!fair) return null
      if (!("area" in fair)) return { kind: fair.kind, name: fair.name ?? "", region: null, country: fair.country ?? null, lat: fair.lat, lng: fair.lng }
      const { kind, main, country, lat, lng, box } = areas.get(fair.area)!
      const bounds = box && { south: box[0], west: box[1], north: box[2], east: box[3] }
      return { kind, name: main, region: kind === "region" ? main : null, country, lat, lng, bounds }
    },
  }
}
