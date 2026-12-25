import { readFileSync, readdirSync } from "node:fs"
const dir = process.argv[2]
const p = JSON.parse(readFileSync(dir + "/" + readdirSync(dir).filter((f) => f.endsWith(".cpuprofile")).at(-1), "utf8"))
const self = new Map(), nodes = new Map(p.nodes.map((n) => [n.id, n]))
p.samples.forEach((id, i) => { const n = nodes.get(id).callFrame; const k = `${n.functionName}:${n.lineNumber}:${n.columnNumber}`; self.set(k, (self.get(k) ?? 0) + p.timeDeltas[i] / 1000) })
console.log([...self].sort((a, b) => b[1] - a[1]).slice(0, +(process.argv[3] ?? 22)).map(([k, v]) => `${v.toFixed(0).padStart(6)} ms ${k}`).join("\n"))
