import { openAtlas } from "./atlas.ts"
import { openEvidence, type Run } from "./evidence.ts"
import { judge, type Judge } from "./judge.ts"
import { openMemory } from "./memory.ts"
import { openModel } from "./model.ts"

export type Hit = { lat: number; lng: number; name: string; region: string; country: string; confidence: number }
/** Search results read closely, unless they are this many nats behind the best: twice the speed, and the same answers. */
const CANDIDATES = 32
const BEHIND = 5
/** Places taken for each run of words that spells one exactly, and of those whose remembered names fit. */
const PER_SPAN = 2
const REMEMBERED = 8
/** Runs of words looked up in the memory: at most this many words each, and this many places for each run. */
const LONGEST_RUN = 5
const PER_RUN = 2
declare const FILES: string[]

/**
 * `files` maps each file name in dist/ to its bytes. Workers can't compile WASM from bytes, so engine.wasm may also be a module.
 * Without judge.json the model answers alone, and without memory.bin it only has its weights to remember other names by.
 */
export function create(files: Record<string, ArrayBuffer | WebAssembly.Module>) {
  const data = files as Record<string, ArrayBuffer>
  const atlas = openAtlas(data["places.bin"])
  const model = openModel(data["weights.bin"], files["engine.wasm"], atlas)
  const weights: Judge | undefined = data["judge.json"] && JSON.parse(new TextDecoder().decode(data["judge.json"]))
  const evidence = weights && openEvidence(atlas, model)
  const recall = data["memory.bin"] && openMemory(data["memory.bin"], atlas.count)

  /** Every candidate with what is known about it, and the logit for "not a place". */
  function consider(text: string) {
    const none = model.encode(text)
    if (none === Infinity) return
    const found = model.search(CANDIDATES)
    const near = found.filter((f) => f.score > found[0].score - BEHIND).map((f) => f.place)
    if (!evidence) return { none, places: near, read: model.read(near), rows: undefined }
    evidence.load(model.tokens())
    const whole = recall?.(text)
    const heard = new Set(whole?.heard)
    const spelled = new Set(whole?.spelled)
    // Inside a longer search, a run of words counts only if it's spelled like a remembered name too.
    const runs = new Map<number, Run>()
    if (recall)
      for (const run of evidence.runs(LONGEST_RUN)) {
        for (const place of model.closest(recall(model.textOf(run)).spelled, PER_RUN)) {
          const held = runs.get(place)
          if (!held || held[1] - held[0] < run[1] - run[0]) runs.set(place, run)
        }
      }
    const remembered = [...model.closest([...spelled], REMEMBERED), ...model.closest([...heard], REMEMBERED), ...runs.keys()]
    const read = model.read([...new Set([...remembered, ...evidence.spans(PER_SPAN), ...near])].slice(0, 2 * CANDIDATES))
    const places = read.map((r) => r.place)
    const nearest = Math.max(...read.map((r) => r.near))
    const described = evidence.describe(places, runs, spelled)
    const rows = read.map(({ place, score, near }, i) => [
      score - none, none / 10, Math.max(near - nearest, -20) / 10, Math.log1p(Math.max(0, -nearest)), atlas.populations[place] / 100,
      +heard.has(place), +spelled.has(place), +runs.has(place), heard.has(place) ? Math.log1p(heard.size) / 5 : 0, ...described[i],
    ])
    return { none, places, read, rows }
  }

  return {
    model,
    consider,
    forward(text: string): Hit | null {
      const seen = consider(text)
      if (!seen) return null
      const { scores, none } = seen.rows ? judge(weights!, seen.rows) : { scores: seen.read.map((r) => r.score), none: seen.none }
      const best = scores.indexOf(Math.max(...scores))
      const place = seen.places[best]
      const [lat, lng] = atlas.at(place)
      const { country, name } = atlas.regions[atlas.regionOf[place]]
      return { lat, lng, name: atlas.name(place), region: name, country, confidence: 1 / (1 + Math.exp((none - scores[best]) / 4)) }
    },
  }
}

export async function open() {
  const { readFile } = await import("node:fs/promises")
  const load = async (name: string) => {
    const bytes = await readFile(new URL(name, import.meta.url))
    return [name, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)] as const
  }
  return create(Object.fromEntries(await Promise.all(FILES.map(load))))
}
