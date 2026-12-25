import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
const at = (p: string) => new URL(p, import.meta.url).pathname
const lld = execFileSync("fd", ["-H", "rust-lld$", `${process.env.HOME}/.rustup`]).toString().split("\n")[0]
execFileSync("/opt/homebrew/opt/llvm/bin/clang", ["--target=wasm32", "-msimd128", "-O3", "-ffreestanding", "-fno-builtin", "-nostdlib", "-c", at("../src/codec.c"), "-o", at("codec.o")])
execFileSync(lld, ["-flavor", "wasm", "--no-entry", "--strip-all", "--export=__heap_base", at("codec.o"), "-o", at("codec.wasm")])
export function lengthsOf(text: Uint8Array) {
  const counts = new Map<number, number>()
  for (const c of text) counts.set(c, (counts.get(c) ?? 0) + 1)
  let nodes = [...counts].map(([c, count]) => ({ count, members: [c] }))
  const lengths = new Uint8Array(256)
  while (nodes.length > 1) {
    nodes.sort((a, b) => b.count - a.count)
    const [a, b] = [nodes.pop()!, nodes.pop()!]
    for (const c of [...a.members, ...b.members]) lengths[c]++
    nodes.push({ count: a.count + b.count, members: [...a.members, ...b.members] })
  }
  return lengths
}
if (import.meta.main) {
  const [file, bits = "18"] = process.argv.slice(2)
  const text = new Uint8Array(readFileSync(file))
  const lines = text.reduce((n, c) => n + +(c === 10), 1)
  // Group lines by country, from places.bin beside the names.
  const packed = new Uint8Array(readFileSync(file.replace(/[^/]*$/, "places.bin")))
  const head = new Uint32Array(packed.slice(0, 20).buffer)
  const regions = new TextDecoder().decode(packed.subarray(20, 20 + head[3])).split("\n").map((l) => l.split("\t"))
  const countries = [...new Set(regions.map((r) => r[0]))]
  const groups = Uint16Array.from([...regions.flatMap((r) => new Array(+r[3]).fill(countries.indexOf(r[0]))), 0, 0])
  const make = () => {
    const { exports: x } = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(at("codec.wasm")))) as any
    let top = x.__heap_base.value
    const need = 32 * 2 ** +bits + 2 * text.length + 4 * lines + 1e6
    x.memory.grow(Math.ceil(need / 65536) + 1)
    const alloc = (n: number) => { const a = (top + 31) & ~31; top = a + n; return a }
    return { x, alloc, mem: new Uint8Array(x.memory.buffer) }
  }
  const lengths = lengthsOf(text)
  const run = (decoding: boolean, input: Uint8Array) => {
    const { x, alloc, mem } = make()
    const [sizes, table, g, a, b] = [256, 32 * 2 ** +bits, 2 * groups.length, text.length + 1000, text.length + 1000].map(alloc)
    mem.set(lengths, sizes); mem.set(new Uint8Array(groups.buffer), g); mem.set(input, a)
    const t = performance.now()
    x.codecStart(sizes, table, +bits, g, decoding ? a : b, +decoding)
    for (let i = 0; i < text.length; i += 8192) decoding ? x.unpack(b, i, Math.min(text.length, i + 8192)) : x.pack(a, i, Math.min(text.length, i + 8192))
    const ms = performance.now() - t
    const end = decoding ? b + text.length : x.packEnd()
    return { ms, out: mem.slice(b, end) }
  }
  const packedText = run(false, text)
  const back = run(true, packedText.out)
  console.log(file.split("/").slice(-1)[0], "bits", bits, text.length, "->", packedText.out.length, "bytes; unpack", Math.round(back.ms), "ms; same:", Buffer.compare(Buffer.from(back.out), Buffer.from(text)) === 0)
}
