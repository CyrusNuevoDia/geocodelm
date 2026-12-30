import { existsSync, readFileSync } from "node:fs"
import { fold } from "../../engine/fold.ts"
import type { Source } from "../../engine/rules.ts"
import { bare } from "./tidy.ts"

type Town = { id: number; shown: string; name: string; names: Set<string>; lat: number; lng: number; code: string; population: number; region: string; coded: boolean }
type Seat = { town: Town; named: boolean }
const SOURCE = "datasets/packs/engine/source"
const squash = (text: string) => fold(text).replace(/[ ,]/g, "")
const lines = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => l.split("\t")) : [])
const isSeat = (t: Town) => /^PPL[AC]/.test(t.code)
const kmBetween = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180)) * 111.2

/** What GeoNames leaves unsaid: which town a municipality is run from, and how many people live there. */
export function openSeats(country: string) {
  const byArea = new Map<string, Town[]>()
  const byName = new Map<string, Town[]>()
  const rows = lines(`${SOURCE}/${country}.tsv`)
  const put = (to: typeof byArea, key: string, town: Town) => to.get(key)?.push(town) ?? to.set(key, [town])
  const towns: Town[] = []
  for (const c of rows) {
    if (c[6] !== "P") continue
    const town: Town = { id: +c[0], shown: c[1], name: squash(c[1]), names: new Set([c[1], c[2], ...c[3].split(",")].filter(Boolean).map(squash)), lat: +c[4], lng: +c[5], code: c[7], population: +c[14] || 0, region: c[10], coded: !!c[11] }
    towns.push(town)
    for (const name of town.names) put(byName, name, town)
    for (let depth = 1; depth <= 4 && c[9 + depth]; depth++) put(byArea, c.slice(10, 10 + depth).join("."), town)
  }
  const big = towns.filter((t) => t.population >= 5000 || /^PPL(?:A2?|C)$/.test(t.code))
  const rank = (t: Town) => (isSeat(t) ? 1e9 : 0) + t.population
  const best = (of: Town[]) => of.reduce<Town | undefined>((a, b) => (!a || rank(b) > rank(a) ? b : a), undefined)

  /** The town of the area's name, or else its seat, or else its largest. `names` are without the word for the kind of area. */
  function seatOf(area: Pick<Source, "codes" | "level" | "lat" | "lng">, names: string[]): Seat | undefined {
    const all = byArea.get(area.codes.slice(0, area.level).join(".")) ?? []
    // Some hamlets have the codes of an area that they're nowhere near.
    const inside = area.level === 1 ? all : all.filter((t) => isSeat(t) || t.population >= 5000 || kmBetween(t, area) < (area.level === 2 ? 120 : 40))
    const wanted = names.map(squash)
    // Large cities often lack the code of their own municipality: São Paulo does, and a hamlet called São Paulo inside it doesn't.
    if (area.level > 1) inside.push(...(byName.get(wanted[0]) ?? []).filter((t) => t.region === area.codes[0] && !t.coded && kmBetween(t, area) < 60))
    const same = best(inside.filter((t) => t.names.has(wanted[0]))) ?? best(inside.filter((t) => wanted.some((n) => t.names.has(n))))
    if (same) return { town: same, named: true }
    const seat = best(inside.filter((t) => isSeat(t) || t.population > 0))
    // Ixtlahuaca de Rayón is Ixtlahuaca, and Ciudad Lázaro Cárdenas is Lázaro Cárdenas.
    const named = !!seat && !!names[0] && ` ${fold(seat.shown)} `.includes(` ${fold(names[0])} `)
    return seat && { town: seat, named }
  }
  const inhabitants = (area: Pick<Source, "codes" | "level" | "population">) =>
    Math.max(area.population, (byArea.get(area.codes.slice(0, area.level).join(".")) ?? []).reduce((sum, t) => sum + (t.code === "PPLX" ? 0 : t.population), 0), area.level === 2 ? 500 : 100)

  // A town that its municipality is named after stands for all of it, and outranks any hamlet of that name.
  const weight = new Map<number, number>()
  /** What the municipality calls itself, where the town's own name is longer: Ixtlahuaca de Rayón in Ixtlahuaca. */
  const alias = new Map<number, string>()
  const named: { name: string; people: number; region: string }[] = []
  const seats = new Map<string, Town>()
  for (const c of rows) {
    const level = +(/^ADM([1-4])$/.exec(c[7])?.[1] ?? 0)
    if (!level || (level === 1 && country !== "PR")) continue // Puerto Rico's regions are its municipalities
    const area = { codes: c.slice(10, 14), level, lat: +c[4], lng: +c[5], population: +c[14] || 0 }
    const found = seatOf(area, [c[1], ...c[3].split(",")].filter(Boolean).map(bare))
    if (!found) continue
    seats.set(area.codes.slice(0, level).join("."), found.town)
    if ((found.named || level === 1) && squash(bare(c[1])) !== found.town.name) alias.set(found.town.id, bare(c[1]))
    if (!found.named) continue
    const all = byArea.get(area.codes.slice(0, level).join(".")) ?? []
    const people = isSeat(found.town) || (level === 2 && !all.some(isSeat)) ? inhabitants(area) : Math.min(inhabitants(area), 1000)
    weight.set(found.town.id, Math.max(weight.get(found.town.id) ?? found.town.population, isSeat(found.town) ? Math.max(people, 2000) : people))
    named.push({ name: squash(bare(c[1])), people, region: c[10] })
  }
  // GeoNames sometimes gives a municipality's population to a hamlet of the same name elsewhere in the region.
  for (const { name, people, region } of named)
    for (const t of byName.get(name) ?? []) if (t.region === region && t.name === name && !isSeat(t) && !weight.has(t.id) && t.population > people / 10) weight.set(t.id, people / 10)

  /** Brazil's list has one code for each town, in the middle of its municipality, which can be 100 km of forest away. */
  const codeSeats = new Map<string, Town>()
  if (country === "BR") for (const c of lines(`${SOURCE}/BR.post.tsv`)) {
    const seat = seats.get(`${c[4]}.${c[7]}`)
    if (seat) codeSeats.set(squash(c[1]), seat)
  }
  const posted = new Map<string, { lat: number; lng: number }[]>()
  const cities = towns.filter((t) => t.population >= 200_000)
  return {
    weight, alias, capital: towns.find((t) => t.code === "PPLC"), seatOf, inhabitants, codeSeats,
    /** Whether a town of 5,000 or more, or a seat, is within so many km. */
    nearTown: (at: { lat: number; lng: number }, km: number) => big.some((t) => Math.abs(t.lat - at.lat) < km / 111 && kmBetween(t, at) < km),
    /** Neighbourhoods and rural sections that are areas of the fourth level, as points, where GeoNames has no settlement for them. */
    sections: rows.filter((c) => c[7] === "ADM4").flatMap((c): Source[] => {
      const [name, at] = [bare(c[1]), { lat: +c[4], lng: +c[5] }]
      if ((byName.get(squash(name)) ?? []).some((t) => kmBetween(t, at) < 5)) return []
      return [{ id: +c[0], kind: "town", level: 0, code: "PPLX", name, names: [], others: c[3].split(",").filter(Boolean).map(bare), ...at, codes: c.slice(10, 13), population: +c[14] || 0 }]
    }),
    inCity: (at: { lat: number; lng: number }) => cities.some((t) => kmBetween(t, at) < 12),
    hasLarger: (name: string) => (byName.get(squash(name)) ?? []).some((t) => t.population > 1000),
    /** How far off the postcode file has a place of this name, in km. */
    postedWithin(place: Source) {
      if (!posted.size) for (const c of lines(`${SOURCE}/${country}.post.tsv`)) {
        const [name, at] = [squash(c[2]), { lat: +c[9], lng: +c[10] }]
        posted.get(name)?.push(at) ?? posted.set(name, [at])
      }
      return Math.min(...(posted.get(squash(place.name)) ?? []).map((at) => kmBetween(at, place)), Infinity)
    },
    /** The postcode file puts some towns far outside the region it names for them, such as 137 km north of Canelones. */
    inRegion(place: Source) {
      const region = byArea.get(place.codes[0])
      return !region || region.some((t) => kmBetween(t, place) < 25)
    },
    /** Whether GeoNames has the town in the same region, only not where the postcode file puts it. */
    hasTown: (place: Source) => (byName.get(squash(place.name)) ?? []).some((t) => t.region === place.codes[0] && (isSeat(t) || (t.population >= 1000 && kmBetween(t, place) < (t.population >= 5000 ? 100 : 60)))),
  }
}
