import { readFileSync } from "node:fs"
import { channel } from "../src/search.ts"
import { scriptOf } from "../src/channel.ts"
import { symbols } from "../src/symbols.ts"
import { places, plainForms } from "./common.ts"
const KEEP = +process.argv[2], TOP = +(process.argv[3] ?? places.length)
const engine = channel(new WebAssembly.Module(readFileSync("src/search.wasm")), JSON.parse(readFileSync("lab/rules.json", "utf8")), 14)
const penalty = (i: number) => 24.6 - Math.log2(places[i].population + 300)
const f: string[] = [], o: number[] = []; for (let i = 0; i < TOP; i++) for (const s of plainForms[i]) { f.push(s); o.push(i) }
const lex = engine.lexicon(f, o, o.map(penalty))
for (let r = 0; r < 2; r++)
for (const q of ["Urumci", "citni", "Shehn'jan", "Bobodjulaso", "darmastata", "Kwei-hwa-ting", "버너비", "세인트피터즈버그", "Конкордия", "加德滿都", "ナーグプル"]) {
    const stats = { tried: 0 }
    const t = performance.now()
    const n = engine.prepare(symbols(q), scriptOf(symbols(q)))
    const t1 = performance.now() - t
    let m: any[] = []
    for (const limit of [16, 26, 40, 60]) { m = engine.search(lex, n, KEEP, limit, stats); if (m.length) break }
    if (r) console.log(q, scriptOf(symbols(q)), stats.tried, (performance.now() - t).toFixed(1), t1.toFixed(2), m.slice(0, 3).map((x) => places[x.place].name + " " + x.cost.toFixed(1)).join(", "))
}
