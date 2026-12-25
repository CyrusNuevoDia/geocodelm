// The baseline on a file packed wrongly: every code has the rows of the next one. Its `close` has to collapse.
import { loadCodes } from "../files.ts"
import { lookupIn } from "./plain.ts"

export const open = () =>
  lookupIn(new Map([...loadCodes()].map(([country, table]) => {
    const keys = [...table.keys()].sort()
    return [country, new Map(keys.map((key, i) => [key, table.get(keys[(i + 1) % keys.length])!]))]
  })))
