import { readFileSync } from "node:fs"
import { capitals } from "../src/names.ts"

// The offsets are only valid after all allocations in geometry.cpp have finished.
const { instance: { exports: wasm } } = await WebAssembly.instantiate(readFileSync("datasets/v8/build/geometry.wasm"))
wasm.__wasm_call_ctors()
const map = readFileSync("models/reverse/5mb/dist/map.bin")
const names = readFileSync("models/reverse/5mb/dist/names.bin")
function put(offset, bytes) {
  new Uint8Array(wasm.memory.buffer, offset, bytes.length).set(bytes)
  return offset
}
const base = put(wasm.reserve(names.length), names)
put(wasm.table(7), map.subarray(0, 56))
put(wasm.room(map.length), map)
wasm.open(base)
const geometry = wasm.geometry()
const { buffer } = wasm.memory
const table = i => new Int32Array(buffer, wasm.table(i))
export const facts = table(0), kinds = table(1), regionName = table(3), countryCode = table(4)
export const countryOf = table(5), townOf = table(6), header = table(7)
export const count = wasm.count(0), loose = count - wasm.count(4)
const [xs, ys, chains, starts, corners, tangles, runs, radii] = new Uint32Array(buffer, geometry, 8)
export const X = new Uint16Array(buffer, xs), Y = new Uint16Array(buffer, ys)
export const links = new Uint32Array(buffer, chains), begin = new Uint32Array(buffer, starts)
export const outside = new Uint32Array(buffer, corners), counts = new Int32Array(buffer, tangles)
export const segments = new Uint32Array(buffer, runs), reach2 = new Float32Array(buffer, radii)
export const text = offset => capitals(names.toString("utf8", offset, names.indexOf(0, offset)))
