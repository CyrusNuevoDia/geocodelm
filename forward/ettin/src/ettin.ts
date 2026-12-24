// Ettin in the browser: the cut tokenizer and the WASM forward pass.
const FIRST = 3
const BYTES = 243
const [CLS, SEP] = [1, 2]
export const LONGEST = 40
const D = 256

/** `merges` holds piece FIRST + BYTES + i as the pair of pieces it joins, in the order they apply. */
export function openTokenizer(merges: Uint16Array) {
  // UTF-8 never uses 0xc0, 0xc1 or anything from 0xf5 on, so those bytes have no piece.
  const piece = (byte: number) => FIRST + byte - (byte > 0xc1 ? 2 : 0)
  const joined = new Map<number, number>()
  for (let i = 0; i < merges.length; i += 2) joined.set(merges[i] * 65536 + merges[i + 1], FIRST + BYTES + i / 2)
  const known = new Map<string, number[]>()
  const utf8 = new TextEncoder()

  function split(word: string): number[] {
    const ids = Array.from(utf8.encode(word), piece)
    for (;;) {
      let best = Infinity
      for (let i = 1; i < ids.length; i++) best = Math.min(best, joined.get(ids[i - 1] * 65536 + ids[i]) ?? Infinity)
      if (best === Infinity) return ids
      for (let i = 1; i < ids.length; i++) if (joined.get(ids[i - 1] * 65536 + ids[i]) === best) ids.splice(i - 1, 2, best)
    }
  }

  /** Takes text from normaliseQuery. */
  return (text: string): Uint16Array => {
    const shown = text
      .normalize("NFC") // normaliseQuery takes Korean apart, and Ettin read it whole
      .replaceAll(",", ", ")
      .split(" ")
      .filter(Boolean)
      .map((word) => " " + (word.charCodeAt(0) < 0x530 ? word[0].toUpperCase() + word.slice(1) : word))
      .join("")
    const ids = [CLS]
    for (const [word] of shown.matchAll(/ ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+/gu)) ids.push(...(known.get(word) ?? known.set(word, split(word)).get(word)!))
    return Uint16Array.from([...ids.slice(0, LONGEST - 1), SEP])
  }
}

/** `pieces` and `network` are floats, in the order export.py writes them. */
export function openEncoder(wasm: ArrayBuffer | Uint8Array, pieces: Float32Array, network: Float32Array) {
  const memory = new WebAssembly.Memory({ initial: 64 })
  const engine = new WebAssembly.Instance(new WebAssembly.Module(wasm as BufferSource), { env: { memory } }).exports as any
  let top = (engine.__heap_base.value + 15) & ~15
  const allocate = (floats: number) => {
    const at = top
    top += 4 * ((floats + 3) & ~3)
    const missing = Math.ceil((top - memory.buffer.byteLength) / 65536)
    if (missing > 0) memory.grow(missing)
    return at
  }
  const [table, weights, tokens, out] = [pieces.length, network.length, LONGEST, LONGEST * D].map(allocate)
  new Float32Array(memory.buffer, table, pieces.length).set(pieces)
  new Float32Array(memory.buffer, weights, network.length).set(network)
  const half = 32
  const turns = new Float32Array(memory.buffer, engine.turns(), 2 * LONGEST * half)
  for (let at = 0; at < LONGEST; at++)
    for (let i = 0; i < half; i++) {
      const angle = at / 160000 ** (i / half)
      turns[at * half + i] = Math.cos(angle)
      turns[(LONGEST + at) * half + i] = Math.sin(angle)
    }
  return (ids: Uint16Array): Float32Array => {
    new Uint16Array(memory.buffer, tokens, LONGEST).set(ids)
    engine.encode(tokens, ids.length, table, weights, out)
    return new Float32Array(memory.buffer, out, ids.length * D)
  }
}
