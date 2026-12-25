import { existsSync, readFileSync } from "node:fs"
import { isHeld, placeOf, rows as regional, type Row } from "../../extras/regions/test/rows.ts"

export { isHeld, placeOf, type Row }

/** The rows of extras/regions/test, then the ones made here. Every text counts once, even if two countries could claim it ("10115"). */
export const rows: Row[] = [...regional]
const seen = new Set(regional.map((r) => r.query))
for (const name of ["usa", "more-west", "more-east"]) {
  const file = new URL(`${name}.jsonl`, import.meta.url)
  if (!existsSync(file)) continue
  for (const line of readFileSync(file, "utf8").split("\n").filter(Boolean)) {
    const row: Row = JSON.parse(line)
    if (seen.has(row.query)) continue
    seen.add(row.query)
    rows.push(row)
  }
}
