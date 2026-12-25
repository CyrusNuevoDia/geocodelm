import { readFileSync } from "node:fs"
const read = (f: string) => readFileSync(new URL(`../../../data/train/${f}`, import.meta.url), "utf8").trimEnd().split("\n").map((l) => JSON.parse(l))
const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()
const MAP: Record<string, string> = { ß: "ss", ø: "o", ł: "l", đ: "d", ð: "d", æ: "ae", œ: "oe", ı: "i", þ: "th", ħ: "h", ŋ: "n", ə: "e", ŧ: "t" }
const fold2 = (s: string) => fold(s).replace(/[ßøłđðæœıþħŋəŧ]/g, (c) => MAP[c])
const places = read("places.jsonl")
const chars: Record<string, number> = {}
for (const p of places) for (const c of fold(p.name)) if (!/[a-z0-9 ]/.test(c)) chars[c] = (chars[c] ?? 0) + 1
console.log(Object.entries(chars).sort((a, b) => b[1] - a[1]).slice(0, 60).map(([k, v]) => k + v).join(" "))
const bad = places.filter((p: any) => fold2(p.name) !== fold(p.ascii))
console.log(bad.length)
const why: Record<string, [number, string[]]> = {}
for (const p of bad) { const w = p.country; const v = why[w] ??= [0, []]; v[0]++; if (v[1].length < 6) v[1].push(p.name + "|" + p.ascii) }
for (const [k, v] of Object.entries(why).sort((a, b) => b[1][0] - a[1][0]).slice(0, 25)) console.log(k, v[0], v[1].join("  "))
console.log(bad.slice(0, 60).map((p: any) => p.name + "|" + p.ascii).join("  "))
