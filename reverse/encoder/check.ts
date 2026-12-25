// node check.ts <package folder>: the shipped reader must agree with the native encoder on every point that pack.py wrote to work/.
import { readdirSync, readFileSync } from "node:fs"
import { resolve } from "node:path"

const { open } = await import(resolve(process.argv[2], "dist/index.js"))
const package_ = await open()
const head = JSON.parse(readFileSync(resolve(process.argv[2], "dist/head.json"), "utf8"))
for (const file of readdirSync("work").filter((f) => f.startsWith("check-"))) {
  const { buffer, byteOffset, byteLength } = readFileSync(`work/${file}`)
  const all = new Float64Array(buffer.slice(byteOffset, byteOffset + byteLength))
  const n = all.length / 3
  const [lats, lngs, want] = [0, 1, 2].map((i) => all.subarray(i * n, (i + 1) * n))
  const began = performance.now()
  const cpu = process.cpuUsage()
  const { town, region } = package_.label(lats, lngs)
  const { user } = process.cpuUsage(cpu)
  let wrong = 0
  let apart = 0
  for (let i = 0; i < n; i++) {
    if (want[i] < head.towns ? town[i] !== want[i] : want[i] === head.sea ? region[i] >= 0 && lats[i] > -60 : town[i] !== -1) wrong++
    if (i % 200) continue
    const hit = package_.reverse(lats[i], lngs[i])
    const id = town[i] < 0 ? null : package_.town(town[i]).name
    if ((hit?.city ?? null) !== id) apart++
  }
  console.log(file, n, "points,", wrong, "unlike the encoder,", apart, "where reverse() and label() differ,", Math.round(performance.now() - began), "ms,", Math.round(n / (user / 1e6)), "points per CPU second")
}
