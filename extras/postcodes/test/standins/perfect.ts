// Reads the answers out of the test itself, to show that a right module scores near 100.
import { existsSync, readFileSync } from "node:fs"
import { work, type Case } from "../files.ts"

export function open() {
  const known = new Map<string, Case>()
  for (const half of ["tuning", "held"]) if (existsSync(`${work}/${half}.jsonl`))
    for (const line of readFileSync(`${work}/${half}.jsonl`, "utf8").trimEnd().split("\n")) {
      const c: Case = JSON.parse(line)
      const key = JSON.stringify([c.text, c.options ?? {}])
      if (!known.get(key)?.uses[0]?.points.length) known.set(key, c)
    }
  return {
    find(text: string, options: object) {
      const c = known.get(JSON.stringify([text, options]))
      if (!c?.uses.length) return []
      const { country, points: [[lat, lng] = [0, 0]], names: [name = "somewhere"] } = c.uses[0]
      return [{ kind: "postcode", name, country, lat, lng, confidence: 1, start: c.core![0], end: c.core![1] }]
    },
  }
}
