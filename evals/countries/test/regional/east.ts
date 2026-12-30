// node evals/countries/test/regional/east.ts
//
// Writes the searches for China, Japan and Australia to datasets/regions/test-east/east.jsonl, and checks their answers by a second route.
// Needs datasets/regions/test-east/outlines.jsonl (east_areas.py) and datasets/regions/test-east/admin.tsv (GeoNames' records of class A for the same
// countries). Copy the result to evals/countries/test/regional/east.jsonl.
import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { fold } from "../../../noise.ts"
import { distanceKm } from "../../../places.ts"
import { isHeld, type Row } from "./rows.ts"

type Outline = { id: string; level: string; country: string; name: string; lat: number; lng: number; km2: number; province: string | null; around: [string, string][] }
type Post = { code: string; place: string; state: string; abbr: string; second: string; third: string; lat: number; lng: number; accuracy: number }

const DATA = resolve(import.meta.dirname, "../../../../datasets")
const lines = (path: string) => readFileSync(`${DATA}/${path}`, "utf8").trimEnd().split("\n")
const NEAR = 25

// Names in China's minority regions, Hong Kong and Macau carry a second script after a space.
const NAMELESS = "阿克赛钦"
const local = (name: string | null) => name?.match(/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々〇ヶ]+/u)?.[0] ?? name ?? ""
const outlines: Outline[] = lines("regions/test-east/outlines.jsonl").map((l) => {
  const o = JSON.parse(l)
  // Aksai Chin has no region code, and lends its name to everything else without one.
  return { ...o, name: o.country === "AU" ? o.name : local(o.name), province: o.province === NAMELESS ? null : local(o.province), around: o.around.map(([level, name]: string[]) => [level, local(name)]) }
})
// A coastal outline takes in its sea, so its middle can be far from the town. The middle of the smaller areas inside is on land.
const inner = new Map<string, Outline[]>()
for (const o of outlines)
  if (o.country === "CN" || o.country === "JP") for (const [level, name] of o.around) inner.get(`${o.country}${o.province}${level}${name}`)?.push(o) ?? inner.set(`${o.country}${o.province}${level}${name}`, [o])
const middle = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]
for (const o of outlines) {
  const parts = o.level === "region" ? [] : (inner.get(`${o.country}${o.province}${o.level}${o.name}`) ?? [])
  if (parts.length >= 8) [o.lat, o.lng] = [middle(parts.map((p) => p.lat)), middle(parts.map((p) => p.lng))]
}
const post = new Map<string, Post[]>()
for (const line of lines("geonames-postcodes/allCountries.txt")) {
  const c = line.split("\t")
  if (c[0] !== "JP" && c[0] !== "AU") continue
  const row = { code: c[1], place: c[2], state: c[3], abbr: c[4], second: c[5], third: c[7], lat: +c[9], lng: +c[10], accuracy: +c[11] }
  post.get(c[0])?.push(row) ?? post.set(c[0], [row])
}
const records = lines("regions/test-east/admin.tsv").map((l) => {
  const c = l.split("\t")
  return { ascii: c[2], names: [c[1], ...c[3].split(",")], lat: +c[4], lng: +c[5], level: c[7], country: c[8], first: c[10] }
})
const settled = lines("regions/test-east/settled.tsv").map((l) => l.split("\t")).map((c) => ({ names: [c[1], ...c[3].split(",")], lat: +c[4], lng: +c[5], country: c[8] }))
const seats = Map.groupBy(settled.filter((s) => s.country === "CN").flatMap((s) => s.names.map((name) => ({ ...s, name }))), (s) => s.name)
const provinces = new Map(lines("geonames/admin1CodesASCII.txt").map((l) => l.split("\t")).map((c) => [c[0], c[2]]))

const radius = (o: Outline) => Math.sqrt(o.km2 / Math.PI)
const order = (seed: string) => createHash("sha256").update(seed).digest().readUInt32LE()
const sample = <T>(list: T[], count: number, seed: (item: T) => string) => list.map((item) => ({ item, at: order(seed(item)) })).sort((a, b) => a.at - b.at).slice(0, count).map((r) => r.item)
const variants = (name: string) => [name, name.replaceAll("臺", "台"), name.replaceAll("台", "臺")]
const council = (name: string) => fold(name).replace(/\b(the|city|shire|town|district|municipality|rural|regional|region|aboriginal|council|of)\b/g, "").replace(/ +/g, " ").trim()
const recordOf = (o: { lat: number; lng: number; name: string; country: string }) =>
  records.filter((r) => r.country === o.country && (o.country === "AU" ? r.level === "ADM2" && council(r.ascii) === council(o.name) : variants(o.name).some((n) => r.names.includes(n)))).sort((a, b) => distanceKm(a.lat, a.lng, o.lat, o.lng) - distanceKm(b.lat, b.lng, o.lat, o.lng))[0]
