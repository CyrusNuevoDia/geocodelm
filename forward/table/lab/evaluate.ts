// Scores a quick build on lab/samples.jsonl and the tuning half of the real searches, with any weights.
import { readFileSync } from "node:fs"
import { cases, isHeld } from "../../../bench/cases.ts"
import { distanceKm } from "../../../bench/places.ts"
export const rows: any[] = readFileSync(new URL("samples.jsonl", import.meta.url), "utf8").trimEnd().split("\n").map((l) => JSON.parse(l))
for (const c of cases) if (!isHeld(c.query) && !c.kind.startsWith("reverse")) rows.push({ kind: "real", sample: "", query: c.query, ...c.truth })
export async function evaluator(size: string, every: number) {
  const { open, weights } = await import(`../${size}/dist/index.js`)
  const { forward } = await open()
  const seen = new Map<string, number>()
  const mine = rows.filter((r) => { const k = r.kind + r.sample; const n = seen.get(k) ?? 0; seen.set(k, n + 1); return n % (r.kind === "real" ? 1 : every) === 0 })
  const base = structuredClone(weights)
  return (trial: Record<string, any>, full = false) => {
    Object.assign(weights, structuredClone(base), trial, { slips: { ...base.slips, ...trial.slips } })
    const t = performance.now()
    const done = mine.map((r) => { const hit = forward(r.query); return { ...r, hit, c: hit?.confidence ?? -1, near: !!hit && r.lat !== undefined && distanceKm(hit.lat, hit.lng, r.lat, r.lng) <= (r.km ?? 25) } })
    const groups = Map.groupBy(done, (r) => `${r.kind}${r.sample && "/" + r.sample[0]}`)
    const fakes = groups.get("fake")!.map((r) => r.c).sort((a, b) => b - a)
    const cut = fakes[Math.floor(fakes.length * 0.05)]
    const rate = (k: string, sure: boolean) => { const g = groups.get(k)!; return (100 * g.filter((r) => r.near && (!sure || r.c > cut)).length) / g.length }
    const cells = ["new-latin/u", "new-latin/w", "new-other/u", "new-other/w", "typo/u", "typo/w"]
    const sure = cells.map((k) => rate(k, true)), near = cells.map((k) => rate(k, false))
    const [real, messy] = [rate("real", false), rate("messy", false)]
    // Exact, hinted and known names are taken as 98.
    const dev = (sure.reduce((a, b) => a + b) + 8 * 98) / 14
    return { score: (dev + real + messy) / 3, line: `${((dev + real + messy) / 3).toFixed(2)} dev ${dev.toFixed(1)} real ${real.toFixed(1)} messy ${messy.toFixed(1)} | ${cells.map((k, i) => `${k} ${sure[i].toFixed(0)}(${near[i].toFixed(0)})`).join(" ")} cut ${cut.toFixed(2)} ${((performance.now() - t) / mine.length).toFixed(1)} ms`, done: full ? done : undefined }
  }
}
