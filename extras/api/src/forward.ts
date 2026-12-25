import { type AreaAnswer, isOnlyNumbers, openAreas, parsePoint } from "../../areas/src/index.ts"
import { packSize, sizeOf } from "../../../forward/table/src/grid.ts"
import type { create as createNames } from "../../text/src/index.ts"
import type { open as openCodes, openTowns, settle } from "../../postcodes/src/index.ts"
import { zoneOfPoint, zoneOfTown } from "geocodelm/zones"
import { type Clue, checkClue, checkLimit, checkText } from "./check.ts"
import { weigh } from "./choose.ts"
import { once } from "./once.ts"
import { type Hit, type Place, toPlace } from "./place.ts"

type Bytes = ArrayBuffer | WebAssembly.Module
export type Files = { towns: Record<string, () => Promise<Bytes>>; areas: () => Promise<ArrayBuffer>; codes?: () => Promise<ArrayBuffer> }
type Town = { name: string; region: string; country: string; lat: number; lng: number; confidence: number }
type Towns = { forward(text: string): Town | null; names?: never }
export type Create = (files: Record<string, Bytes>) => Promise<Towns> | Towns
type Names = ReturnType<typeof createNames>
type Codes = { find: ReturnType<typeof openCodes>["find"]; settle: typeof settle }
type Parts = { towns: Towns; areas: ReturnType<typeof openAreas>; codes?: Codes; names?: Names }
export type Found = Place & { start: number; end: number; text: string }

/** What extras/text reads of a package. Those it lacks are left empty: no other names, no spellings of Chinese characters. */
const NAMED = ["places.bin", "names.txt", "aliases.txt", "chinese.txt", "sounds.txt", "memory.bin"]
const NO_SOUNDS = "\n\n\n\n\n"
/** How far from a town a typed position can be and still be named after it. */
const BESIDE = [10, 30, 100]
const RADIANS = Math.PI / 180
const bytesOf = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer

