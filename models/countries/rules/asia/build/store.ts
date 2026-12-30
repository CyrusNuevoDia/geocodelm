// A store straight from places.ts' files, to try rules without packing.
import { readFileSync } from "node:fs"
import { split } from "../kinds.ts"
import { letters, type Store } from "../read.ts"
import type { Place } from "./places.ts"

const D = "datasets/packs/asia/"
/** A township's town, whether or not GeoNames calls it a seat. */
const isSeat = (p: Place) => /^PPL[AC]/.test(p.code) || /[镇乡]$/.test(p.local[0] ?? "")
/** Best first: people, then seats of areas, then number of other names, then GeoNames id. */
export const order = (a: Place, b: Place) => b.people - a.people || +isSeat(b) - +isSeat(a) || b.names - a.names || a.id - b.id
export function kept(country: string, settlements = 100000): Place[] {
  const all: Place[] = JSON.parse(readFileSync(`${D}${country}.json`, "utf8"))
  const areas = all.filter((p) => p.level < 5)
  return [...areas, ...all.slice(areas.length).filter((p) => p.local.length || p.latin).sort(order).slice(0, settlements)]
}
/** Usual size of a place whose people nobody counted, by level. Taiwan's and Korea's third level are neighbourhoods. */
const LEVELS: Record<string, number[]> = { TW: [9, 6.3, 5.2, 3.2, 3, 3], KR: [9, 6.3, 5.6, 4.2, 3.2, 3], JP: [9, 6.3, 5, 4.6, 3, 3] }
const LEVEL = [9, 6.6, 5.9, 5.3, 4, 3]
export function weightOf(p: Place, all: Place[], country = "CN") {
  const usual = LEVELS[country] ?? LEVEL
  // Nobody counted the people of 宏村 or 馬籠, but places that many know have names in many languages.
  const own = p.people ? Math.log10(p.people) : usual[p.level] + (p.level === 5 ? Math.min(1.2, 0.2 * Math.max(0, p.names - 2)) : 0)
  return Math.max(own, p.level < 4 ? usual[p.level] - 0.7 : 0) + (p.parent > 0 && p.level < 5 ? 0.12 * Math.log10(all[p.parent].people + 1e5) - 0.6 : 0)
}
export function raw(country: string, settlements?: number): Store {
  const places = kept(country, settlements)
  const c = [...readFileSync(`${D}characters.txt`, "utf8")]
  const posts = postcodes(country, places)
  return {
    country, level: Uint8Array.from(places, (p) => p.level), parent: Int32Array.from(places, (p) => p.parent), lat: Float32Array.from(places, (p) => p.lat), lng: Float32Array.from(places, (p) => p.lng),
    weight: Float32Array.from(places, (p) => weightOf(p, places, country)),
    local: (id) => places[id].local, latin: (id) => places[id].latin, latins: (id) => places[id].latins,
    variants: new Map(c.flatMap((x, i) => (i % 2 ? [] : [[x, c[i + 1]] as const]))), sounds: new Map(JSON.parse(readFileSync(`${D}sounds.json`, "utf8"))),
    post: (code) => postcode(country, posts, code),
  }
}

export const DIGITS: Record<string, number> = { CN: 6, JP: 7, KR: 5, HK: 6, MO: 6 }
/** The deepest area each postcode is in. */
export function postcodes(country: string, places: Place[]): Map<string, number> {
  const out = new Map<string, number>()
  const areas = places.map((p, i) => ({ ...p, i })).filter((p) => p.level > 1 && p.level < 4)
  const cells = Map.groupBy(areas, (p) => `${Math.round(p.lat)},${Math.round(p.lng)}`)
  const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180)) * 111.2
  const names = Map.groupBy(areas, (p) => (country === "KR" ? p.local[0] : letters(p.latin || said(p.local[0]))))
  let far = 0
  const prefecture = new Map(places.flatMap((p, i) => (p.gb ? [[p.gb, i] as const] : [])))
  const below = Map.groupBy(areas.filter((p) => p.level === 3), (p) => p.parent)
  /** China's positions are often off by 50 km or more, so its codes go by prefecture and name alone. */
  const chinese = (f: string[]) => {
    const top = prefecture.get(f[6])
    if (top === undefined) return
    const same = (n: string) => below.get(top)?.map((p) => { const a = letters(p.latin || said(p.local[0])); let k = 0; while (k < a.length && a[k] === n[k]) k++; return { p, k: k === a.length || k > 5 ? k : 0 } }).sort((a, b) => b.k - a.k).find((x) => x.k > 3)?.p
    return same(letters(f[7])) ?? same(letters(f[2])) ?? { ...places[top], i: top }
  }
  for (const line of readFileSync(`${D}posts.tsv`, "utf8").split("\n")) {
    const f = line.split("\t")
    if (f[0] !== country) continue
    const at = { lat: +f[9], lng: +f[10] }
    const near = (list: typeof areas | undefined, most: number) => list?.filter((p) => km(p, at) < most).sort((a, b) => km(a, at) - 5 * a.level - km(b, at) + 5 * b.level)[0]
    const wanted = country === "KR" ? [f[7].split(" ").at(-1)!, f[2].split(" ").at(-1)!, f[5].split(" ")[0]] : [f[7], f[5]].map((n) => letters(n.trim().replace(/ (?:Shi|Ku|Machi|Cho|Mura|Son|Gun|Xian|Qu|Qi|Diqu)$/, "")))
    let best = (country === "CN" && chinese(f)) || wanted.map((n) => near(names.get(n), 80)).find(Boolean)
    if (!best) {
      const around: typeof areas = []
      for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) around.push(...(cells.get(`${Math.round(at.lat) + a},${Math.round(at.lng) + b}`) ?? []))
      best = around.sort((a, b) => km(a, at) - km(b, at))[0]
    }
    if (!best) { if (areas.length) continue; out.set(f[1], 0); continue }
    if (km(best, at) > 25) far++
    if (!out.has(f[1].replace("-", ""))) out.set(f[1].replace("-", ""), best.i)
  }
  if (country === "HK" || country === "MO") out.set(country === "HK" ? "999077" : "999078", 0)
  console.log(country, out.size, "postcodes,", far, "over 25 km from their area")
  return out
}
/** A code that isn't listed is where its nearest neighbour with the same beginning is. */
const lists = new WeakMap<Map<string, number>, string[]>()
export function postcode(country: string, posts: Map<string, number>, code: string) {
  if (code.length !== DIGITS[country]) return -1
  const exact = posts.get(code)
  if (exact !== undefined) return exact
  let list = lists.get(posts)
  if (!list) lists.set(posts, (list = [...posts.keys()].sort()))
  const next = list.findIndex((c) => c > code)
  const around = [list[next - 1], list[next]].filter((c) => c?.slice(0, country === "CN" ? 4 : 3) === code.slice(0, country === "CN" ? 4 : 3))
  const near = around.sort((a, b) => Math.abs(+a - +code) - Math.abs(+b - +code))[0]
  return near ? posts.get(near)! : -1
}
const sounds = new Map<string, string>(JSON.parse(readFileSync(`${D}sounds.json`, "utf8")))
const said = (han = "") => [...split(han, "CN").stem].map((c) => sounds.get(c) ?? "").join("")
