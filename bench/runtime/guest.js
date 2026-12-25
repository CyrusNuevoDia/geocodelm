// The part of a measurement that runs next to the package, in a Worker or in a page.

// Browsers give microseconds. Workers count whole milliseconds, so there a run starts on a tick, and what's left of its
// last millisecond is found by counting how many looks at the clock still fit in it.
let looks = 0 // looks at the clock in a millisecond, or 0 where the clock is fine enough
function nextTick() {
  const at = performance.now()
  let now
  let count = 0
  while ((now = performance.now()) === at) count++
  return { now, count }
}
export function calibrate() {
  nextTick()
  const steps = Array.from({ length: 60 }, () => ({ from: performance.now(), ...nextTick() }))
  const fine = steps.some(({ from, now }) => now - from < 0.9)
  looks = fine ? 0 : steps.map((s) => s.count).sort((a, b) => a - b)[30]
}
const start = () => (looks ? nextTick().now : performance.now())
function stop(from) {
  if (!looks) return performance.now() - from
  const { now, count } = nextTick()
  return Math.max(0, now - from - count / looks)
}

// V8 leaves WebAssembly memory out of its count of the heap, so note every memory that a package makes.
const memories = new Set()
const { Memory, Instance, instantiate } = WebAssembly
const note = (instance) => Object.values(instance.exports).forEach((value) => value instanceof Memory && memories.add(new WeakRef(value)))
WebAssembly.instantiate = async (...from) => {
  const made = await instantiate.apply(WebAssembly, from)
  note(made.instance ?? made)
  return made
}
WebAssembly.Instance = new Proxy(Instance, { construct(Kind, from) { const made = new Kind(...from); note(made); return made } })
WebAssembly.Memory = new Proxy(Memory, { construct(Kind, from) { const made = new Kind(...from); memories.add(new WeakRef(made)); return made } })
/** Bytes of WebAssembly memory that haven't been collected. */
export const wasm = () => [...new Set([...memories].map((ref) => ref.deref()?.buffer))].reduce((sum, buffer) => sum + (buffer?.byteLength ?? 0), 0)

/** A fixed loop of small integer work, in milliseconds, to compare machines. */
export function pace() {
  const table = new Int32Array(1 << 12)
  const from = performance.now()
  for (let i = 0, x = 1; i < 1e8; i++) {
    x = (Math.imul(x, 1664525) + table[x >>> 20]) | 0
    table[i & 4095] ^= x
  }
  return performance.now() - from
}

let geocoder
const ask = (q) => (typeof q === "string" ? geocoder.forward(q) : geocoder.reverse(...q))

/** Milliseconds from the files being in memory to a package that can answer. */
export async function open(files, load) {
  calibrate()
  const from = start()
  const { create } = await load()
  geocoder = await create(files)
  return stop(from)
}

/** Milliseconds for each query, asked once each in this order. */
export function times(queries) {
  return queries.map((q) => {
    const from = start()
    ask(q)
    return stop(from)
  })
}

/** Points a second for label() over a map of the given area, painted once and then again. */
export function paint([south, west, north, east], wide, high) {
  const [lats, lngs] = [new Float64Array(wide * high), new Float64Array(wide * high)]
  for (let y = 0, i = 0; y < high; y++)
    for (let x = 0; x < wide; x++, i++) {
      lats[i] = north - ((y + 0.5) / high) * (north - south)
      lngs[i] = west + ((x + 0.5) / wide) * (east - west)
    }
  return [1, 2].map(() => {
    const from = start()
    geocoder.label(lats, lngs)
    return Math.round((1000 * lats.length) / stop(from))
  })
}
