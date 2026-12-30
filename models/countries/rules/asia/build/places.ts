// node models/countries/rules/asia/build/places.ts   ->   datasets/packs/asia/<ISO>.json
//
// GeoNames' records of our countries, as a tree: areas with their seats folded in, then settlements. No sizes are considered here.
import { readFileSync, writeFileSync } from "node:fs"
import { KINDS, split } from "../kinds.ts"
import { CHINA, HONG_KONG, KOREA, NICKNAMES, VISITED } from "./extra.ts"
import { hangul, plain, spellings } from "../sound.ts"

export type Place = {
  /** 0 the country, 1 to 4 areas, 5 settlements. */
  level: number
  parent: number
  lat: number
  lng: number
  people: number
  /** Names in the country's own script, folded. The first is the usual one. */
  local: string[]
  /** Latin name without its kind, as shown, or "" where the local name says how it's spelled. Then others, only searched. */
  latin: string
  latins: string[]
  /** GeoNames id, feature code and number of other names, to choose what to keep. */
  id: number
  code: string
  /** The four digits China gives a prefecture, which its postcode file uses too. */
  gb?: string
  names: number
}

const D = "datasets/packs/asia/"
export const variants = new Map<string, string>()
{ const c = [...readFileSync(`${D}characters.txt`, "utf8")]; for (let i = 0; i < c.length; i += 2) variants.set(c[i], c[i + 1]) }
/** Small letters, one form of each character. */
export const fold = (text: string) => [...plain(text)].map((c) => variants.get(c) ?? c).join("").replace(/(?<=\p{Script=Han})[ゖけが](?=\p{Script=Han})/gu, "け")

type Row = { id: number; name: string; also: string[]; lat: number; lng: number; cls: string; code: string; country: string; a: string[]; people: number }
const rows: Row[] = readFileSync(`${D}rows.tsv`, "utf8").split("\n").filter(Boolean).map((line) => {
  const f = line.split("\t")
  return { id: +f[0], name: f[1], also: f[3].split(",").filter(Boolean), lat: +f[4], lng: +f[5], cls: f[6], code: f[7], country: f[8], a: f.slice(10, 14), people: +f[14] || 0 }
})
const byCountry = Map.groupBy(rows, (r) => r.country)
const regionNames = new Map(readFileSync("datasets/geonames/admin1CodesASCII.txt", "utf8").split("\n").map((l) => l.split("\t")).map(([code, name]) => [code, name]))

const LOCAL: Record<string, RegExp> = { CN: /^\p{Script=Han}+$/u, TW: /^\p{Script=Han}+$/u, HK: /^\p{Script=Han}+$/u, MO: /^\p{Script=Han}+$/u, JP: /^[\p{Script=Han}\u3040-\u30ff々〇ヶケ]+$/u, KR: /^[\uac00-\ud7a30-9]+$/u }

// How each character sounds, from pairs like "lai feng xian" and 来凤县.
const heard = new Map<string, Map<string, number>>()
for (const r of [...byCountry.get("CN")!, ...byCountry.get("TW")!]) {
  const han = r.also.filter((n) => LOCAL.CN.test(n)).map(fold)
  for (const spaced of r.also) if (/^[a-z]+( [a-z]+)+$/.test(spaced)) {
    const parts = spaced.split(" ")
    for (const h of han) if (h.length === parts.length) [...h].forEach((c, i) => { const s = heard.get(c) ?? heard.set(c, new Map()).get(c)!; s.set(parts[i], (s.get(parts[i]) ?? 0) + 1) })
  }
}
export const sounds = new Map([...heard].map(([c, s]) => [c, [...s].sort((a, b) => b[1] - a[1])[0][0]]))
const pinyin = (han: string) => [...han].map((c) => sounds.get(c) ?? "").join("")

const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180)) * 111.2
const letters = (s: string) => plain(s).replace(/[^a-z]/g, "")
const LATIN_TAIL = /[ -](?:Shi|City|Qu|District|Xian|County|Hsien|Qi|Banner|Zizhixian|Zizhiqu|Meng|League|Diqu|Prefecture|Zizhizhou|Zhen|Xiang|Township|Town|Jiedao|Subdistrict|Sheng|Province|Autonomous(?: \w+)?|Municipality|\w+zu|Ku|Ken|Fu|To|Gun|Ch[oō]|Machi|Mura|Son|Ward|Village|si|gu|gun|do|eup|myeon|dong|ga|ri)$/i
function bare(name: string) {
  let short = name.replace(/^City of /, "")
  while (LATIN_TAIL.test(short)) short = short.replace(LATIN_TAIL, "")
  return short
}
const TYPES: Record<string, string> = { Shi: "市", City: "市", Qu: "区", District: "区", Xian: "县", County: "县", Qi: "旗", Banner: "旗", Zizhixian: "自治县", Meng: "盟", Diqu: "地区", Zizhizhou: "自治州", Zhen: "镇", Xiang: "乡", Sheng: "省", Gun: "郡", Ku: "区", Machi: "町", Cho: "町", "Chō": "町", Mura: "村", Son: "村", Ken: "县", Fu: "府" }

