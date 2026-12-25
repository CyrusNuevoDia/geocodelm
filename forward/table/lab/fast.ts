// node lab/fast.ts <size> ['{"unknown":8}'] [--misses kind] : the three scores without the sandbox and the size check. Weights can be overridden.
import { readFileSync } from "node:fs"
import { cases, isHeld } from "../../../bench/cases.ts"
import { distanceKm } from "../../../bench/places.ts"
const args = process.argv.slice(2)
const flag = args.indexOf("--misses")
const listed = flag >= 0 ? args.splice(flag)[1] : undefined
const [size, ...trials] = args
const read = (f: string) => readFileSync(new URL(`../../../data/${f}`, import.meta.url), "utf8").trimEnd().split("\n").map((l) => JSON.parse(l))
const EVERY = +(process.env.EVERY ?? 1) // take one dev row in so many
const dev = read("bench/dev.jsonl").filter((r, i) => r.kind !== "reverse" && i % EVERY === 0 && (EVERY === 1 || !/exact|hinted|known/.test(r.kind) || i % (4 * EVERY) === 0))
const messy = read(process.env.MESSY ?? "bench/messy.jsonl").slice(0, +(process.env.N ?? 1500))
const real = cases.filter((c) => !isHeld(c.query) && !c.kind.startsWith("reverse")).map((c) => ({ kind: c.kind, query: c.query, ...c.truth }))
for (const trial of trials.length ? trials : ["{}"]) {
  ;(globalThis as any).WEIGHTS = JSON.parse(trial)
  let t = performance.now()
  const { open } = await import(`../${size}/dist/index.js?${encodeURIComponent(trial)}`)
  const { forward } = await open()
  const startup = performance.now() - t
  const run = (rows: any[]) => rows.map((r) => { t = performance.now(); const hit = forward(r.query); return { ...r, hit, ms: performance.now() - t, near: hit && r.lat !== undefined && distanceKm(hit.lat, hit.lng, r.lat, r.lng) <= (r.km ?? 25) } })
  const pc = (rs: any[], f: (r: any) => boolean) => (100 * rs.filter(f).length) / rs.length
  const D = run(dev)
  const cut = D.filter((r) => r.kind === "fake").map((r) => r.hit?.confidence ?? -1).sort((a, b) => b - a)[Math.floor(50 / EVERY)]
  const ok = (r: any) => r.near && r.hit.confidence > cut
  const kinds = Map.groupBy(D.filter((r) => r.kind !== "fake"), (r) => r.kind + "/" + r.sample[0])
  const cells = [...kinds].map(([k, rs]) => [k, pc(rs, ok), pc(rs, (r) => r.near)] as const)
  const mean = cells.reduce((a, c) => a + c[1], 0) / cells.length
  const O = run(real), M = run(messy)
  const outside = pc(O, (r) => r.near), mess = pc(M, (r) => r.near)
  const ms = [...D, ...O, ...M].map((r) => r.ms).sort((a, b) => a - b)
  console.log(`${size} ${trial} MEAN ${((mean + outside + mess) / 3).toFixed(2)} dev ${mean.toFixed(2)} outside ${outside.toFixed(1)} messy ${mess.toFixed(1)} cut ${cut.toFixed(3)} startup ${startup | 0} ms p50 ${ms[ms.length >> 1].toFixed(1)} p95 ${ms[Math.floor(ms.length * 0.95)].toFixed(1)} max ${ms.at(-1)!.toFixed(0)}`)
  if (!process.env.BRIEF) {
    console.log("  " + cells.map(([k, a, b]) => `${k} ${a.toFixed(1)}(${b.toFixed(0)})`).join(" "))
    console.log("  " + [...Map.groupBy(O, (r) => r.kind)].map(([k, rs]) => `${k} ${pc(rs, (r) => r.near).toFixed(1)}`).join(", "))
    const did: Record<string, any[]> = {}
    for (const r of M) for (const d of r.did) (did[d] ??= []).push(r)
    console.log("  " + Object.entries(did).map(([k, rs]) => `${k} ${pc(rs, (r) => r.near).toFixed(0)}`).join(", "))
  }
  if (listed) for (const r of [...O, ...M, ...D.map((r) => ({ ...r, near: r.kind === "fake" ? r.hit === null || r.hit.confidence <= cut : ok(r) }))].filter((r) => !r.near && (r.kind === listed || r.did?.includes(listed) || (listed === "messy" && r.did)))) console.log(`    ${JSON.stringify(r.query)} -> ${r.hit ? `${r.hit.name}, ${r.hit.region}, ${r.hit.country} ${r.hit.confidence.toFixed(3)}` : "nothing"}`)
}
