import { openAtlas } from "../../encoder/src/atlas.ts"
import { type Judge, judge } from "../../encoder/src/judge.ts"
import { openMemory } from "../../encoder/src/memory.ts"
import { choose, kilometres } from "./choose.ts"
import { clean } from "./clean.ts"
import { ask, DOUBT, type Source, TRUST } from "./elsewhere.ts"
import { everyday } from "./everyday.ts"
import { openEvidence, type Run } from "./made/evidence.ts"
import { openModel } from "./made/model.ts"
import { postalTown } from "./postcodes.ts"
import { describe, SOURCES } from "./rows.ts"
import { openTable } from "./table.ts"

export type Hit = { lat: number; lng: number; name: string; region: string; country: string; confidence: number }
/** Places taken from the encoder's search, unless they are this many nats behind the best. */
const SEARCHED = 32
const BEHIND = 5
/** Places taken for each run of words that spells one exactly, and of those whose remembered names fit. */
const PER_SPAN = 2
const REMEMBERED = 8
/** Runs of words looked up in the memory: at most this many words each, and this many places for each run. */
const LONGEST_RUN = 5
const PER_RUN = 2
/** The model reads this many of all those: the ones that fit its vectors best, and the table's cheapest. */
const NEAREST = 10
const CHEAPEST = 6
/** And this many that stand for a region or country, since nothing in their own names says so. */
const AREAS = 4
/** How far from its main town a postcode's addresses can be, in km, and how much to trust the town as the answer. */
const POSTAL_REACH = 120
const POSTAL = 0.7
const SURE = 0.5
const CODE = /^[a-z]{1,3}$/i
declare const FILES: string[]
/** Whether dist/ holds villages.bin, so that packages without it leave its reader out too. */
declare const VILLAGES: boolean

const compile = (wasm: ArrayBuffer | WebAssembly.Module) => (wasm instanceof WebAssembly.Module ? wasm : WebAssembly.compile(wasm))

