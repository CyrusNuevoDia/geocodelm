// node models/countries/rules/asia/try/numbers.ts: numbers that are no places, and postcodes that the file lacks. Prints the first answer of each pack that is over 0.3.
import { readFileSync } from "node:fs"
import { openPack } from "../../../engine/index.ts"
const packs = ["CN", "JP", "TW", "HK", "MO", "KR"].map((c) => { const f = readFileSync(`models/countries/dist/${c}.bin`); return openPack(f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength) as ArrayBuffer) })
const show = (text: string) => { const hits = packs.flatMap((p) => p.find(text, 1).filter((f) => f.confidence > 0.3).map((f) => `${f.country} ${f.name} (${f.kind}) ${f.confidence}`)); console.log(" ", text, "->", hits.join(" | ") || "nothing over 0.3"); return hits.length }
const others = ["13800138000", "020-81234567", "+86 138 0013 8000", "+81 3-1234-5678", "090-1234-5678", "010-1234-5678", "555-0199", "John Smith 555-0199", "20241105", "2024-11-05", "2024年11月5日", "1700000000", "1234567890", "order 100200", "order 1000001", "invoice 150001", "100", "12345", "100000", "123456", "1000001"]
console.log("no places"); console.log(`${others.filter(show).length} of ${others.length} get something`)
console.log("codes that may be missing"); for (const text of ["100081", "200433", "518055", "310027", "610065", "710072", "广东省深圳市 518999", "上海 200999", "成都市 610999", "New York 100001", "〒150-0001", "〒１５０－０００１", "150 0001", "〒150 0001 東京都渋谷区", "150-0001 東京都渋谷区神宮前1-2-3", "東京都千代田区1-1 100-8111", "100-8111", "東京都渋谷区神宮前1-2-3 1500001", "06236", "서울 06236", "200040", "830000", "672100"]) show(text)
