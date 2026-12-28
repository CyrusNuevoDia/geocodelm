import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"

/** One search. `km` is how far an answer may be: 25, or the size of the area if that's larger and the search names only the area. */
export type Row = { group: string; country: string; kind: string; query: string; lat: number; lng: number; km: number; source: string }

export const rows: Row[] = ["east", "west"]
  .map((name) => new URL(`${name}.jsonl`, import.meta.url))
  .filter((file) => existsSync(file))
  .flatMap((file) => readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)))

/** By place and not by search, so other spellings of a place land in the same half. */
export const placeOf = (r: Row) => `${r.lat.toFixed(2)},${r.lng.toFixed(2)}`
export const isHeld = (r: Row) => createHash("sha256").update(`regions ${placeOf(r)}`).digest()[0] % 2 === 1
