// node models/countries/rules/more/china.ts CN [out=datasets/packs/again/packs] [visit=0.1]   ->   <out>/CN.bin
//
// models/countries/rules/asia/build/pack.ts, but large places also get their names in other scripts, as in build.ts. `kept` is new, and the rest is the same.
// Packs what places.ts made: every area and postcode, then as many settlements as fit in 1,000,000 bytes after brotli.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { brotliCompressSync, constants } from "node:zlib"
import { COMMON, pack, readStore, SECTIONS, type Header } from "../asia/format.ts"
import type { Place } from "../asia/build/places.ts"
import { DIGITS, kept as plain, postcodes, weightOf } from "../asia/build/store.ts"
import { plain as fold } from "../asia/sound.ts"
import { split } from "../asia/kinds.ts"
import { bytesOf, inOrder, LEAST, scriptOf, share, TOWN_BYTES, VISIT } from "./order.ts"

const LIMIT = 1_000_000
const option = (name: string) => process.argv.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1)
const out = option("out") ?? "datasets/packs/again/packs"
const D = "datasets/packs/asia/"
const zip = (b: Uint8Array) => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: b.length } }).length
const pairs = (() => { const c = [...readFileSync(`${D}characters.txt`, "utf8")]; return c.flatMap((x, i) => (i % 2 ? [] : [[x, c[i + 1]] as const])) })()
const sounds = new Map<string, string>(JSON.parse(readFileSync(`${D}sounds.json`, "utf8")))
const utf8 = new TextEncoder()

/** The places of store.ts, with the names that more people would ask by than would ask for the smallest villages. */
let foreign: Map<number, { people: number; names: string[] }> | undefined
function kept(country: string, settlements: number): Place[] {
  const places = plain(country, settlements)
  foreign ??= foreignNames(country, places)
  return places.map((p, i) => {
    const also = p.local[0] ? foreign!.get(i) : undefined
    if (!also) return p
    const people = Math.max(p.people, also.people)
    const names = [...Map.groupBy(new Set(also.names.map((n) => fold(n).replace(/[^\p{L}\p{M}\p{N}]/gu, ""))), scriptOf)].flatMap(([script, list]) =>
      inOrder(list).filter(({ name, part }) => name.length > 1 && (people * VISIT * share(script) * part) / bytesOf(name) > LEAST / TOWN_BYTES).map(({ name }) => name))
    return { ...p, local: [...p.local, ...names] }
  })
}
/** Names in other scripts by a place's number in the first, longest list. places.ts made one of a city and its town, so a town's names go to the place of its Chinese name around. */
function foreignNames(country: string, places: Place[]) {
  const simple = new Map(pairs)
  const stem = (n: string) => split([...fold(n)].map((c) => simple.get(c) ?? c).join(""), country).stem
  const [byId, byStem] = [new Map(places.map((p, i) => [p.id, i])), new Map<string, number[]>()]
  places.forEach((p, i) => { if (p.level && p.people >= 20_000) for (const n of new Set(p.local.map(stem))) byStem.get(n)?.push(i) ?? byStem.set(n, [i]) })
  const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180)) * 111.2
  const found = new Map<number, { people: number; names: string[] }>()
  for (const line of readFileSync(`datasets/packs/engine/source/${country}.tsv`, "utf8").split("\n")) {
    const f = line.split("\t"), all = (f[3] ?? "").split(","), at = { lat: +f[4], lng: +f[5] }
    const names = all.filter((n) => /\p{L}/u.test(n) && !/[\p{Script=Latin}\p{Script=Han}]/u.test(n))
    if (!names.length || +f[14] < 20_000) continue
    const i = byId.get(+f[0]) ?? all.filter((n) => /^\p{Script=Han}+$/u.test(n)).flatMap((n) => byStem.get(stem(n)) ?? []).filter((i) => km(places[i], at) < 40).sort((a, b) => places[b].people - places[a].people)[0]
    if (i === undefined) continue
    const known = found.get(i) ?? { people: 0, names: [] }
    found.set(i, { people: Math.max(known.people, +f[14]), names: [...known.names, ...names] })
  }
  return found
}

