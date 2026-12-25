// node lab/dump.ts <size> <every> : the numbers behind each Latin answer, for lab/confidence.py
import { writeFileSync } from "node:fs"
import { evaluator } from "./evaluate.ts"
const evaluate = await evaluator(process.argv[2], +(process.argv[3] ?? 1))
const { line, done } = evaluate({ explain: true, ...JSON.parse(process.argv[4] ?? "{}") }, true)
console.log(line)
writeFileSync(new URL("dump.json", import.meta.url), JSON.stringify(done!.filter((r) => r.hit?.why).map((r) => ({ kind: r.kind, sample: r.sample, near: r.near, query: r.query, name: r.hit.name, ...r.hit.why }))))
