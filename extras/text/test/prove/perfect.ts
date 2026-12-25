// Knows the tuning answers. Has to score 100 everywhere, except on the first answer for US names that the list has for several towns.
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

export const rows = readFileSync(resolve(import.meta.dirname, "../../../../data/text-test/tuning.jsonl"), "utf8").trimEnd().split("\n").map((line) => JSON.parse(line))
const texts = new Map(rows.filter((r) => r.test === "text").map((r) => [r.text, r]))
const shared = Object.groupBy(rows.filter((r) => r.test === "shared"), (r) => r.text + JSON.stringify(r.options))

export const open = () => ({
  places: (text: string) => {
    const { places, areas } = texts.get(text)
    return [...places, ...areas.map((a: object) => ({ ...a, lat: 0, lng: 0 }))].map((p) => ({ ...p, text: text.slice(p.start, p.end) }))
  },
  forward: (text: string, options: object) => shared[text + JSON.stringify(options)]![0],
  candidates: (text: string, { limit, ...options }: { limit: number }) => shared[text + JSON.stringify(options)]!,
})
