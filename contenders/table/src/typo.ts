import type { Rule } from "./search.ts"

const KEYS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"]
const LETTERS = " abcdefghijklmnopqrstuvwxyz"
const CLEAN = 0.2 // bits for a letter typed right
const SLIP = 3 // bits for a mistake happening at a given letter

/** Chunk costs of an English keyboard: letters dropped, doubled, swapped, or hit one key over. */
export function typoRules(channel: number): Rule[] {
  const rules: Rule[] = []
  for (const c of LETTERS) {
    rules.push([channel, c, c, CLEAN], [channel, "", c, SLIP + 1.7], [channel, c + c, c, SLIP + 2.3])
    const row = KEYS.find((r) => r.includes(c))
    if (row) for (const hit of [row[row.indexOf(c) - 1], row[row.indexOf(c) + 1]]) if (hit) rules.push([channel, hit, c, SLIP + 3])
    for (const d of LETTERS) if (c !== d) rules.push([channel, d + c, c + d, SLIP + 2])
  }
  return rules
}
