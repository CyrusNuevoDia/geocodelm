// node cloud/try/names.ts   Country names in 40 languages and state names as GeoNames writes them, typed alone. None of it comes from the world test.
import { readFileSync } from "node:fs"
import { geocode } from "../../packs/join/index.ts"
const users = new Map<string, number>(JSON.parse(readFileSync("data/world/users.json", "utf8")).map((u: any) => [u.country, u.users]))
const languages = "en zh ja es de fr pt it ru ko nl pl tr ar id vi th sv da nb fi cs hu ro uk el he hi bn fa bg hr sr sk lt ca ms fil ta ur".split(" ")
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
const said = new Map<string, Set<string>>()
for (const l of languages) for (const c of users.keys()) {
  const name = new Intl.DisplayNames(l, { type: "region" }).of(c)
  if (name && name !== c) (said.get(name.toLowerCase()) ?? said.set(name.toLowerCase(), new Set()).get(name.toLowerCase())!).add(c)
}
for (const [name, c] of Object.entries({ usa: "US", "u.s.a": "US", us: "US", uk: "GB", "u.k.": "GB", england: "GB", britain: "GB", "great britain": "GB", uae: "AE", "south korea": "KR", korea: "KR", holland: "NL", "czech republic": "CZ", eeuu: "US", "ee.uu.": "US", "estados unidos": "US", rusia: "RU", "中国": "CN", "美国": "US", "英国": "GB", "韩国": "KR", "日本": "JP", "德国": "DE", "法国": "FR", "台湾": "TW", "アメリカ": "US", "イギリス": "GB", "韓国": "KR", "россия": "RU", "рф": "RU", "сша": "US", "україна": "UA" })) said.set(name, new Set([c]))
const show = (h: any) => (h ? `${h.name}, ${h.region}, ${h.country} ${h.confidence}` : "nothing")
let right = 0; const wrong: string[] = []
for (const [name, codes] of said) { const h = await geocode(name); if (h && codes.has(h.country) && !h.region) right++; else wrong.push(`${name} (${[...codes]}) -> ${show(h)}`) }
console.log(`countries ${right}/${said.size}`); console.log(wrong.filter((_, i) => i % Math.ceil(wrong.length / 70) === 0).join("\n"))
right = 0; let all = 0; const off: string[] = []
for (const line of readFileSync("data/geonames/admin1CodesASCII.txt", "utf8").trimEnd().split("\n")) {
  const [code, name] = line.split("\t"), c = code.slice(0, 2)
  if ((users.get(c) ?? 0) < 3e7) continue
  all++
  const h = await geocode(name)
  if (h && h.country === c && (!h.region || plain(h.region) === plain(name) || plain(h.name) === plain(name))) right++; else off.push(`${name} (${c}) -> ${show(h)}`)
}
console.log(`states ${right}/${all}`); console.log(off.filter((_, i) => i % Math.ceil(off.length / 60) === 0).join("\n"))
process.exit()
