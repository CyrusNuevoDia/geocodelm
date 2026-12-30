// node models/countries/rules/asia/try/quoted.ts: the searches that NOTES.md quotes, through the engine on the finished packs.
import { readFileSync } from "node:fs"
import { openPack } from "../../../engine/index.ts"
const open = (c: string) => { const f = readFileSync(`models/countries/dist/${c}.bin`); return openPack(f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength) as ArrayBuffer) }
const packs = { CN: open("CN"), JP: open("JP") }
for (const [c, text] of [["CN", "大阪府大阪市北区"], ["CN", "Yiwu Airport"], ["CN", "Yiliang County, Yunnan"], ["CN", "830000"], ["CN", "大县"], ["CN", "临区"], ["CN", "东"], ["JP", "Hanaokayama Kumamoto"], ["JP", "misato saitama"], ["JP", "東京都杉並区"]] as const)
  console.log(c, text, "->", packs[c].find(text, 3).map((f) => `${f.name}, ${f.region} ${f.lat},${f.lng} ${f.kind} ${f.confidence}`).join(" | ") || "nothing")
