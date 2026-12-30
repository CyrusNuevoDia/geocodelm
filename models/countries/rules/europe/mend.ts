// Mends two gaps in the source files while a pack is built. GeoNames doesn't say in which district Russia's, Belarus's and some others' towns lie,
// and the postcode file puts some codes in the middle of their region, all on one spot.
import { existsSync, readFileSync } from "node:fs"
import type { Source } from "../../engine/rules.ts"

const SOURCE = "datasets/packs/engine/source"
/** The level of area that is missing for many towns. */
const DISTRICTS: Record<string, number> = { RU: 2, BY: 2, HU: 2, HR: 2, LV: 2, BA: 3 }
/** Where settlements don't all fit, a postcode near the next lower one is left out: the reader falls back on that one. */
const FULL = ["RU"]
/** So many places on one spot are a region's middle and not a place. */
const HEAP = 4

type Spot = { lat: number; lng: number }
const table = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => l.split("\t")) : [])
const km = (a: Spot, b: Spot) => Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180)) * 111.2

export function mender(country: string, bare: (text: string) => string) {
  const known = table(`${SOURCE}/${country}.tsv`).map((c) => ({ names: [c[1], ...c[3].split(",")], lat: +c[4], lng: +c[5], town: c[6] === "P", level: /^ADM[1-4]$/.test(c[7]) ? +c[7][3] : 0, codes: c.slice(10, 14), population: +c[14] || 0 }))
  const post = table(`${SOURCE}/${country}.post.tsv`).filter((c) => c[9] && c[10]).map((c) => ({ code: c[1], name: c[2], region: c[4], district: c[5], districtCode: c[6], lat: +c[9], lng: +c[10], rough: !c[11]?.trim() || +c[11] === 1 }))

  const level = DISTRICTS[country]
  const cells = new Map<string, (Spot & { codes: string[] })[]>()
  const cell = (p: Spot, y = 0, x = 0) => `${Math.floor(p.lat * 2) + y},${Math.floor(p.lng * 2) + x}`
  const put = (p: Spot, codes: string[]) => cells.get(cell(p))?.push({ lat: p.lat, lng: p.lng, codes }) ?? cells.set(cell(p), [{ lat: p.lat, lng: p.lng, codes }])
  if (level) {
    const byName = Map.groupBy(known.filter((k) => k.level === level).flatMap((area) => [...new Set(area.names.map(bare))].map((n) => ({ n, area }))), (a) => a.n)
    for (const k of known) if ((k.town || k.level === level) && k.codes[level - 1]) put(k, k.codes.slice(0, level))
    for (const p of post) {
      const area = !p.rough && p.district && byName.get(bare(p.district))?.map((a) => a.area).sort((a, b) => km(a, p) - km(b, p))[0]
      if (area && km(area, p) < 80) put(p, area.codes.slice(0, level))
    }
  }
  /** The district of the nearest place that has one. */
  function district(town: Source) {
    if (!level || town.codes[level - 1]) return
    let [best, far] = [undefined as string[] | undefined, 60]
    for (let y = -1; y <= 1; y++) for (let x = -2; x <= 2; x++)
      for (const p of cells.get(cell(town, y, x)) ?? []) {
        if (town.codes[0] && p.codes[0] !== town.codes[0]) continue
        const d = km(p, town)
        if (d < far) [best, far] = [p.codes, d]
      }
    if (best) town.codes = [...best]
  }

  const spot = (p: Spot) => `${p.lat},${p.lng}`
  const heaps = new Set([...Map.groupBy(post.filter((p) => p.rough), spot)].filter(([, all]) => new Set(all.map((p) => p.name)).size >= HEAP).map(([at]) => at))
  const rough = post.filter((p) => p.rough)
  const wanted = new Set(rough.map((p) => bare(p.name)))
  const towns = rough.length ? Map.groupBy(known.filter((k) => k.town).flatMap((k) => [...new Set(k.names.map(bare))].filter((n) => wanted.has(n)).map((n) => ({ n, k }))), (t) => t.n) : new Map<string, { n: string; k: (typeof known)[number] }[]>()
  const districts = new Map(known.filter((k) => k.level === 2 && k.codes[1]).map((k) => [`${k.codes[0]}.${k.codes[1]}`, k]))
  const inside = (p: (typeof post)[number]) => districts.get(`${p.region}.${p.districtCode}`)
  const [codeAt, townAt] = [new Map<string, Spot>(), new Map<string, Spot | null>()]
  for (const p of rough) {
    const heap = heaps.has(spot(p))
    const town = towns.get(bare(p.name))?.map((t) => t.k).filter((k) => k.codes[0] === p.region && (heap || (p.districtCode && k.codes[1] === p.districtCode))).sort((a, b) => b.population - a.population)[0]
    const to = town ?? (heap || bare(p.name) === bare(p.district) ? inside(p) : undefined)
    if (!to || km(to, p) < 10) continue
    codeAt.set(p.code, { lat: to.lat, lng: to.lng })
    townAt.set(`${p.name}|${spot(p)}`, town ? null : { lat: to.lat, lng: to.lng })
  }
  const needless = new Set<string>()
  if (FULL.includes(country)) {
    let kept: Spot | undefined
    for (const p of [...new Map(post.map((p) => [p.code, p])).values()].sort((a, b) => (a.code < b.code ? -1 : 1))) {
      const at = codeAt.get(p.code) ?? p
      if (kept && km(kept, at) < 6) needless.add(p.code)
      else kept = at
    }
  }
  /** False if the place is in GeoNames already, at its true position, or isn't needed. */
  function place(p: Source) {
    if (p.kind === "postcode" && needless.has(p.code)) return false
    const to = p.kind === "postcode" ? codeAt.get(p.code) : p.code === "POST" ? townAt.get(`${p.name}|${spot(p)}`) : undefined
    if (to === null) return false
    if (to) [p.lat, p.lng] = [to.lat, to.lng]
    return true
  }
  return { district, place }
}

/** Another country's towns, areas and postcodes, for lands that people write as part of this one: "97480 Saint-Joseph, France". They rank below their namesakes at home. */
export const lands = (codes: string): Source[] => codes.split(" ").flatMap((land) => {
  const base = { id: 0, level: 0, names: [], others: [], codes: [land], population: 0 }
  const places = table(`${SOURCE}/${land}.tsv`)
  const nation = places.find((c) => /^PCL/.test(c[7]))
  return [
    ...(nation ? [{ ...base, id: +nation[0], kind: "area", level: 1, code: "ADM1", name: nation[1], others: nation[3].split(",").filter((n) => n.length > 3), lat: +nation[4], lng: +nation[5] } satisfies Source] : []),
    ...places.filter((c) => c[6] === "P" && +c[14] >= 500).map((c) => ({ ...base, id: +c[0], kind: "town", code: c[7], name: c[1], others: c[3].split(",").filter(Boolean), lat: +c[4], lng: +c[5], population: Math.round(+c[14] / 10) }) satisfies Source),
    ...[...new Map(table(`${SOURCE}/${land}.post.tsv`).map((c) => [c[1], c])).values()].map((c) => ({ ...base, kind: "postcode", code: c[1], name: c[1], lat: +c[9], lng: +c[10] }) satisfies Source),
  ]
})