export function build(country: string, settlements: number) {
  const chosen = kept(country, settlements)
  // Parents first, children of one area side by side, and names of settlements in order, so brotli finds what repeats.
  const now = new Map<number, number>()
  const order: number[] = []
  for (let l = 0; l < 6; l++) {
    const here = chosen.map((_, i) => i).filter((i) => chosen[i].level === l)
    const name = (i: number) => chosen[i].local[0] ?? chosen[i].latin
    here.sort((a, b) => (now.get(chosen[a].parent) ?? 0) - (now.get(chosen[b].parent) ?? 0) || (name(a) < name(b) ? -1 : 1))
    for (const i of here) now.set(i, order.push(i) - 1)
  }
  const places: Place[] = order.map((i) => ({ ...chosen[i], parent: chosen[i].parent < 0 ? -1 : now.get(chosen[i].parent)! }))
  const areas = places.findIndex((p) => p.level === 5) < 0 ? places.length : places.findIndex((p) => p.level === 5), towns = places.length - areas
  const step: Header["step"] = [0.01, country === "CN" ? 0.05 : 0.02]

  const uses = new Map<string, number>()
  for (const p of places) for (const n of p.local) for (const c of n) uses.set(c, (uses.get(c) ?? 0) + 1)
  const chars = [...uses].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([c]) => c)
  const number = new Map(chars.map((c, i) => [c, i]))
  const text: number[] = [], wide: number[] = []
  for (const p of places) {
    p.local.forEach((n, i) => {
      if (i) text.push(1)
      for (const c of n) { const k = number.get(c)!; if (k < COMMON - 2) text.push(k + 2); else { text.push(COMMON + ((k - COMMON + 2) >> 8)); wide.push((k - COMMON + 2) & 255) } }
    })
    text.push(0)
  }

  const levels = [0, 1, 2, 3, 4].map((l) => { const i = places.findIndex((p) => p.level >= l); return i < 0 ? areas : Math.min(i, areas) })
  const parents: number[] = []
  for (let i = 1; i < areas; i++) parents.push(places[i].parent - (i > 1 && places[i].level === places[i - 1].level ? places[i - 1].parent : 0))
  const children = Array.from({ length: areas }, () => 0)
  for (let i = areas; i < places.length; i++) children[places[i].parent]++
  const placed = (key: "lat" | "lng") => {
    const into = new Float32Array(places.length), deltas: number[] = []
    places.forEach((p, i) => { const s = step[i < areas ? 0 : 1], base = p.parent >= 0 ? Math.round(into[p.parent] / s) : 0, n = Math.round(p[key] / s) - base; deltas.push(n); into[i] = (base + n) * s })
    return [pack(deltas.slice(0, areas)), pack(deltas.slice(areas))]
  }
  const [[lats, townLats], [lngs, townLngs]] = [placed("lat"), placed("lng")]
  const byte = (w: number) => Math.max(0, Math.min(255, Math.round(w * 20)))

  const posts = [...postcodes(country, places)].map(([c, a]) => [+c, a]).sort((a, b) => a[0] - b[0])
  const gaps = (list: number[]) => pack(list.map((n, i) => n - (i ? list[i - 1] : 0)))
  const heard = new Map<string, string[]>()
  if (country !== "JP" && country !== "KR") for (const c of chars) { const s = sounds.get(c); if (s) heard.get(s)?.push(c) ?? heard.set(s, [c]) }
  const part: Record<(typeof SECTIONS)[number], Uint8Array> = {
    variants: utf8.encode(pairs.filter(([, to]) => uses.has(to) || "县区镇乡街道号楼".includes(to)).flat().join("")),
    sounds: utf8.encode([...heard].sort().map(([s, list]) => s + list.join("")).join("\n") || ""),
    chars: utf8.encode(chars.join("")), text: Uint8Array.from(text), wide: Uint8Array.from(wide),
    latin: utf8.encode(places.map((p) => [p.latin, ...p.latins].join("\t") + "\n").join("")),
    parents: pack(parents), children: pack(children), lats, lngs, townLats, townLngs,
    weights: Uint8Array.from(places.slice(0, areas), (p) => byte(weightOf(p, places, country))), townWeights: Uint8Array.from(places.slice(areas), (p) => byte(weightOf(p, places, country))),
    codeGaps: gaps(posts.map((p) => p[0])), codeAreas: gaps(posts.map((p) => p[1])),
  }
  const header: Header = { country, areas, towns, step, levels, codes: posts.length, digits: DIGITS[country] ?? 0, sections: SECTIONS.map((s) => part[s].length) }
  const head = utf8.encode(JSON.stringify(header))
  const file = new Uint8Array(8 + head.length + header.sections.reduce((a, b) => a + b, 0))
  file.set(utf8.encode("ASIA")); new DataView(file.buffer).setUint32(4, head.length, true); file.set(head, 8)
  let at = 8 + head.length
  for (const s of SECTIONS) { file.set(part[s], at); at += part[s].length }
  return { file, places, bytes: zip(file), parts: () => Object.fromEntries(SECTIONS.map((s) => [s, zip(part[s])]).filter(([, n]) => (n as number) > 1)) }
}

mkdirSync(out, { recursive: true })
for (const country of process.argv.slice(2).filter((a) => /^[A-Z]{2}$/.test(a))) {
  const all: Place[] = JSON.parse(readFileSync(`${D}${country}.json`, "utf8")), settled = all.filter((p) => p.level === 5 && (p.local.length || p.latin)).length
  let most = Math.min(settled, +(option("most") ?? settled)), made = build(country, Math.min(most, 220000))
  // Close in on the limit from the size of a settlement, then step under it.
  for (let i = 0, tried = Math.min(most, 220000); i < 5 && (made.bytes > LIMIT || (tried < most && made.bytes < LIMIT * 0.985)); i++) {
    tried = Math.min(most, Math.floor(tried * (LIMIT * 0.992 / made.bytes)))
    made = build(country, tried)
  }
  if (made.bytes > LIMIT) throw new Error(`${country} is ${made.bytes} bytes`)
  // What the reader gives back has to be what went in.
  const store = readStore(made.file.buffer as ArrayBuffer)
  made.places.forEach((p, i) => {
    if (store.level[i] !== p.level || store.parent[i] !== p.parent || store.local(i).join() !== p.local.join() || store.latin(i) !== p.latin || store.latins(i).join() !== p.latins.join() || Math.abs(store.lat[i] - p.lat) > 0.03 || Math.abs(store.lng[i] - p.lng) > 0.03) throw new Error(`${country} ${i}: ${JSON.stringify(p)} came back as ${store.level[i]} ${store.parent[i]} ${store.local(i)} ${store.latin(i)} ${store.lat[i]} ${store.lng[i]}`)
  })
  writeFileSync(`${out}/${country}.bin`, made.file)
  const towns = made.places.filter((p) => p.level === 5).length
  console.log(JSON.stringify({ country, bytes: made.bytes, unpacked: made.file.length, areas: made.places.length - towns, settlements: towns, of: settled, parts: made.parts() }))
}