/** False where GeoNames puts the same area elsewhere. Outlines that take in a lot of sea have their middle far from the land. */
const agreed = (o: Outline) => {
  const r = recordOf(o)
  return !r || distanceKm(r.lat, r.lng, o.lat, o.lng) <= Math.max(NEAR, radius(o))
}
/** From a Chinese county's middle to its seat, where GeoNames has a seat of that name. */
const seatKm = (o: Outline) =>
  [o.name, o.name.replace(/[区县市旗]$/u, "")].flatMap((n) => seats.get(n) ?? []).map((s) => distanceKm(s.lat, s.lng, o.lat, o.lng)).sort((a, b) => a - b).find((km) => km < 100)
const count = <T>(list: T[], key: (item: T) => string) => list.reduce((map, item) => map.set(key(item), (map.get(key(item)) ?? 0) + 1), new Map<string, number>())

const rows: Row[] = []
const seen = new Set<string>()
let doubled = 0
const outlineOf = new Map<string, Outline>()
function add(group: string, country: string, kind: string, query: string, truth: { lat: number; lng: number }, km: number, source: string) {
  if (seen.has(query)) return doubled++
  seen.add(query)
  if ("around" in truth) outlineOf.set(query, truth as Outline)
  rows.push({ group, country, kind, query, lat: truth.lat, lng: truth.lng, km: Math.ceil(Math.max(NEAR, km)), source })
}
const OSM = "Overture outline"

// ---------- China
const second = (o: Outline) => o.around.find(([level]) => level === "county")?.[1]
const short = (name: string) => {
  const bare = name.replace(/(维吾尔|壮族|回族)?自治区$|特别行政区$|[省市]$/u, "")
  if (/自治[县州旗]$/u.test(name) || name.length < 3) return name
  return bare === name ? name.replace(/(地区|新区|[区县盟])$/u, "") : bare
}
const counties = outlines.filter((o) => o.country === "CN" && o.level === "localadmin" && o.province && /[区县市旗]$/u.test(o.name) && (second(o) || /市$/u.test(o.province)))
const beforeCheck = counties.length
counties.splice(0, counties.length, ...counties.filter((o) => agreed(o) && !((seatKm(o) ?? 0) > Math.max(NEAR, radius(o)))))
console.log(`China: ${beforeCheck} districts and counties, ${beforeCheck - counties.length} left out because GeoNames puts them or their seat out of reach`)
const chain = (o: Outline) => `${o.province}${second(o) ?? ""}${o.name}`
const china = (kind: string, query: string, o: Outline, km = radius(o)) => add("china", "CN", kind, query, o, km, OSM)
for (const o of sample(counties, 45, (o) => `full ${o.id}`)) china("province, city and district", chain(o), o)
for (const o of sample(counties, 45, (o) => `short ${o.id}`)) china("the same without 省, 市 and 区", `${short(o.province!)}${second(o) ? short(second(o)!) : ""}${short(o.name)}`, o)
for (const [i, o] of sample(counties.filter(second), 45, (o) => `city ${o.id}`).entries()) china("city and district", `${i % 2 ? second(o) : short(second(o)!)}${o.name}`, o)
const everywhere = count(outlines.filter((o) => ["county", "localadmin", "region"].includes(o.level) || (o.country !== "CN" && ["locality", "macrohood"].includes(o.level))), (o) => o.name)
for (const o of sample(counties.filter((o) => everywhere.get(o.name) === 1), 45, (o) => `alone ${o.id}`)) china("district or county alone", o.name, o)
const small = (o: Outline) => /[镇乡村]$|街道$/u.test(o.name) && o.around.some(([level]) => level === "localadmin")
for (const o of sample(outlines.filter((o) => o.country === "CN" && o.level === "locality" && o.province && radius(o) < NEAR && small(o)), 45, (o) => `town ${o.id}`)) {
  const [county, town] = [o.around.find(([level]) => level === "localadmin")![1], o.around.find(([level, name]) => level === "locality" && name !== o.name && /([镇乡]|街道)$/u.test(name))?.[1] ?? ""]
  china("township or village in its county", `${o.province}${second(o) ?? ""}${county}${town}${o.name}`, o, NEAR)
}
const ROADS = ["人民路", "中山路", "解放路", "建设路", "文化路", "和平路", "新华路", "人民东路", "长江路", "迎宾大道", "东风路", "胜利街"]
const ENDS = ["号", "号3栋2单元501室", "号院2号楼", "号(邮政局旁)"]
for (const [i, o] of sample(counties.filter((o) => radius(o) < 20), 45, (o) => `street ${o.id}`).entries())
  china("street address in Chinese", `${chain(o)}${ROADS[i % ROADS.length]}${1 + (order(o.id) % 300)}${ENDS[i % ENDS.length]}`, o, NEAR)