/** `files` maps each file name in dist/ to its bytes. Workers can't compile WASM from bytes, so there each .wasm is a module. */
export async function create(files: Record<string, ArrayBuffer | WebAssembly.Module>) {
  // No function below may mention `files` or `data`: it would keep all of them in memory, long after they're of use.
  const data = files as Record<string, ArrayBuffer>
  const atlas = openAtlas(data["places.bin"])
  const model = openModel(data["weights.bin"], await compile(files["engine.wasm"]), await compile(files["nibbles.wasm"]), atlas)
  const evidence = openEvidence(atlas, model)
  const recall = openMemory(data["memory.bin"], atlas.count)
  const lookUp = await openTable(files, model.runsOfLetters)
  const weights: Judge | undefined = data["judge.json"] && JSON.parse(new TextDecoder().decode(data["judge.json"]))

  const sources: Source[] = []
  if (VILLAGES) sources.push((await import("../../places/reader.ts")).open(new Uint8Array(data["villages.bin"])).find)
  const regionNames = new Map(sources.length ? atlas.regions.map((r) => [`${r.country}.${r.code}`, r.name]) : [])

  /** Every candidate from either part, with what both know about it. */
  function consider(written: string) {
    const text = clean(written)
    const none = model.encode(text)
    if (none === Infinity) return
    const table = lookUp(text)
    const searched = model.search(SEARCHED)
    const near = searched.filter((f) => f.score > searched[0].score - BEHIND).map((f) => f.place)
    evidence.load(model.tokens())
    const whole = recall(text)
    const heard = new Set(whole.heard)
    const spelled = new Set(whole.spelled)
    // Inside a longer search, a run of words counts only if it's spelled like a remembered name too.
    const runs = new Map<number, Run>()
    for (const run of evidence.runs(LONGEST_RUN))
      for (const place of model.closest(recall(model.textOf(run)).spelled, PER_RUN)) {
        const held = runs.get(place)
        if (!held || held[1] - held[0] < run[1] - run[0]) runs.set(place, run)
      }
    const remembered = [...model.closest([...spelled], REMEMBERED), ...model.closest([...heard], REMEMBERED), ...runs.keys()]
    const all = [...new Set([...table.found.keys(), ...remembered, ...evidence.spans(PER_SPAN), ...near])]
    const cheap = [...table.found.keys()]
    const read = model.read([...new Set([...cheap.slice(0, CHEAPEST), ...cheap.filter((p) => table.areas.has(p)).slice(0, AREAS), ...model.closest(all, NEAREST)])])
    const places = read.map((r) => r.place)
    const rows = describe({ text: written, read, none, table, heard, spelled, runs, populations: atlas.populations, evidence: evidence.describe(places, runs, spelled), common: everyday(text) })
    const own = new Set(near)
    /** Bits that say which part put each place forward. */
    const from = places.map((p) => +table.found.has(p) * SOURCES.table | +own.has(p) * SOURCES.search | +(heard.has(p) || runs.has(p)) * SOURCES.memory)
    return { places, rows, from, areas: table.areas }
  }

  const countryOf = (place: number) => atlas.regions[atlas.regionOf[place]].country
  function answer(text: string): Hit | null {
    const seen = consider(text)
    if (!seen) return null
    const { scores, none } = judge(weights!, seen.rows)
    // A country's name means the country, unless a larger town elsewhere has it: "Peru" isn't the one in Indiana. Short ones are codes.
    const nations = CODE.test(text.trim()) ? [] : seen.places.filter((p) => seen.areas.get(p))
    const largest = Math.max(...nations.map((p) => atlas.populations[p]))
    const inside = new Set(nations.map(countryOf))
    if (nations.length) seen.places.forEach((p, i) => { if (!inside.has(countryOf(p)) && atlas.populations[p] <= largest) scores[i] = -Infinity })
    const points = seen.places.map(atlas.at)
    const { best, score } = choose(scores, points)
    const place = seen.places[best]
    const [lat, lng] = points[best]
    const { country, name } = atlas.regions[atlas.regionOf[place]]
    return { lat, lng, name: atlas.name(place), region: name, country, confidence: 1 / (1 + Math.exp(none - score)) }
  }

  /** The best place on the list, or another source's if there's no good one. */
  function settle(text: string): Hit | null {
    const hit = answer(text)
    if ((hit && hit.confidence >= DOUBT) || !sources.length || everyday(text).includes(1)) return hit
    for (const source of sources) {
      const found = ask(source, text, (code) => regionNames.get(code))
      if (found) return { lat: found.lat, lng: found.lng, name: found.name, region: regionNames.get(found.region) ?? "", country: found.country, confidence: found.sure * TRUST }
    }
    return hit
  }

  return {
    consider,
    at: atlas.at,
    forward(text: string): Hit | null {
      const hit = settle(text)
      const post = postalTown(text)
      // French postcodes look like Algerian ones, so a good answer in another country stands.
      if (!post || (hit && hit.country !== post.country && hit.confidence > SURE)) return hit
      const town = answer(post.town)
      if (!town) return hit
      return hit && hit.confidence > SURE && kilometres([hit.lat, hit.lng], [town.lat, town.lng]) < POSTAL_REACH ? hit : { ...town, confidence: Math.min(town.confidence, POSTAL) }
    },
  }
}

/** Reads the data files that sit next to this module. In a Worker, pass them to `create` instead, with each .wasm as an imported module. */
export async function open() {
  const load = async (name: string): Promise<ArrayBuffer> => {
    const url = new URL(name, import.meta.url)
    if (url.protocol !== "file:") return (await fetch(url)).arrayBuffer()
    const { readFile } = await import("node:fs/promises")
    const bytes = await readFile(url)
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer
  }
  return create(Object.fromEntries(await Promise.all(FILES.map(async (name) => [name, await load(name)] as const))))
}
