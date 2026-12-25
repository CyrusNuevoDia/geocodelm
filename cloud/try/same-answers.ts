// node cloud/try/same-answers.ts <old folder of packs> <new folder>   Every tuning search of packs/test with its country given, asked of both: what differs besides the region?
import { existsSync, readFileSync } from "node:fs"
import { openPack } from "../../packs/engine/index.ts"
import { isHeld, rows } from "../../packs/test/rows.ts"
const open = (folder: string) => { const packs = new Map<string, any>(); return (c: string) => { if (!packs.has(c)) { const p = `${folder}/${c}.bin`; packs.set(c, existsSync(p) ? openPack(new Uint8Array(readFileSync(p)).buffer as ArrayBuffer) : null) } return packs.get(c) } }
const [before, after] = process.argv.slice(2, 4).map(open)
const list = (typeof rows === "function" ? (rows as any)() : rows).filter((r: any) => !isHeld(r))
const n = { asked: 0, moved: 0, confidence: 0, name: 0, region: 0 }, shown: string[] = []
for (const r of list) {
  const [a, b] = [before(r.country), after(r.country)].map((p) => p?.find(r.query, 1)[0] ?? null)
  n.asked++
  if (!a !== !b || (a && (a.lat !== b.lat || a.lng !== b.lng))) n.moved++, shown.push(`${r.query}: ${a?.name} -> ${b?.name}`)
  if (a && b) { if (Math.abs(a.confidence - b.confidence) > 1e-6) n.confidence++; if (a.name !== b.name) n.name++, shown.push(`${a.name} -> ${b.name}`); if (a.region !== b.region) n.region++ }
}
console.log(n, shown.slice(0, 12))