function make(r: Row, level: number, parent: number, extra: string[] = []): Place {
  const { country } = r
  const type = TYPES[r.name.match(/[ -]([^ -]+)$/)?.[1]?.replace(/^./, (c) => c.toUpperCase()) ?? ""]
  const local = [...new Set([...extra, ...r.also, r.name].filter((n) => LOCAL[country].test(n)).map(fold))].filter((n) => (country === "JP" ? /\p{Script=Han}/u.test(n) || split(n, country).kind < 0 : true))
  // Kana-only readings are made from the Latin name instead, but みどり市 is a name.
  const han = country === "JP" ? local.filter((n) => /\p{Script=Han}/u.test(n)) : local
  const names = (han.length ? han : local).filter((n) => n.length > 1)
  names.sort((a, b) => rank(a) - rank(b) || a.length - b.length)
  function rank(n: string) { const { kind } = split(n, country); return kind < 0 ? 2 : type && KINDS[country][kind].tail !== type ? 1 : 0 }
  // One entry a stem: 章丘 and 章丘市 are the same name. Settlements keep fewer.
  const stems = new Map<string, string>()
  for (const n of names) { const s = split(n, country); const key = s.stem.length > 1 ? s.stem : n; if (!stems.has(key)) stems.set(key, n) }
  let latin = bare(level === 1 && country !== "TW" ? (regionNames.get(`${country}.${r.a[0]}`) ?? r.name) : r.name)
  const kept = [...stems.values()]
  const made = kept.map((n) => split(n, country).stem)
  const say = (n: string) => (country === "KR" ? hangul([...n]).join("") : country === "JP" ? "" : pinyin(n))
  const spell = spellings[country]
  // Said from the characters, the name needs no room. 湾里村 is "Wanli" or "Wanlicun".
  const own = spell(letters(latin))
  if (made.length && [made[0], kept[0]].some((n) => spell(letters(say(n))) === own)) latin = ""
  return { level, parent, lat: r.lat, lng: r.lng, people: r.people, local: kept, latin, latins: [], id: r.id, code: r.code, names: r.also.length }
}

