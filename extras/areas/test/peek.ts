// Scratch: tuning rows only.
import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()
const isHeld = (q: string) => createHash("sha256").update(fold(q)).digest()[0] % 2 === 1
const AREA = /^(country|region|macroregion|dependency|empire)$/
for (const dir of ["data/outside/pelias", "data/outside/full/pelias/test_cases"])
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
    const { tests } = JSON.parse(readFileSync(`${dir}/${file}`, "utf8"))
    const areas = (tests ?? []).filter((t: any) => {
      if (typeof t.in?.text !== "string") return false
      const ps = [t.expected?.properties ?? []].flat().filter((p: any) => typeof p === "object")
      const p = ps[0] ?? {}
      return ps.some((p: any) => AREA.test(p.layer ?? "")) || AREA.test(t.in.layers ?? "") || (!!p.name && [p.country, p.region, p.macroregion, p.dependency].includes(p.name)) || JSON.stringify(t.expected ?? {}).match(/:(country|region|macroregion|dependency):/)
    })
    const open = areas.filter((t: any) => !isHeld(t.in.text))
    if (areas.length) console.log(`## ${dir}/${file} ${tests.length} tests, ${areas.length} areas, ${open.length} open`)
    for (const t of open) console.log(JSON.stringify([t.status, t.in, [t.expected.properties ?? []].flat().slice(0, 2), t.expected.coordinates]).slice(0, 300))
  }
