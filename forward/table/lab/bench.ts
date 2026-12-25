const { open } = await import(`../${process.argv[2]}/dist/index.js`)
const g = await open()
for (const q of ["brooklin new york", "bogrholzhausen, North Rhine-Westphalia", "Нью Йорк Сити", "zilidubaj", "16 avenue victor hugo vanve", "paris", "cehrnyhsevskiy", "frankfurt am main", "san antonio texas"]) {
  g.forward(q)
  let best = 1e9
  for (let i = 0; i < 12; i++) { const t = performance.now(); g.forward(q); best = Math.min(best, performance.now() - t) }
  console.log(q.padEnd(44), best.toFixed(2), "ms")
}
