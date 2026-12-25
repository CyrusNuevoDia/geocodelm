// node cloud/try/say-stages.ts "パリ" ...   What each stage of a search weighed, and the answer.
import { candidates } from "../../packs/join/index.ts"
let seen: string[] = []
;(globalThis as any).watchSights = (_: string, sights: any[], rival: any) => seen.push(`rival ${rival?.name ?? "none"}, ${rival?.country ?? ""} ${rival?.confidence?.toFixed(2) ?? ""}: ` + sights.slice(0, 3).map((s) => `${s.sight.name}, ${s.country} v${s.sight.views.toFixed(1)} ${s.score.toFixed(1)} ${s.confidence.toFixed(2)}`).join("; "))
for (const a of process.argv.slice(2)) {
  seen = []
  const list = await candidates(a, { limit: 2 })
  console.log(`== ${a} -> ${list.map((p) => `${p.name}, ${p.region}, ${p.country} ${p.confidence}`).join(" | ")}\n${seen.map((s) => "     " + s).join("\n")}`)
}
