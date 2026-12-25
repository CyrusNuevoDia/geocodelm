import { readdirSync, readFileSync } from "node:fs"
import { brotliCompressSync } from "node:zlib"
const dist = new URL(`../${process.argv[2]}/dist/`, import.meta.url)
let total = 15000 // about what index.js takes once minified
const parts = readdirSync(dist).filter((f) => f !== "index.js").map((f) => { const b = readFileSync(new URL(f, dist)); const n = b.length && brotliCompressSync(b).length; total += n; return `${f} ${(n / 1000).toFixed(0)}` })
console.log(process.argv[2], "KB", (total / 1000).toFixed(0), "|", parts.join(", "))
