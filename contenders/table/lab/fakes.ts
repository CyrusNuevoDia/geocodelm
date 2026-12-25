import { claim, places } from "./common.ts"
import { fold } from "../src/fold.ts"
let seed = 7
export const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff)
/** Same recipe the benchmark describes, drawn from the training names. */
export function fakeNames(count: number) {
  const follow = new Map<string, string[]>()
  for (const p of places) { const s = `^^^${fold(p.ascii)}$`; for (let i = 3; i < s.length; i++) { const c = s.slice(i - 3, i); follow.get(c)?.push(s[i]) ?? follow.set(c, [s[i]]) } }
  const out = new Set<string>()
  while (out.size < count) { let s = "^^^"; while (!s.endsWith("$") && s.length < 30) { const o = follow.get(s.slice(-3))!; s += o[Math.floor(rnd() * o.length)] } const n = s.slice(3).replace("$", ""); if (n.length >= 6 && !claim.has(n)) out.add(n) }
  return [...out]
}
const KEYS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"]
export function typo(text: string): string {
  const chars = [...text]
  for (let edits = chars.length > 8 && rnd() < 0.4 ? 2 : 1; edits > 0; edits--) {
    const i = 1 + Math.floor(rnd() * (chars.length - 1)), row = KEYS.find((r) => r.includes(chars[i])), kind = rnd()
    if (kind < 0.3) chars.splice(i, 1)
    else if (kind < 0.5) chars.splice(i, 0, chars[i])
    else if (kind < 0.75 && i + 1 < chars.length) [chars[i], chars[i + 1]] = [chars[i + 1], chars[i]]
    else if (row) chars[i] = row[Math.max(0, row.indexOf(chars[i]) + (rnd() < 0.5 ? -1 : 1))] ?? row.at(-2)!
    else chars.splice(i, 1)
  }
  return chars.join("")
}
export function typoSet(want = 500) {
  const win = places.map((p, i) => ({ i, f: fold(p.ascii), pop: p.population + 1 })).filter((p) => claim.get(p.f) === p.i && p.f.length >= 5)
  return win.map((p) => ({ ...p, key: Math.log(rnd()) / p.pop })).sort((a, b) => b.key - a.key).slice(0, want).map((p) => { let q = typo(p.f); for (let t = 0; claim.has(fold(q)) && t < 20; t++) q = typo(p.f); return { i: p.i, s: q, pi: 1 / want } }).filter((p) => !claim.has(fold(p.s)))
}
