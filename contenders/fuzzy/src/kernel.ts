import base64 from "./kernel.wasm.ts"

/** Costs travel as bytes, in eighths of a nat. */
export const toByte = (nats: number) => Math.min(255, Math.max(0, Math.round(nats * 8)))
export const MAX_QUERY = 48

export type Pattern = {
  /** Codes to test for swapped neighbours; only read when `swap` is set. */
  codes: Uint8Array
  /** 32 costs per position: what it costs to read each code there. */
  subs: Uint8Array
  /** Cost of ignoring each position. */
  ins: Uint8Array
  /** Cost of skipping each code in a name. */
  dels: Uint8Array
  /** Cost of swapped neighbours, or 0 to forbid them. */
  swap: number
}

type Exports = {
  scan(names: number, length: number, blocks: number, query: number, subs: number, ins: number, m: number, dels: number, swap: number, priors: number, out: number): void
  lowest(scores: number, count: number, limit: number, found: number): number
}

const HEAP = 32768
const FOUND = 4096

/** WebAssembly memory with a bump allocator, plus the two functions of kernel.c. */
export function openKernel(bytes: number) {
  const memory = new WebAssembly.Memory({ initial: Math.ceil(bytes / 65536) + 2 })
  const binary = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
  const kernel = new WebAssembly.Instance(new WebAssembly.Module(binary), { env: { memory } }).exports as Exports
  const heap = new Uint8Array(memory.buffer)
  let top = HEAP
  const allocate = (size: number) => {
    const at = top
    top += (size + 15) & ~15
    if (top > heap.length) throw Error("kernel memory is too small")
    return at
  }
  const query = allocate(MAX_QUERY)
  const subs = allocate(MAX_QUERY * 32)
  const ins = allocate(MAX_QUERY)
  const dels = allocate(32)
  const found = allocate(FOUND * 4)
  return {
    heap,
    allocate,
    load(pattern: Pattern) {
      heap.set(pattern.codes, query)
      heap.set(pattern.subs, subs)
      heap.set(pattern.ins, ins)
      heap.set(pattern.dels, dels)
    },
    scan: (names: number, length: number, blocks: number, { ins: { length: m }, swap }: Pattern, priors: number, out: number) =>
      kernel.scan(names, length, blocks, query, subs, ins, m, dels, swap, priors, out),
    lowest: (scores: number, count: number, limit: number) => new Uint32Array(memory.buffer, found, kernel.lowest(scores, count, Math.min(limit, FOUND), found)),
  }
}
export type Kernel = ReturnType<typeof openKernel>
