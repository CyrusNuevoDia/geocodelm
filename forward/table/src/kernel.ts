type Exports = { memory: WebAssembly.Memory } & Record<string, (...args: number[]) => number> & Record<string, WebAssembly.Global>

/** Calls `run` on consecutive pieces of [0, count): see lanes.c for why. */
export function inPieces(count: number, size: number, run: (from: number, to: number) => void) {
  for (let from = 0; from < count; from += size) run(from, Math.min(count, from + size))
}

/** The WebAssembly module plus a simple allocator over its memory. Addresses are in bytes. */
export function openKernel(instance: WebAssembly.Instance) {
  const run = instance.exports as unknown as Exports
  let top = run.__heap_base.value as number
  let spare = { at: 0, size: 0 }
  const kernel = {
    run,
    /** Both views are replaced whenever memory grows, so read them afresh after every `allocate`. */
    bytes: new Uint8Array(run.memory.buffer),
    words: new Uint32Array(run.memory.buffer),
    allocate(size: number) {
      size = (size + 15) & ~15
      if (size <= spare.size) {
        spare = { at: spare.at + size, size: spare.size - size }
        return spare.at - size
      }
      const at = (top + 15) & ~15
      top = at + size
      if (top > kernel.bytes.length) {
        run.memory.grow(Math.ceil((top - kernel.bytes.length) / 65536))
        kernel.bytes = new Uint8Array(run.memory.buffer)
        kernel.words = new Uint32Array(run.memory.buffer)
      }
      return at
    },
    /** Copies bytes in and returns their address. */
    store(data: Uint8Array | Uint32Array) {
      const at = kernel.allocate(data.byteLength)
      kernel.bytes.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), at)
      return at
    },
    /** Hands back memory that later allocations can use. Only the largest such piece is remembered. */
    release(at: number, size: number) {
      if (size > spare.size) spare = { at: (at + 15) & ~15, size: (size - 15) & ~15 }
    },
    address: (name: string) => run[name].value as number,
  }
  return kernel
}
export type Kernel = ReturnType<typeof openKernel>
