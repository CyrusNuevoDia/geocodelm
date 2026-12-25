// node lab/try.ts 5mb "query" ... : shows the answer to each query
const { open } = await import(`../${process.argv[2]}/dist/index.js`)
let t = performance.now()
const g = await open()
console.log("startup", Math.round(performance.now() - t))
for (const q of process.argv.slice(3)) {
  t = performance.now()
  const h = g.forward(q)
  console.log(q, "->", h && `${h.name}, ${h.region}, ${h.country} ${h.confidence.toFixed(3)}`, `${(performance.now() - t).toFixed(1)} ms`)
}