// The spelling in Latin letters is GeoNames', and the answer is the outline's.
const spelled = counties.flatMap((o) => {
  const own = records.find((r) => r.country === "CN" && r.level === "ADM3" && r.names.includes(o.name) && distanceKm(r.lat, r.lng, o.lat, o.lng) < 60)
  const above = second(o) && records.find((r) => r.country === "CN" && r.level === "ADM2" && r.names.includes(second(o)!))
  const province = own && provinces.get(`CN.${own.first}`)
  return own && province && (above || !second(o)) && /^[A-Z][a-z' -]+ (Xian|Qu|Shi)$/.test(own.ascii) ? [{ o, own: own.ascii, above: above ? above.ascii : "", province }] : []
})
const KINDS: Record<string, string> = { Xian: "County", Qu: "District", Shi: "City" }
const bare = (name: string) => name.replace(/ (Xian|Qu|Shi|Diqu)$/, "")
for (const [i, { o, own, above, province }] of sample(spelled, 45, (s) => `pinyin ${s.o.id}`).entries())
  china("pinyin chain", [[own, above, province].filter(Boolean).join(", "), [bare(own), bare(above), province].filter(Boolean).join(" ").toLowerCase(), [province, bare(above), own].filter(Boolean).join(" ")][i % 3], o)
for (const [i, { o, own, above, province }] of sample(spelled, 45, (s) => `english ${s.o.id}`).entries()) {
  const name = `${bare(own)} ${KINDS[own.split(" ").at(-1)!]}`
  china("English chain", [[name, bare(above), province, "China"], [name, province], [name, bare(above), `${province} Province`, "P.R. China"], [bare(own), province, "China"]][i % 4].filter(Boolean).join(", ").replace(/(Beijing|Shanghai|Tianjin|Chongqing) Province/, "$1"), o)
}
const LATIN_ROADS = ["Renmin Road", "Zhongshan Rd", "Jiefang Road", "Jianshe Rd", "Wenhua Road", "Heping Road", "Xinhua Rd", "Changjiang Road"]
for (const [i, { o, own, above, province }] of sample(spelled.filter((s) => radius(s.o) < 20), 30, (s) => `road ${s.o.id}`).entries())
  china("English street address", [`${i % 2 ? "No. " : ""}${1 + (order(o.id) % 300)} ${LATIN_ROADS[i % 8]}`, `${bare(own)} ${KINDS[own.split(" ").at(-1)!]}`, bare(above), province, i % 3 && "China"].filter(Boolean).join(", "), o, NEAR)

// ---------- Japan
const cityOf = (o: Outline) => o.around.find(([level, name]) => level === "locality" && /[市区町村]$/u.test(name))?.[1]
const japan = (kind: string, query: string, o: { lat: number; lng: number }, km: number, source = OSM) => add("japan", "JP", kind, query, o, km, source)
const allTowns = outlines.filter((o) => o.country === "JP" && o.level === "locality" && o.province && /[市区町村]$/u.test(o.name))
const towns = allTowns.filter(agreed)
console.log(`Japan: ${allTowns.length} municipalities, ${allTowns.length - towns.length} left out because GeoNames puts them elsewhere`)
const wards = outlines.filter((o) => o.country === "JP" && o.level === "macrohood" && /区$/u.test(o.name) && o.province && /市$/u.test(cityOf(o) ?? ""))
const gun = (o: Outline) => o.around.find(([, name]) => /郡$/u.test(name))?.[1] ?? ""
for (const [i, o] of sample(towns, 50, (o) => `full ${o.id}`).entries()) japan("prefecture and municipality", `${o.province}${i % 2 ? gun(o) : ""}${o.name}`, o, radius(o))
for (const o of sample(towns.filter((o) => everywhere.get(o.name) === 1), 45, (o) => `alone ${o.id}`)) japan("municipality alone", o.name, o, radius(o))
for (const [i, o] of sample(wards, 45, (o) => `ward ${o.id}`).entries()) japan("city and ward", `${i % 2 ? o.province : ""}${cityOf(o)}${o.name}`, o, radius(o))
const blocks = outlines.filter((o) => o.country === "JP" && ["microhood", "neighborhood"].includes(o.level) && o.province && cityOf(o) && /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々ヶ]{2,8}$/u.test(o.name) && !/公園|広場|団地|番地|丁目$/u.test(o.name))
const wardOf = (o: Outline) => o.around.find(([level, name]) => level === "macrohood" && /区$/u.test(name))?.[1] ?? ""
const address = (o: Outline) => `${o.province}${gun(o)}${cityOf(o)}${wardOf(o)}${o.name}`
const inCityWithWards = new Set(wards.map(cityOf))
// An address in a city with wards needs its ward, and a few outlines there don't say which.
const whole = blocks.filter((o) => wardOf(o) || !inCityWithWards.has(cityOf(o)))
const number = (o: Outline, i: number) => {
  const [a, b, c] = [1 + (order(o.id) % 5), 1 + (order(`${o.id} b`) % 28), 1 + (order(`${o.id} c`) % 20)]
  return [`${a}-${b}-${c}`, `${a}丁目${b}番${c}号`, `${b * 40 + c}番地`, `${b * 40 + c}-${a}`, `${a}-${b}-${c} コーポ山田${200 + a}号室`][i % 5]
}
for (const [i, o] of sample(whole, 60, (o) => `address ${o.id}`).entries()) japan("full address", `${address(o)}${number(o, i)}`, o, NEAR)
const codes = post.get("JP")!
const cityName = (p: Post) => fold((/ Gun$/.test(p.second) ? p.third : p.second).replace(/ (Shi|Ku|Machi|Cho|Mura|Son)$/, ""))
const codesOf = Map.groupBy(codes, cityName)
/** The nearest postcode of the same city, so the code is the block's own or its neighbour's. */
const nearestCode = (o: Outline) => {
  const own = codesOf.get(fold(o.around.find(([level]) => level === "county")?.[1] ?? "")) ?? []
  const near = own.map((p) => ({ p, km: distanceKm(p.lat, p.lng, o.lat, o.lng) })).filter((c) => c.km < 3 && !/000$/.test(c.p.code)).sort((a, b) => a.km - b.km)
  return near[0]?.p
}
for (const [i, o] of sample(whole, 55, (o) => `code ${o.id}`).entries()) {
  const nearest = nearestCode(o)
  if (!nearest) continue
  japan("〒 and full address", `〒${i % 3 ? nearest.code : `${nearest.code} `}${address(o)}${number(o, i)}`, o, NEAR)
}
const latin = outlines.filter((o) => o.country === "JP" && o.level === "county")
const tidy = (name: string) => name.replace(/ (Shi|Ku|Gun|Machi|Cho|Mura|Son)\b/g, (_, end) => `-${end.toLowerCase()}`)
const PREFECTURE = / (Ken|To|Fu)$/
const plain = codes.filter((p) => /^[A-Z][a-z]+( [A-Z][a-z]+)?$/.test(p.place) && p.second && !/ (Shi|Ku|Gun|Machi|Mura)$/.test(p.place))
// The outline of the same city, from the other source, has to be near the postcode's point.
const confirmed = (p: Post) => {
  return latin.some((o) => fold(o.name) === cityName(p) && distanceKm(o.lat, o.lng, p.lat, p.lng) < Math.max(NEAR, radius(o) * 1.5))
}
for (const [i, p] of sample(plain, 200, (p) => `romaji ${p.code}${p.place}`).filter(confirmed).slice(0, 60).entries()) {
  const prefecture = p.state.replace(PREFECTURE, "")
  const parts = [p.place, p.third && tidy(p.third), tidy(p.second)].filter(Boolean)
  japan("romaji postal address", [`${1 + (i % 4)}-${1 + (i % 17)}-${1 + (i % 9)} ${parts.join(", ")}, ${prefecture} ${p.code}, Japan`, `${parts.join(", ")}, ${prefecture}`, `${prefecture}${p.state.match(PREFECTURE) ? `-${p.state.match(PREFECTURE)![1].toLowerCase()}` : ""} ${parts.toReversed().join(" ")}`][i % 3], p, NEAR, "GeoNames postcode file")
}
const PREFECTURES = new Map(records.filter((r) => r.country === "JP" && r.level === "ADM1").flatMap((r) => r.names.map((n) => [n, r.ascii.replace(/( Prefecture|-ken|-fu|-to| Ken| Fu| To)$/i, "")])))
const TYPES: Record<string, string> = { 市: "City", 町: "Town", 村: "Village", 区: "City" }
const romaji = latin.flatMap((o) => {
  const same = towns.find((t) => distanceKm(t.lat, t.lng, o.lat, o.lng) < 3 && Math.abs(t.km2 - o.km2) < o.km2 * 0.1)
  const prefecture = PREFECTURES.get(o.province ?? "")
  return same && prefecture && /^[A-Za-z' -]+$/.test(o.name) ? [{ o: { ...same, name: o.name, kanji: same.name }, prefecture, type: TYPES[same.name.at(-1)!] }] : []
})
for (const [i, { o, prefecture, type }] of sample(romaji, 60, (r) => `latin ${r.o.id}`).entries())
  japan("romaji municipality and prefecture", [`${o.name}, ${prefecture}`, `${o.name} ${type}, ${prefecture} Prefecture`, `${o.name}, ${prefecture}, Japan`, `${o.name.toLowerCase()} ${prefecture.toLowerCase()}`][i % 4], o, radius(o))

// ---------- Australia
// Business and post box codes sit at the wrong place, or have none.
const STATES: Record<string, string> = { NSW: "New South Wales", VIC: "Victoria", QLD: "Queensland", SA: "South Australia", WA: "Western Australia", TAS: "Tasmania", NT: "Northern Territory", ACT: "Australian Capital Territory" }
const mapped = Map.groupBy(outlines.filter((o) => o.country === "AU" && o.level !== "county"), (o) => `${fold(o.name)}|${o.province}`)
/** Whether Overture has the same name in the same state near by. Undefined if it doesn't have the name. */
const mappedNear = (p: Post) => mapped.get(`${fold(p.place)}|${STATES[p.abbr]}`)?.some((o) => distanceKm(o.lat, o.lng, p.lat, p.lng) <= NEAR)
const suburbs = post.get("AU")!.filter((p) => mappedNear(p) !== false && STATES[p.abbr] && p.accuracy >= 3 && !/ (Bc|Dc|Mc|Lpo)$/i.test(p.place) && /^[A-Z][A-Za-z' -]+$/.test(p.place))
const inBoth = post.get("AU")!.filter((p) => p.accuracy >= 3 && mappedNear(p) !== undefined)
console.log(`Australia: Overture has the name of ${inBoth.length} suburbs in the same state, and puts ${inBoth.filter((p) => !mappedNear(p)).length} of them elsewhere. Those are left out`)
const byName = new Map<string, Post[]>()
for (const p of suburbs) byName.get(fold(p.place))?.push(p) ?? byName.set(fold(p.place), [p])
const together = (list: Post[]) => list.every((p) => distanceKm(p.lat, p.lng, list[0].lat, list[0].lng) <= NEAR)
const namesakes = (p: Post, sameState = true) => byName.get(fold(p.place))!.filter((o) => !sameState || o.abbr === p.abbr)
const clear = suburbs.filter((p) => together(namesakes(p)))
const australia = (kind: string, query: string, truth: { lat: number; lng: number }, km = NEAR, source = "GeoNames postcode file") => add("australia", "AU", kind, query, truth, km, source)
const key = (seed: string) => (p: Post) => `${seed} ${p.code}${p.place}`
for (const [i, p] of sample(suburbs.filter((p) => together(namesakes(p).filter((o) => o.code === p.code))), 55, key("code")).entries())
  australia("suburb, state and postcode", [`${p.place} ${p.abbr} ${p.code}`, `${p.place}, ${p.abbr} ${p.code}`, `${p.place.toUpperCase()} ${p.abbr} ${p.code}`, `${p.place} ${p.abbr} ${p.code} Australia`][i % 4], p)
for (const [i, p] of sample(clear, 55, key("abbr")).entries()) australia("suburb and state, short", i % 2 ? `${p.place}, ${p.abbr}` : `${p.place} ${p.abbr}`, p)
for (const [i, p] of sample(clear, 55, key("full")).entries()) australia("suburb and state in full", i % 2 ? `${p.place}, ${p.state}` : `${p.place}, ${p.state}, Australia`, p)
for (const [i, p] of sample(suburbs.filter((p) => together(namesakes(p, false))), 55, key("alone")).entries()) australia("suburb and country", i % 2 ? `${p.place}, Australia` : `${p.place} Australia`, p)
const shared = clear.filter((p) => namesakes(p, false).some((o) => o.abbr !== p.abbr && distanceKm(o.lat, o.lng, p.lat, p.lng) > 100))
for (const [i, p] of sample(shared, 55, key("shared")).entries()) australia("name shared between states", i % 2 ? `${p.place}, ${p.abbr}` : `${p.place} ${p.state}`, p)
const STREETS = ["High St", "George Street", "Smith Rd", "Church St", "Victoria Road", "Station St", "Park Ave", "Railway Pde", "Pacific Hwy", "Kings Cres"]
for (const [i, p] of sample(suburbs.filter((p) => together(namesakes(p).filter((o) => o.code === p.code))), 55, key("street")).entries()) {
  const n = 1 + (order(p.place) % 280)
  australia("street address", [`${n} ${STREETS[i % 10]}, ${p.place} ${p.abbr} ${p.code}`, `Unit ${1 + (n % 30)}/${n} ${STREETS[i % 10]}, ${p.place}, ${p.abbr}, ${p.code}`, `${n} ${STREETS[i % 10]} ${p.place} ${p.state}`, `Shop ${1 + (n % 9)}, ${n}-${n + 6} ${STREETS[i % 10]}, ${p.place.toUpperCase()} ${p.abbr} ${p.code}, Australia`][i % 4], p)
}
const CAPITALS = /^(Sydney|Melbourne|Brisbane|Perth|Adelaide|Hobart|Canberra|Darwin)$/
const inCapital = outlines.filter((o) => o.country === "AU" && ["macrohood", "locality"].includes(o.level) && /^[A-Z][A-Za-z' ]+$/.test(o.name) && o.around.some(([level, name]) => level === "locality" && CAPITALS.test(name)) && !CAPITALS.test(o.name))
for (const o of sample(inCapital, 45, (o) => `capital ${o.id}`)) australia("suburb of a capital", `${o.name}, ${o.around.find(([, name]) => CAPITALS.test(name))![1]}`, o, NEAR, OSM)
const councils = outlines.filter((o) => o.country === "AU" && o.level === "county" && o.province && /Shire|City|Council|Region/.test(o.name) && agreed(o))
for (const [i, o] of sample(councils, 45, (o) => `council ${o.id}`).entries()) australia("council area", i % 2 ? o.name : `${o.name}, ${o.province}`, o, radius(o), OSM)

// ---------- Written by hand
let [group, kind] = ["", ""]
const lost: string[] = []
const PRECISE = /address/ // these name a spot in the area, so its size doesn't count
for (const line of readFileSync(new URL("east-written.txt", import.meta.url), "utf8").split("\n")) {
  if (line.startsWith("## ")) [group, kind] = line.slice(3).split(" / ")
  if (!line || line.startsWith("#")) continue
  const [query, ...truths] = line.split(" | ")
  const truth = truths.at(-1)!
  const point = truth.match(/^(?:([A-Z]{2}) )?(-?[\d.]+),([\d.]+)$/)
  if (point) {
    add(group, point[1] ?? { china: "CN", japan: "JP", australia: "AU" }[group]!, kind, query, { lat: +point[2], lng: +point[3] }, NEAR, "written from memory")
    continue
  }
  const [country, name, inside] = truth.split(" ")
  const found = outlines.filter((o) => o.country === country && o.name === name && !/hood$/.test(o.level.replace("macrohood", "")) && (!inside || o.province === inside || o.around.some(([, n]) => n === inside))).sort((a, b) => b.km2 - a.km2)[0]
  if (found) add(group, country, kind, query, found, PRECISE.test(kind) ? NEAR : radius(found), OSM)
  else lost.push(line)
}

// ---------- The second route: does the other source have the same name within reach?
function secondRoute(r: Row): boolean | undefined {
  const near = (o: { lat: number; lng: number }, km = r.km) => distanceKm(o.lat, o.lng, r.lat, r.lng) <= km
  const own = outlineOf.get(r.query) as (Outline & { kanji?: string }) | undefined
  if (r.source === "GeoNames postcode file") {
    if (r.country === "JP") return true // confirmed() let it in
    return mappedNear(suburbs.find((p) => p.lat === r.lat && p.lng === r.lng && words(r.query).includes(words(p.place)))!)
  }
  if (!own) {
    const named = settled.filter((o) => o.country === r.country && o.names.some((n) => n.length > 1 && (/^[\x20-\x7e]+$/.test(n) ? words(r.query).includes(words(n)) : r.query.includes(n))))
    return named.length ? named.some((o) => near(o, 10)) : undefined
  }
  if (own.level === "microhood" || own.level === "neighborhood") {
    const codes = codesOf.get(fold(own.around.find(([level]) => level === "county")?.[1] ?? ""))
    return codes && codes.some((p) => near(p, 5))
  }
  if (r.kind === "suburb of a capital") {
    const same = post.get("AU")!.filter((p) => fold(p.place) === fold(own.name) && STATES[p.abbr] === own.province)
    return same.length ? same.some((p) => near(p)) : undefined
  }
  if (r.kind.startsWith("township")) {
    const county = outlines.find((o) => o.level === "localadmin" && o.province === own.province && own.around.some(([level, name]) => level === o.level && name === o.name))!
    const record = recordOf(county)
    return record && near(record, NEAR + 1.5 * radius(county))
  }
  const record = recordOf({ ...own, name: own.kanji ?? own.name })
  return record && near(record)
}
const words = (text: string) => ` ${fold(text)} `
for (const g of ["china", "japan", "australia"]) {
  const of = rows.filter((r) => r.group === g).map((r) => ({ ...r, second: secondRoute(r) }))
  const forty = sample(of.filter((r) => r.second !== undefined), 40, (r) => `check ${r.query}`)
  console.log(`${g}: second route agrees on ${forty.filter((r) => r.second).length} of 40 drawn at random, and on ${of.filter((r) => r.second).length} of all ${of.filter((r) => r.second !== undefined).length} it knows. It doesn't know ${of.filter((r) => r.second === undefined).length}`)
  console.log("   disagrees, tuning or written by hand:", of.filter((r) => r.second === false && (!isHeld(r) || /hand|kana|romaji with|Hong|Macau|Taiwan|remote|tones|split|traditional/.test(r.kind))).map((r) => `${r.query} (${r.lat},${r.lng}, ${r.km})`).join(" | "))
}
// A package may answer with the county's seat, so the seat has to count as right.
const seated = rows.filter((r) => r.country === "CN").flatMap((r) => {
  const own = outlineOf.get(r.query)
  const km = own?.level === "localadmin" ? seatKm(own) : undefined
  return km === undefined ? [] : [{ r, km }]
})
console.log(`China: the seat is within reach for ${seated.filter((s) => s.km <= s.r.km).length} of ${seated.length} searches that have one. Out of reach by: ${seated.filter((s) => s.km > s.r.km).map((s) => `${s.r.query} ${Math.round(s.km)} of ${s.r.km}`).join(", ")}`)

writeFileSync(`${DATA}/regions/test-east/east.jsonl`, rows.map((r) => JSON.stringify(r)).join("\n") + "\n")
console.log(`${rows.length} searches. ${doubled} left out because the same text was already there. ${lost.length} hand-written ones have no outline:`, lost)
for (const g of ["china", "japan", "australia"]) {
  const of = rows.filter((r) => r.group === g)
  console.log(`\n${g}: ${of.length} searches, ${of.filter((r) => !isHeld(r)).length} tuning, ${of.filter(isHeld).length} held`)
  for (const [k, n] of count(of, (r) => r.kind)) {
    const tuning = of.filter((r) => r.kind === k && !isHeld(r))
    console.log(`  ${k} (${n}, ${tuning.length} tuning, up to ${Math.max(...of.filter((r) => r.kind === k).map((r) => r.km))} km): ${tuning.slice(0, 4).map((r) => r.query).join(" | ")}`)
  }
}