/** Everyday Latin names beside the main one: letters only, sounding unlike what's there already. */
function others(r: Row, place: Place, most: number) {
  const spell = spellings[r.country]
  const seen = new Set([spell(letters(place.latin)), ...place.local.map((n) => spell(letters(r.country === "KR" ? hangul([...split(n, r.country).stem]).join("") : pinyin(split(n, r.country).stem))))])
  for (const n of r.also) {
    if (place.latins.length >= most) break
    if (!/^[\p{Script=Latin}\p{M}'’ -]+$/u.test(n) || /^[a-z]/.test(n) || /^[A-Z]{2,4}$/.test(n)) continue
    const key = spell(letters(bare(n)))
    if (key.length < 3 || seen.has(key)) continue
    seen.add(key); place.latins.push(bare(n))
  }
}

const NATION: Record<string, [string[], string, string[]]> = {
  CN: [["中国", "中华人民共和国", "中国大陆"], "China", ["PRC", "PR China", "Peoples Republic of China", "Mainland China", "CN", "CHN"]],
  JP: [["日本", "日本国"], "Japan", ["Nihon", "Nippon", "JP", "JPN"]],
  TW: [["台湾", "中华民国"], "Taiwan", ["ROC", "Republic of China", "TW", "TWN", "Formosa"]],
  HK: [["香港", "香港特别行政区"], "Hong Kong", ["HK", "HKG", "Hongkong", "Hong Kong SAR", "Hong Kong SAR China"]],
  MO: [["澳门", "澳门特别行政区"], "Macau", ["Macao", "MO", "MAC", "Macao SAR", "Macau SAR"]],
  KR: [["대한민국", "한국", "韩国", "南韩"], "South Korea", ["Korea", "Republic of Korea", "KR", "KOR", "ROK", "S Korea"]],
}
const HAND: Record<string, Record<string, string[]>> = {
  KR: { 서울: ["서울시"], 충청북도: ["충북"], 충청남도: ["충남"], 전라북도: ["전북", "전북특별자치도"], 전라남도: ["전남"], 경상북도: ["경북"], 경상남도: ["경남"], 강원: ["강원특별자치도"], 제주: ["제주특별자치도", "제주시"] },
}

for (const country of ["CN", "JP", "TW", "HK", "MO", "KR"]) {
  const all = byCountry.get(country)!
  const places: Place[] = []
  const middle = all.filter((r) => /^PPL[AC]/.test(r.code)).sort((a, b) => b.people - a.people)[0]
  const [local, latin, latins] = NATION[country]
  places.push({ level: 0, parent: -1, lat: middle.lat, lng: middle.lng, people: 0, local, latin, latins, id: 0, code: "PCLI", names: 0 })
  const put = (p: Place) => places.push(p) - 1
  /** Areas by their code at each level. */
  const at: Map<string, number>[] = [new Map(), new Map(), new Map(), new Map(), new Map()]
  // Taiwan's counties are its first level in every address. GeoNames puts two old provinces above them.
  const step = country === "TW" ? 1 : 0
  const towns = all.filter((r) => r.cls === "P" && !/^PPL[QWH]$|^PPLCH$/.test(r.code)).sort((a, b) => b.people - a.people || (a.code < b.code ? -1 : 1))
  const seats = [new Map<string, Row>(), new Map<string, Row>(), new Map<string, Row>(), new Map<string, Row>(), new Map<string, Row>()]
  for (const t of towns) {
    const rank = t.code === "PPLC" ? 1 : /^PPLA\d?$/.test(t.code) ? +(t.code[4] ?? 1) : 9
    for (let l = rank; l <= 4; l++) { const key = t.a[l - 1]; if (key && !seats[l].has(key)) seats[l].set(key, t) }
  }
  let unnamed = 0, moved = 0
  for (let level = 1; level <= 4; level++) {
    for (const r of all.filter((x) => x.code === `ADM${level + step}`)) {
      let parent = 0
      for (let l = level - 1; l > 0 && !parent; l--) parent = at[l].get(r.a[l - 1 + step]) ?? 0
      const p = make(r, level, parent)
      if (country === "JP" && level === 4 && !p.local.length) continue
      const seat = seats[level + step]?.get(r.a[level - 1 + step])
      if (seat && level === 2 && km(seat, r) > 60) console.log("   far seat:", r.name, seat.name, km(seat, r).toFixed(0))
      const city = (level === 2 && !seat) || (level === 1 && country === "CN" && /Beijing|Shanghai|Tianjin|Chongqing/.test(r.name)) ? towns.find((t) => t.people >= 100000 && letters(bare(t.name)) === letters(bare(r.name)) && km(t, r) < 200) : undefined
      if (city) { p.lat = city.lat; p.lng = city.lng; p.people ||= city.people }
      if (seat && level > 1 && level < 4 && km(seat, r) < (country !== "CN" ? (level === 2 ? 40 : 20) : level === 2 ? 330 : 80)) { if (km(seat, r) > 5) moved++; p.lat = seat.lat; p.lng = seat.lng; p.people ||= seat.people }
      // Some counties lack characters that their seat has: "Zhuji Shi", but 诸暨 for the town.
      if (!p.local.length) for (const t of towns) if (km(t, r) < 60 && letters(bare(t.name)) === letters(bare(r.name))) {
        const q = make(t, level, parent)
        if (!q.local.length) continue
        p.local = q.local; p.latin = q.latin
        break
      }
      if (!p.local.length) { unnamed++; if (level < 4) console.log("   no local name:", r.name, r.also.slice(0, 4).join(",")) }
      if (level <= 2) others(r, p, 12)
      if (country === "CN" && level === 2) p.gb = r.a[1]
      const i = put(p)
      if (r.a[level - 1 + step] && !at[level].has(r.a[level - 1 + step])) at[level].set(r.a[level - 1 + step], i)
    }
  }
  const areas = places.length
  // A settlement belongs to the area its codes name, or to the nearest one of the same prefecture.
  const inside = Map.groupBy(places.map((p, i) => i).filter((i) => places[i].level === (country === "HK" || country === "MO" ? 1 : country === "TW" ? 2 : 3) || (country === "JP" && places[i].level === 2)), (i) => { let a = i; while (places[a].level > 1) a = places[a].parent; return a })
  if (country === "CN") {
    // Most townships are filed under their province alone.
    for (const p of places) if (p.level === 4 && places[p.parent].level < 3) {
      let top = p.parent, best = 60
      while (places[top].level > 1) top = places[top].parent
      const above = p.parent
      for (const i of inside.get(top) ?? []) { const d = km(places[i], p); if (d < best && (places[above].level < 2 || places[i].parent === above)) { best = d; p.parent = i } }
    }
  }
  const same = new Map<string, number[]>()
  places.forEach((p, i) => { if (p.level > 1 && p.level < 5) for (const n of p.local) same.get(split(n, country).stem)?.push(i) ?? same.set(split(n, country).stem, [i]) })
  let merged = 0
  /** Settlements whose codes don't say which area they are in. */
  const guessed = new Set<Place>()
  for (const r of towns) {
    let byCode = true
    let parent = /^PPLC$|^PPLA$/.test(r.code) ? (at[1].get(r.a[step]) ?? 0) : country === "CN" && r.code === "PPLA2" ? (at[2].get(r.a[1]) ?? 0) : 0
    for (let l = 3; l > 0 && !parent; l--) parent = at[l].get(r.a[l - 1 + step] ?? "") ?? 0
    if (places[parent].level < 3 && places[parent].level > 0 && !/^PPLC$|^PPLA$/.test(r.code) && !(country === "CN" && r.code === "PPLA2")) {
      byCode = false
      let top = parent
      while (places[top].level > 1) top = places[top].parent
      let best = 60
      for (const i of inside.get(top) ?? []) { const d = km(places[i], r); if (d < best && (places[parent].level < 2 || places[i].parent === parent || i === parent)) { best = d; parent = i } }
    }
    const p = make(r, 5, parent)
    if (!byCode) guessed.add(p)
    // The town a township is named after is the same answer.
    const twin = p.local.flatMap((n) => same.get(split(n, country).stem) ?? []).find((i) => km(places[i], r) < (places[i].level < 4 ? 30 : 15))
    if (twin) { merged++; places[twin].people ||= r.people; places[twin].names += r.also.length; for (const n of p.local) if (!places[twin].local.some((m) => split(m, country).stem === split(n, country).stem)) places[twin].local.push(n); continue }
    if (r.people >= 100000 || /^PPLA2?$|^PPLC$/.test(r.code) || country === "HK" || country === "MO") others(r, p, 12)
    put(p)
  }
  if (country === "HK" || country === "MO") for (const r of all.filter((x) => x.cls !== "P" && x.cls !== "A")) { const p = make(r, 5, 0); if (p.local.length || p.latin) put(p) }
  for (const [stem, more] of Object.entries(HAND[country] ?? {})) { const p = places.find((q) => q.level === 1 && q.local.some((n) => n.startsWith(stem))); if (p) p.local.push(...more); else console.log("nobody called", stem) }
  const named = (name: string) => places.findIndex((q) => q.level < 4 && q.local.some((n) => n === fold(name) || (q.level < 3 && split(n, country).stem === split(fold(name), country).stem)))
  const blank = { people: 0, latin: "", latins: [], id: 0, code: "PPLA3", names: 9 }
  if (country === "CN") {
    let made = 0
    for (const e of CHINA) {
      const above = named(e.above), name = fold(e.name)
      if (above < 0) { console.log("   nothing above", e.name); continue }
      const { stem } = split(name, country)
      const old = places.find((p) => p.level === 3 && p.local.some((n) => split(n, country).stem === stem) && km(p, e) < (p.parent === above ? 150 : 60) && (p.parent === above || places[p.parent].level < 2 || places[above].level < 2))
      if (old && places[above].level > places[old.parent].level) old.parent = above
      if (old) { if (km(old, e) > 20) { old.lat = e.lat; old.lng = e.lng; console.log("   moved", name) } continue }
      places.splice(areasEnd(), 0, { ...blank, level: 3, parent: above, lat: e.lat, lng: e.lng, local: [name] }); made++
    }
    console.log(made, "new districts from memory")
  }
  if (country === "HK") for (const e of HONG_KONG) {
    const old = places.find((p) => p.level > 0 && letters(bare(p.latin)) === letters(bare(e.latin)) && km(p, e) < 25)
    if (old) { if (!old.local.includes(fold(e.name))) old.local.unshift(fold(e.name)); old.people ||= 50000 }
    else places.push({ ...blank, level: 5, parent: 0, lat: e.lat, lng: e.lng, latin: e.latin, local: [fold(e.name)], people: 50000 })
  }
  if (country === "KR") for (const e of KOREA) {
    const old = places.find((p) => p.local.some((n) => split(n, country).stem === e.name) && km(p, e) < 10)
    if (old) old.people ||= 30000
    else places.push({ ...blank, level: 5, parent: 0, lat: e.lat, lng: e.lng, local: [e.name], people: 30000 })
  }
  for (const line of VISITED[country]?.split(/[,\n]/) ?? []) {
    const [name, latin, lat, lng] = line.trim().split("|"), at = { lat: +lat, lng: +lng }
    const old = places.find((p) => p.level > 0 && km(p, at) < 20 && p.local.some((n) => n === fold(name) || split(n, country).stem === split(fold(name), country).stem))
    if (old) { old.people ||= 50000; if (!old.latins.includes(latin) && old.latin !== latin) old.latins.push(latin) }
    else places.push({ ...blank, level: 5, parent: 0, ...at, latin, local: [fold(name)], people: 50000 })
  }
  // Some areas have their point in another part of the country. The middle of their towns is better.
  const under = new Map<number, Place[]>()
  for (const p of places) if (p.level === 5 && !guessed.has(p)) for (let up = p.parent; up > 0; up = places[up].parent) under.get(up)?.push(p) ?? under.set(up, [p])
  const half = (l: number[]) => l.sort((a, b) => a - b)[l.length >> 1]
  let off = 0
  for (const [i, list] of under) if (list.length > 4 && places[i].level > 1) {
    const mid = { lat: half(list.map((p) => p.lat)), lng: half(list.map((p) => p.lng)) }
    if (km(mid, places[i]) > (country === "CN" ? (places[i].level === 2 ? 250 : 80) : 25)) { off++; places[i].lat = mid.lat; places[i].lng = mid.lng }
  }
  if (country === "JP") {
    const plainName = (n: string) => letters(n.trim().replace(/ (?:Shi|Ku|Machi|Cho|Mura|Son|Gun|Ken|Fu|To)$/, ""))
    const posts = Map.groupBy(readFileSync(`${D}posts.tsv`, "utf8").split("\n").map((l) => l.split("\t")).filter((f) => f[0] === "JP" && / Ku$/.test(f[7] || f[5])), (f) => `${plainName(f[3])}|${plainName(f[7]) || plainName(f[5])}`)
    for (const p of places) if (p.level > 1 && p.local[0]?.endsWith("区")) {
      let top = p
      while (top.level > 1) top = places[top.parent]
      const list = posts.get(`${letters(top.latin)}|${letters(p.latin)}`) ?? []
      const mid = { lat: half(list.map((f) => +f[9])), lng: half(list.map((f) => +f[10])) }
      // The file is good for the wards of cities alone, and only counts where the point is nowhere near any of its codes.
      if (list.length > 29 && list.every((f) => km({ lat: +f[9], lng: +f[10] }, p) > 25)) { off++; p.lat = mid.lat; p.lng = mid.lng }
    }
  }
  console.log(country, off, "areas set to the middle of their towns or postcodes")
  // China has old and new records of some counties. The one with a seat stays.
  if (country === "CN") {
    const seen = new Map<string, Place>()
    for (const p of [...places].sort((a, b) => b.people - a.people || b.local.length - a.local.length)) if (p.level === 3 && p.local[0]) {
      let top = p.parent
      while (places[top].level > 1) top = places[top].parent
      const key = p.local[0] + top, first = seen.get(key)
      if (!first) { seen.set(key, p); continue }
      if (first.parent !== p.parent && places[first.parent].level > 1 && places[p.parent].level > 1) continue
      p.lat = first.lat; p.lng = first.lng
    }
  }
  for (const [name, more] of NICKNAMES[country] ?? []) { const p = places[named(name)]; if (p) p.local.push(...more.map(fold)); else console.log("   nobody called", name) }
  function areasEnd() { return places.length }
  // Areas come first, in the order of their levels, and parents before children.
  const sorted = places.map((_, i) => i).sort((a, b) => places[a].level - places[b].level || a - b)
  const now = new Map(sorted.map((old, i) => [old, i]))
  const final = sorted.map((i) => ({ ...places[i], parent: places[i].parent < 0 ? -1 : now.get(places[i].parent)! }))
  places.length = 0
  for (const p of final) places.push(p)
  writeFileSync(`${D}${country}.json`, JSON.stringify(places))
  console.log(country, areas, "areas,", places.length - areas, "settlements,", unnamed, "areas without a local name,", moved, "moved to their seat,", merged, "towns merged; Latin name stored for", places.filter((p) => p.latin).length)
  for (const level of [1, 2, 3, 4, 5]) for (const p of places.filter((q) => q.level === level).filter((_, i, a) => i % Math.ceil(a.length / 3) === 0)) console.log("  ", level, places[p.parent].local[0] ?? places[p.parent].latin, p.local.join("/"), "|", p.latin, "|", p.latins.join(","), p.lat, p.lng, p.people)
}
writeFileSync(`${D}sounds.json`, JSON.stringify([...sounds]))
console.log(sounds.size, "characters with a sound")
