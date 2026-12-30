import { createHash } from "node:crypto"

export const fold = (s: string) =>
  s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()

/** Seeded, so every generated file can be reproduced. */
export function random(seed: string) {
  let a = createHash("sha256").update(seed).digest().readUInt32LE()
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}

const KEYS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"]
/** One slip of the fingers, or two in longer names: dropped, doubled, swapped or neighbouring keys. */
export function typo(text: string, next: () => number): string {
  const chars = [...text]
  for (let edits = chars.length > 8 && next() < 0.4 ? 2 : 1; edits > 0; edits--) {
    const i = 1 + Math.floor(next() * (chars.length - 1))
    const row = KEYS.find((r) => r.includes(chars[i]))
    const kind = next()
    if (kind < 0.3) chars.splice(i, 1)
    else if (kind < 0.5) chars.splice(i, 0, chars[i])
    else if (kind < 0.75 && i + 1 < chars.length) [chars[i], chars[i + 1]] = [chars[i + 1], chars[i]]
    else if (row) chars[i] = row[Math.max(0, row.indexOf(chars[i]) + (next() < 0.5 ? -1 : 1))] ?? row.at(-2)!
    else chars.splice(i, 1)
  }
  return chars.join("")
}