export function connect(create: Create, files: Files) {
  const read = async (names: string[]) =>
    Object.fromEntries(await Promise.all(names.filter((name) => files.towns[name]).map(async (name) => [name, await files.towns[name]()] as const))) as Record<string, ArrayBuffer>

  // The first search needs these two. Everything else waits for a search that uses it.
  const towns = once(async () => create(await read(Object.keys(files.towns))))
  const areas = once(async () => openAreas(await files.areas()))
  const around = once(async () => {
    const [{ openTowns: open }, { "places.bin": places, "names.txt": names }] = await Promise.all([import("geocodelm/postcodes") as Promise<{ openTowns: typeof openTowns }>, read(["places.bin", "names.txt"])])
    return open(places, names)
  })
  const codes = once(async (): Promise<Codes> => {
    const [module, bytes, near] = await Promise.all([import("geocodelm/postcodes") as Promise<{ open: typeof openCodes; settle: typeof settle }>, files.codes!(), around()])
    return { find: module.open(new Uint8Array(bytes), { towns: near }).find, settle: module.settle }
  })
  const names = once(async () => {
    const [{ create }, package_, index, data] = await Promise.all([import("geocodelm/text") as Promise<{ create: typeof createNames }>, towns(), areas(), read(NAMED)])
    if (data["names.txt"]) data["places.bin"] = joinNames(data["names.txt"], data["places.bin"])
    data["aliases.txt"] ??= new ArrayBuffer(0)
    if (!data["chinese.txt"]) data["sounds.txt"] ??= bytesOf(NO_SOUNDS)
    return create(package_, data, index)
  })

  const hasClue = ({ near, country }: Clue) => !!near || !!country
  /** Opens what this search needs. */
  async function partsFor(text: string, clue: Clue, list = false): Promise<Parts> {
    const [t, a, c, n] = await Promise.all([towns(), areas(), files.codes && /\p{Nd}/u.test(text) ? codes() : undefined, list || hasClue(clue) ? names() : undefined])
    return { towns: t, areas: a, codes: c, names: n }
  }

  /** The answer, and the area or town it was preferred to. */
  function decide(text: string, clue: Clue, { towns, areas, codes, names }: Parts): { hits: Hit[]; other?: Hit } {
    const found = codes?.find(text, clue) ?? []
    if (!found.length && isOnlyNumbers(text)) return { hits: [] }
    const best = hasClue(clue) ? names!.forward(text, clue) : towns.forward(text)
    const town: Hit | null = best && { ...best, kind: "town" }
    // Where the two are far apart, the postcode was right in 3,404 of 3,436 tuning searches, however sure the town was.
    if (found.length) return { hits: codes!.settle(found, best), other: town ?? undefined }
    const area = areas.find(text, clue)
    if (!area) return { hits: town ? [town] : [] }
    const { chance, wins } = weigh(text, clue, area, best)
    const asHit = (a: AreaAnswer): Hit => ({ ...a, confidence: chance })
    return wins ? { hits: [asHit(area)], other: town ?? undefined } : { hits: [town!], other: asHit(area) }
  }

  const shape = (hit: Hit) => toPlace(hit, zoneOfTown(hit))

  function list(text: string, clue: Clue, limit: number, parts: Parts): Place[] {
    const { hits, other } = decide(text, clue, parts)
    if (!hits.length) return []
    const [best, ...rest] = hits
    const more: Hit[] = [...rest, ...(best.kind === "postcode" ? [] : parts.names!.candidates(text, { ...clue, limit: limit + 1 })), ...(other ? [other] : [])].sort((a, b) => b.confidence - a.confidence)
    const kept = [best]
    for (const hit of more) if (kept.length < limit && !kept.some((k) => (k.kind === hit.kind || best.kind === "postcode") && kilometres(k, hit) < 25)) kept.push(hit)
    return kept.map(shape)
  }

  function inText(text: string, clue: Clue, { names }: Parts): Found[] {
    return names!.places(text, clue).map(({ start, end, text, ...hit }) => ({ start, end, text, ...shape(hit) }))
  }

  /** A position typed as text, named after the closest town. It never loads the reverse package's data. */
  function pointAt({ lat, lng }: { lat: number; lng: number }, near: ReturnType<typeof openTowns>): Place {
    for (const km of BESIDE) {
      let closest: (Hit & { km: number }) | undefined
      // Towns are kept by country, and nobody but the file knows which there are.
      for (let i = 0; i < 676; i++) {
        const country = String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26))
        for (const { name, region, ...at } of near(country, lat, lng, km)) {
          const away = kilometres(at, { lat, lng })
          if (away <= km && away < (closest?.km ?? Infinity)) closest = { kind: "point", name, region, country, lat, lng, confidence: 1, km: away }
        }
      }
      if (closest) return shape({ ...closest, kind: "point" })
    }
    return toPlace({ kind: "point", name: `${lat}, ${lng}`, country: null, lat, lng, confidence: 1 }, zoneOfPoint(lat, lng, null))
  }

  async function geocode(text: string, clue?: Clue): Promise<Place | null> {
    return (await search(checkText(text), checkClue(clue)))[0] ?? null
  }
  async function candidates(text: string, { limit, ...clue }: Clue & { limit?: number } = {}): Promise<Place[]> {
    return search(checkText(text), checkClue(clue), checkLimit(limit))
  }
  async function search(text: string, clue: Clue, limit?: number): Promise<Place[]> {
    if (!text.trim()) return []
    const point = parsePoint(text)
    if (point) return [pointAt(point, await around())]
    const parts = await partsFor(text, clue, !!limit)
    return limit ? list(text, clue, limit, parts) : decide(text, clue, parts).hits.slice(0, 1).map(shape)
  }

  return {
    geocode,
    candidates,
    async places(text: string, clue?: Clue): Promise<Found[]> {
      const [checked, checkedClue] = [checkText(text), checkClue(clue)]
      return checked.trim() ? inText(checked, checkedClue, await partsFor("", {}, true)) : []
    },
    /** Everything at once and without promises, for the scorers in bench/ and extras/. */
    async open() {
      const parts: Parts = { towns: await towns(), areas: await areas(), codes: files.codes && (await codes()), names: await names() }
      const near = await around()
      const search = (text: string, clue: Clue, limit?: number) => {
        const point = parsePoint(text)
        return !text.trim() ? [] : point ? [pointAt(point, near)] : limit ? list(text, clue, limit, parts) : decide(text, clue, parts).hits.slice(0, 1).map(shape)
      }
      return {
        forward: (text: string, clue?: Clue) => search(checkText(text), checkClue(clue))[0] ?? null,
        candidates: (text: string, { limit, ...clue }: Clue & { limit?: number } = {}) => search(checkText(text), checkClue(clue), checkLimit(limit)),
        places: (text: string, clue?: Clue) => inText(checkText(text), checkClue(clue), parts),
      }
    },
  }
}

function kilometres(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const h = Math.sin(((b.lat - a.lat) * RADIANS) / 2) ** 2 + Math.cos(a.lat * RADIANS) * Math.cos(b.lat * RADIANS) * Math.sin(((b.lng - a.lng) * RADIANS) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)))
}

/** forward/table keeps names in a file of their own. This puts them where forward/both has them. */
function joinNames(names: ArrayBuffer, places: ArrayBuffer) {
  const [count, bits, steps, regions, cells] = new Uint32Array(places, 0, 5)
  const joined = new Uint8Array(names.byteLength + places.byteLength)
  joined.set(new Uint8Array(Uint32Array.of(count, bits, names.byteLength, regions, cells).buffer))
  joined.set(new Uint8Array(names), 20)
  joined.set(new Uint8Array(places, 20), 20 + names.byteLength)
  // Small packages keep populations in coarser steps.
  const sizes = joined.subarray(20 + names.byteLength + regions + cells)
  for (let i = 0; i < count; i++) sizes[i] = packSize(sizeOf(sizes[i], steps), 8)
  return joined.buffer as ArrayBuffer
}
