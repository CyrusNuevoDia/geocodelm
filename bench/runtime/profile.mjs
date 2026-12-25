// node --cpu-prof --cpu-prof-interval=200 --cpu-prof-dir=/tmp/p <anything>, then node bench/runtime/profile.mjs /tmp/p [rows=25]: self time by function, in milliseconds.
import { readdirSync, readFileSync } from "node:fs"
const [folder, rows = "rows=25"] = process.argv.slice(2)
for (const file of readdirSync(folder)) {
  const { nodes, samples, timeDeltas } = JSON.parse(readFileSync(`${folder}/${file}`, "utf8"))
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const spent = new Map()
  samples.forEach((id, i) => {
    const { functionName, url, lineNumber } = byId.get(id).callFrame
    const name = `${functionName || "(anonymous)"} ${url.split("/").at(-1)}:${lineNumber + 1}`
    spent.set(name, (spent.get(name) ?? 0) + timeDeltas[i] / 1000)
  })
  for (const [name, ms] of [...spent].sort((a, b) => b[1] - a[1]).slice(0, +rows.split("=")[1])) console.log(ms.toFixed(1).padStart(8), name)
}
