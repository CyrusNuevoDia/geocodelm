#!/bin/bash
# extras/api/test/cost.sh <joined dist> <forward dist>   Time to the first answer and memory in Node, of the package alone and joined.
cat > /tmp/cost.mjs <<'J'
import { readdirSync, statSync } from "node:fs"
const [folder, how] = process.argv.slice(2)
const memories = new Set(), instantiate = WebAssembly.instantiate
WebAssembly.instantiate = async (...given) => { const made = await instantiate(...given); for (const x of Object.values((made.instance ?? made).exports)) if (x instanceof WebAssembly.Memory) memories.add(x); return made }
// Node doesn't count WASM memory as external, and a Worker keeps every file it has imported.
const files = readdirSync(folder, { recursive: true }).map((f) => `${folder}/${f}`).filter((f) => /\.(bin|txt|json)$/.test(f) && !f.includes("/reverse/")).reduce((sum, f) => sum + statSync(f).size, 0)
const MB = (b) => +(b / 2 ** 20).toFixed(0)
const used = () => { gc(); gc(); const m = process.memoryUsage(); return [m.rss, m.heapUsed, m.external, [...memories].reduce((sum, x) => sum + x.buffer.byteLength, 0)].map(MB) }
const bare = used()
const at = performance.now()
const module = await import(`${folder}/index.js`)
const geocode = module.geocode ?? (await module.open()).forward
await geocode("Oslo")
const first = performance.now() - at
if (how === "time") { console.log(first.toFixed(0)); process.exit() }
const say = (label) => { const [rss, heap, external, wasm] = used(); console.log(`  ${label.padEnd(34)} heap ${heap}, buffers ${external}, WASM ${wasm}, resident ${rss} (${bare[0]} before). All files, if kept: ${MB(files)}. MB`) }
say("geocode a name")
const TEXTS = "Paris,Bavaria,Springfield,München,東京,Калифорния,Rio de Janeiro,Lagos,Dhaka,Reykjavik".split(",")
for (let i = 0; i < 300; i++) await geocode(TEXTS[i % 10] + (i > 9 ? ` ${String.fromCharCode(97 + (i % 26))}` : ""))
say("300 names")
if (!module.geocode) process.exit()
for (const text of ["90210", "10115 Berlin", "SW1A 1AA", "75018 Paris"]) await geocode(text); say("and postcodes")
await geocode("48.8566, 2.3522"); say("and a typed position")
await module.candidates("Springfield", { country: "US" }); say("and candidates with a country")
await module.places("From Oslo to Lima, then Bavaria."); say("and places in a text")
J
for i in 1 2 3 4 5 6 7 8 9; do node --expose-gc /tmp/cost.mjs "$PWD/$2" time >> /tmp/alone; node --expose-gc /tmp/cost.mjs "$PWD/$1" time >> /tmp/joined; done
for of in alone joined; do echo "first answer, $of: median $(sort -n /tmp/$of | sed -n 5p) ms of $(sort -n /tmp/$of | paste -sd' ' -)"; done
echo alone; node --expose-gc /tmp/cost.mjs "$PWD/$2" memory
echo joined; node --expose-gc /tmp/cost.mjs "$PWD/$1" memory
