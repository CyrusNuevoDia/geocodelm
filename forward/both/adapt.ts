// node adapt.ts   ->   src/made/{geocoder,model,evidence}.ts: the table's and the encoder's main files, changed in the few places where joining them needs it.
//
// Both are still their builders' files. Each edit has to match exactly once, so a change over there that matters here stops the build.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"

type Edit = [from: string, to: string]
const GEOCODER: Edit[] = [
  // Report every place it considers, and which ones stand for a whole region (false) or a country spelled right (true).
  ["function forward(query: string)", "function forward(query: string, trace: Trace, areas: Map<number, boolean>)"],
  ["if (cost >= best.cost && cost >= rival) return\n", "trace(place, cost, match, cost - match - surprise[place])\n      if (cost >= best.cost && cost >= rival) return\n"],
  ["for (const area of means) consider(chief[area], W.area + cost, from, to)", `for (const area of means) areas.set(chief[area], area >= regions.length && cost <= W.mention), consider(chief[area], W.area + cost, from, to)
    // So does "Haryana, India".
    for (const a of mentions) for (const b of mentions) if (a.from === 0 && b.from === a.to && b.to === n)
      for (const area of a.means) if (area < regions.length && b.means.has(countryOf[area])) areas.set(chief[area], false), consider(chief[area], W.area + a.cost + b.cost, 0, n)`],
  ["export type Hit", "const SLACK = 4\ntype Trace = (place: number, cost: number, match: number, rest: number) => void\nexport type Hit"],
  // The table stops at places that can't beat its best. The judge also wants the runners-up.
  ["const room = () => best.cost -", "const room = () => best.cost + SLACK -"],
  // No scan for names that sound like the query. The encoder is better at those, and the scan takes longer than all the rest.
  ["  const sounds = openSounds(kernel, rules, chinese, parseReadings(japaneseLines), pool, populations, W.soundPrior)\n", ""],
  ["        for (const { place, cost } of sounds(original, Math.min(latin ? par * W.familiar : 60, room() - W.foreign) / W.bit)) consider(place, cost * W.bit + W.foreign - surprise[place], from, to)\n", ""],
  ["import { openSounds, parseReadings }", "import { parseReadings }"],
  ["const [rules, chineseLines, japaneseLines] = text(\"sounds.txt\").split(\"\\n\\n\\n\")", "const chineseLines = text(\"chinese.txt\")"],
  // The encoder already has a letter model of the same names, and the names themselves. Two copies would take 10 MB.
  ["export async function create(files: Files)", 'export async function create(files: Files, model: Pick<LetterModel, "add" | "cost">)'],
  ["count: number, model: LetterModel)", 'count: number, model: Pick<LetterModel, "add">)'],
  ["  const model = new LetterModel()\n", ""],
  ["name: new TextDecoder().decode(nameBytes.subarray(nameStarts[best.place], nameStarts[best.place + 1] - 1))", 'name: ""'],
]
const MODEL: Edit[] = [
  // Place vectors at four bits a number (nibbles.c): 23 MB instead of 46.
  ["wasm: ArrayBuffer | WebAssembly.Module, atlas: Atlas", "wasm: ArrayBuffer | WebAssembly.Module, small: WebAssembly.Module, atlas: Atlas"],
  ["  let top = align(engine.__heap_base.value)\n", "  const nibbles = new WebAssembly.Instance(small, { env: { memory } }).exports as unknown as Nibbles\n  let top = align(engine.__heap_base.value)\n"],
  ["type Engine = {", "type Nibbles = {\n  pack(from: number, count: number, D: number, average: number, to: number): void\n  search(e: number, world: number, vectors: number, count: number, D: number, scale: number, unit: number, k: number, best: number, scores: number): void\n}\ntype Engine = {"],
  ["const vectors = allocate(count * D)", "const vectors = allocate((count * D) / 2)"],
  ["engine.search(vector, world, vectors, count, D, header.scale, UNIT, WIDE, best, scores)", "nibbles.search(vector, world, vectors, count, D, header.scale, UNIT, WIDE, best, scores)"],
  // Count letters where the vectors will go, instead of in 12 MB more that nothing would use again.
  ["  inPieces(count, 512, (from, to) => engine.places(world, nations.length, from, to, D, UNIT, narrow, vectors))\n", ""],
  ["const lettersAt = put(spelledOut.subarray(0, used))", "const lettersAt = vectors\n  new Uint16Array(memory.buffer, lettersAt, used).set(spelledOut.subarray(0, used))"],
  ["const countsAt = allocate(4 * sizes)", "const countsAt = align(lettersAt + 2 * used)"],
  ["const runsOfLetters = new Uint32Array(memory.buffer, countsAt, sizes).slice()\n", `const runsOfLetters = new Uint32Array(memory.buffer, countsAt, sizes).slice()
  const piece = allocate(512 * D)
  const look = (from: number, to: number) => engine.places(world, nations.length, from, to, D, UNIT, narrow, piece - from * D)
  const average = new Float64Array(D)
  for (let k = 0; k < 64; k++) {
    const from = Math.floor(((count - 64) * k) / 63)
    look(from, from + 64)
    new Int8Array(memory.buffer, piece, 64 * D).forEach((x, i) => (average[i % D] += x / 64))
  }
  const averageAt = put(Int16Array.from(average, Math.round))
  inPieces(count, 512, (from, to) => {
    look(from, to)
    nibbles.pack(piece, to - from, D, averageAt, vectors + (from * D) / 2)
  })
`],
]

const EVIDENCE: Edit[] = [
  // Where in the query each name was found, which rows.ts takes off again.
  ["r.luck / Math.max(1, r.to - r.from) / 2,", "r.luck / Math.max(1, r.to - r.from) / 2, r.from, r.to,"],
]

function adapt(from: string, folder: string, edits: Edit[]) {
  let source = readFileSync(new URL(`${folder}/src/${from}`, import.meta.url), "utf8")
  for (const [before, after] of edits) {
    if (source.split(before).length !== 2) throw Error(`${folder}/src/${from} no longer has exactly one "${before.trim()}"`)
    source = source.replace(before, () => after)
  }
  // Renamed into place, because builds that run side by side all do this.
  const made = new URL(`src/made/${from}`, import.meta.url)
  const draft = new URL(`${made}.${process.pid}`)
  writeFileSync(draft, `// Made by adapt.ts from ${folder}/src/${from}. Don't edit.\n${source.replaceAll('from "./', `from "../../${folder}/src/`)}`)
  renameSync(draft, made)
}
mkdirSync(new URL("src/made/", import.meta.url), { recursive: true })
adapt("geocoder.ts", "../table", GEOCODER)
adapt("model.ts", "../encoder", MODEL)
adapt("evidence.ts", "../encoder", EVIDENCE)
