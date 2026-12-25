// node forward/places/build.ts <benchmark|release> <KB> <out file> [check=8] [km=20] [step=0.1] [model=<tag>] [names=<count>]
//
// Packs as many names as fit in <KB> (after brotli) into one file for reader.ts, in the order prepare.ts put them.
import { execFileSync } from "node:child_process"
import { createReadStream, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { availableParallelism, tmpdir } from "node:os"
import { dirname, resolve } from "node:path"
import { createInterface } from "node:readline"
import { isMainThread, Worker, workerData } from "node:worker_threads"
import { brotliCompressSync, constants } from "node:zlib"
import { Lattice } from "./cover.ts"
import { blockOf, codeLengths, encode, hash, openModel, same, SHARED_EXTRA, type Header, type Shape } from "./reader.ts"

const EQUATIONS = 3600 // a block, on average. Smaller blocks are faster to search, larger ones waste less.

type Task = { names: string[]; from: number; model: Uint8Array; shape: Shape; regions: string[]; region: Uint16Array; bits: Float64Array; lengths: Uint8Array }
if (!isMainThread) {
  // Each name's own code for its region.
  const { names, from, model, shape, regions, region, bits, lengths } = workerData as Task
  const weigh = openModel(model, shape, regions)
  names.forEach((name, i) => {
    const code = encode(codeLengths(weigh(name)), region[from + i])
    bits[from + i] = code.bits
    lengths[from + i] = code.length
  })
} else await main()

async function main() {
  const [which, budget, out, ...rest] = process.argv.slice(2)
  const option = { check: "8", km: "20", step: "0.1", model: "", names: "", ...Object.fromEntries(rest.map((a) => a.split("="))) }
  const [check, step, target] = [+option.check, +option.step, +budget * 1000]
  const data = resolve(import.meta.dirname, "../../data/villages")
  const say = (...what: unknown[]) => console.log(`${(performance.now() / 1000).toFixed(1)}s`, ...what)

  const learned = option.model ? (JSON.parse(readFileSync(`${data}/models/${option.model}.json`, "utf8")) as { which: string; count: number; regions: string[]; shape: Shape }) : undefined
  const model = learned && new Uint8Array(readFileSync(`${data}/models/${option.model}.bin`))

  // A model trained on the release names has seen names held out for the benchmark.
  if (learned && learned.which !== which) throw new Error(`that model was trained on the ${learned.which} names`)

  const most = Math.min(learned?.count ?? Infinity, option.names ? +option.names : Math.ceil((target * 8) / 11))
  const [names, lats, lngs, codes, bearers, close] = [[] as string[], [] as number[], [] as number[], [] as string[], [] as number[], [] as number[]]
  const seen = new Set<string>()
  for await (const line of createInterface({ input: createReadStream(`${data}/${which}.tsv`) })) {
    const [written, lat, lng, region, bear, near] = line.split("\t")
    const name = same(written)
    if (seen.has(name)) continue // twice the same name with two values has no solution
    seen.add(name)
    if (names.length < most) names.push(name), lats.push(+lat), lngs.push(+lng), codes.push(region)
    bearers.push(+bear)
    close.push(+near)
  }
  const once = bearers.findIndex((b) => b > 1)
  const isShared = (i: number) => once >= 0 && i >= once
  const regions = learned?.regions ?? [...new Set(codes)].sort()
  const shared = <T extends Uint8Array | Uint16Array | Float64Array>(make: new (b: SharedArrayBuffer) => T, size: number) => new make(new SharedArrayBuffer(names.length * size))
  const region = shared(Uint16Array, 2)
  const numbered = new Map(regions.map((code, i) => [code, i]))
  codes.forEach((code, i) => {
    if (!numbered.has(code)) throw new Error(`the model doesn't know the region ${code}`)
    region[i] = numbered.get(code)!
  })
  say(`${names.length} names read, ${once} borne by one settlement`)

  const regionBits = shared(Float64Array, 8)
  const regionLength = shared(Uint8Array, 1)
  if (learned) {
    const threads = availableParallelism()
    const per = Math.ceil(names.length / threads)
    await Promise.all(
      Array.from({ length: threads }, (_, t) => [t * per, Math.min(names.length, (t + 1) * per)])
        .filter(([from, to]) => from < to)
        .map(([from, to]) => {
          const task: Task = { names: names.slice(from, to), from, model: model!, shape: learned.shape, regions, region, bits: regionBits, lengths: regionLength }
          return new Promise<void>((done, fail) => new Worker(import.meta.filename, { workerData: task }).once("error", fail).once("exit", () => done()))
        }),
    )
    say(`regions take ${(regionLength.reduce((a, b) => a + b, 0) / names.length).toFixed(3)} bits a name with the model`)
  }

  const lattice = new Lattice(step, +option.km)
  const squeeze = (b: Uint8Array) => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_LGWIN]: 24 } }).length

  /** Everything but the equations, and each name's bits, if the file held the first n names. */
  function plan(n: number) {
    const members: number[][] = regions.map(() => [])
    for (let i = 0; i < n; i++) members[region[i]].push(i)
    const [counts, rows, columns, lengths]: number[][] = [[], [], [], []]
    const bits = new Float64Array(n)
    const length = new Uint8Array(n)
    const regionLengths = learned ? new Uint8Array() : codeLengths(members.map((m) => Math.max(1, m.length)))
    const varint = (into: number[], value: number) => {
      for (; value > 127; value = Math.floor(value / 128)) into.push((value % 128) + 128)
      into.push(value)
    }
    let [regionTotal, discTotal, extraTotal, discs] = [0, 0, 0, 0]
    members.forEach((list, r) => {
      const cells = lattice.cover(Float64Array.from(list, (i) => lats[i]), Float64Array.from(list, (i) => lngs[i]))
      const sizes = new Map<number, number>()
      for (const cell of cells) sizes.set(cell, (sizes.get(cell) ?? 0) + 1)
      const order = [...sizes.keys()].sort((a, b) => a - b)
      varint(counts, order.length)
      let [row, column] = [0, 0]
      for (const cell of order) {
        let at = row
        while (lattice.firstCell[at + 1] <= cell) at++
        varint(rows, at - row)
        const change = cell - lattice.firstCell[at] - column
        varint(columns, change < 0 ? -change * 2 - 1 : change * 2)
        ;[row, column] = [at, column + change]
      }
      const codeLength = codeLengths(order.map((cell) => sizes.get(cell)!))
      for (const l of codeLength) lengths.push(l)
      const code = new Map(order.map((cell, i) => [cell, encode(codeLength, i)]))
      const own = learned ? undefined : encode(regionLengths, r)
      list.forEach((i, k) => {
        const disc = code.get(cells[k])!
        const [firstBits, firstLength] = own ? [own.bits, own.length] : [regionBits[i], regionLength[i]]
        const extra = isShared(i) ? SHARED_EXTRA : 0
        // Everything after the first `check` bits.
        bits[i] = (firstBits + disc.bits * 2 ** firstLength) * 2 ** extra
        length[i] = extra + firstLength + disc.length
        if (check + length[i] > 53) throw new Error("a code is too long for a number")
        extraTotal += extra
        regionTotal += firstLength
        discTotal += disc.length
      })
      discs += order.length
    })
    const parts = { regions: new TextEncoder().encode(regions.join("\n")), counts: Uint8Array.from(counts), rows: Uint8Array.from(rows), columns: Uint8Array.from(columns), lengths: Uint8Array.from(lengths), regionLengths, model: model ?? new Uint8Array() }
    const equations = n * check + regionTotal + discTotal + extraTotal
    const local = { names: 0, bits: 0 }
    for (let i = 0; i < n; i++) if (/[^\x00-\x7f]/.test(names[i])) local.names++, (local.bits += check + length[i])
    const head = squeeze(Buffer.concat(Object.values(parts)))
    say(`${n} names: region ${(regionTotal / n).toFixed(3)} + disc ${(discTotal / n).toFixed(3)} + check ${check} bits, ${discs} discs, tables ${(head / 1000).toFixed(1)} KB. In other scripts: ${local.names}, ${(local.bits / local.names).toFixed(2)} bits each, ${(local.bits / 8000).toFixed(0)} KB`)
    return { parts, bits, length, equations, size: head + (equations / 8) * 1.0065 + 300 }
  }

  let n = option.names ? names.length : Math.min(names.length, Math.floor((target * 8) / 22))
  let planned = plan(n)
  for (let tries = 0; !option.names && tries < 6; tries++) {
    if (planned.size <= target && (planned.size > target * 0.998 || n === names.length)) break
    n = Math.min(names.length, Math.floor(n + ((target * 0.999 - planned.size) * 8) / (planned.equations / n)))
    planned = plan(n)
  }

  const temporary = `${tmpdir()}/villages-${process.pid}`
  mkdirSync(temporary, { recursive: true })
  execFileSync("clang", ["-O3", "-march=native", "-pthread", resolve(import.meta.dirname, "solve.c"), "-o", `${temporary}/solve`])
  /** The whole file, with the first n names. */
  function pack(n: number, { parts, bits, length }: ReturnType<typeof plan>) {
    let equations = 0
    for (let i = 0; i < n; i++) equations += check + length[i]
    const blocks = Math.max(1, Math.round(equations / EQUATIONS))
    const hashes = names.slice(0, n).map(hash)
    const starts = new Uint32Array(blocks + 1)
    for (const [a] of hashes) starts[blockOf(a, blocks) + 1]++
    for (let b = 0; b < blocks; b++) starts[b + 1] += starts[b]
    const fill = starts.slice()
    const keys = new DataView(new ArrayBuffer(24 * n))
    hashes.forEach(([a, b], i) => {
      const at = 24 * fill[blockOf(a, blocks)]++
      keys.setUint32(at, a, true)
      keys.setUint32(at + 4, b, true)
      keys.setUint32(at + 8, check + length[i], true)
      keys.setBigUint64(at + 16, (BigInt(bits[i]) << BigInt(check)) | (isShared(i) ? 1n : 0n), true)
    })
    const [input, output] = [`${temporary}/in`, `${temporary}/out`]
    writeFileSync(input, Buffer.concat([Uint32Array.of(blocks), starts].map((a) => Buffer.from(a.buffer)).concat(Buffer.from(keys.buffer))))
    execFileSync(`${temporary}/solve`, [input, output, String(availableParallelism())])
    const solved = readFileSync(output)
    const sizes = new Uint32Array(solved.buffer.slice(solved.byteOffset, solved.byteOffset + 4 * blocks))
    if (sizes.some((s) => s > 255)) throw new Error("a block is too large for its size byte")
    const x = solved.subarray(4 * blocks)
    say(`${n} names in ${blocks} blocks, ${((100 * x.length * 8) / equations - 100).toFixed(2)}% more bits than equations`)
    // How often a real settlement's name that gets an answer gets the right one. The names left out can still pass the check bits.
    const sure = (from: number, to: number, zeros: number) => {
      const right = close.slice(from, to).reduce((sum, c, k) => sum + c / bearers[from + k], 0)
      return +(right / (to - from + (bearers.length - n) / 2 ** zeros)).toFixed(4)
    }
    const alone = once < 0 ? n : Math.min(n, once)
    const section = { blocks, sure: alone && sure(0, alone, check), words: x.length / 4, ...(alone < n && { shared: sure(alone, n, check + SHARED_EXTRA) }) }

    const all = { ...parts, sizes: Uint8Array.from(sizes) }
    const header: Header = {
      check, same: true, step, names: n, sections: [section],
      parts: Object.fromEntries(Object.entries(all).map(([name, p]) => [name, p.length])),
      ...(learned && { model: learned.shape }),
    }
    const head = new TextEncoder().encode(JSON.stringify(header))
    const before = Buffer.concat([Uint32Array.of(head.length), head, ...Object.values(all)].map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength)))
    return Buffer.concat([before, Buffer.alloc((4 - (before.length % 4)) % 4), x])
  }

  let file = pack(n, planned)
  for (let over; !option.names && (over = squeeze(file) - target) > 0; ) {
    say(`${over} bytes too many`)
    n -= Math.ceil((over * 8.4) / (planned.equations / n))
    planned = plan(n)
    file = pack(n, planned)
  }
  mkdirSync(dirname(resolve(out)), { recursive: true })
  writeFileSync(`${out}.part`, file)
  renameSync(`${out}.part`, out)
  say(`${out}: ${n} names, ${(squeeze(file) / 1000).toFixed(1)} KB with brotli, ${(file.length / 1000).toFixed(1)} KB open`)
}
