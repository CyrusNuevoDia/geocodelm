import { KERNEL } from "./kernel.ts"
import { LETTERS } from "./trie.ts"

export type Weights = { symbols: string[]; embed: number; hidden: number; layers: number; frames: number; tensors: Float32Array[] }

const HAN = /[\u2e80-\u2fdf\u3005\u3400-\u9fff\uf900-\ufaff\u{20000}-\u{3ffff}]/gu
const LONGEST = 80

/** Han characters become their usual syllable, so the network only meets alphabets. */
export const spell = (folded: string, readings: Map<string, string>) =>
  folded.replace(HAN, (c) => ` ${readings.get(c) ?? ""} `).replace(/ +/g, " ").trim()

type Kernel = {
  multiply(w: number, x: number, y: number, rows: number, cols: number): void
  step(input: number, state: number, inputBias: number, stateBias: number, h: number, out: number, n: number): void
}

/** The compiled loops, or the same in plain JS where compiling WASM at run time is not allowed (Workers). Pointers are in bytes. */
function kernel(memory: WebAssembly.Memory): Kernel {
  try {
    const bytes = Uint8Array.from(atob(KERNEL), (c) => c.charCodeAt(0))
    return new WebAssembly.Instance(new WebAssembly.Module(bytes), { env: { memory } }).exports as Kernel
  } catch {
    const f = new Float32Array(memory.buffer)
    const sigmoid = (x: number) => 1 / (1 + Math.exp(-x))
    return {
      multiply(w, x, y, rows, cols) {
        for (let r = 0; r < rows; r++) {
          let sum = 0
          for (let c = 0; c < cols; c++) sum += f[w / 4 + r * cols + c] * f[x / 4 + c]
          f[y / 4 + r] = sum
        }
      },
      step(input, state, inputBias, stateBias, h, out, n) {
        const gate = (k: number, scale: number) => f[input / 4 + k] + f[inputBias / 4 + k] + scale * (f[state / 4 + k] + f[stateBias / 4 + k])
        for (let k = 0; k < n; k++) {
          const keep = sigmoid(gate(n + k, 1))
          const fresh = Math.tanh(gate(2 * n + k, sigmoid(gate(k, 1))))
          f[h / 4 + k] = f[out / 4 + k] = fresh + keep * (f[h / 4 + k] - fresh)
        }
      },
    }
  }
}

/** Turns a spelled query into frames x 37 letter probabilities: a stack of bidirectional GRUs and one linear layer. */
export function network({ symbols, embed, hidden, layers, frames, tensors }: Weights) {
  const index = new Map(symbols.map((c, i) => [c, i + 1]))
  const classes = frames * LETTERS
  const wide = 2 * hidden
  const floats = tensors.reduce((sum, t) => sum + t.length + 4, 0) + 3 * (LONGEST + 2) * wide + 6 * hidden + classes + 16
  const memory = new WebAssembly.Memory({ initial: Math.ceil((floats * 4) / 65536) + 1 })
  const { multiply, step } = kernel(memory)
  const f = new Float32Array(memory.buffer)
  let top = 16384 // the kernel's stack and data sit below this, in floats
  const alloc = (n: number) => (top += (n + 3) & ~3) - ((n + 3) & ~3)
  const at = tensors.map((t) => {
    const p = alloc(t.length)
    f.set(t, p)
    return p
  })
  let input = alloc((LONGEST + 2) * wide)
  let output = alloc((LONGEST + 2) * wide)
  const state = alloc(hidden)
  const fromInput = alloc(3 * hidden)
  const fromState = alloc(3 * hidden)
  const scores = alloc(classes)

  function run(layer: number, back: boolean, n: number, size: number) {
    const [wi, wh, bi, bh] = at.slice(1 + 8 * layer + (back ? 4 : 0))
    f.fill(0, state, state + hidden)
    for (let done = 0; done < n; done++) {
      const i = back ? n - 1 - done : done
      multiply(4 * wi, 4 * (input + i * size), 4 * fromInput, 3 * hidden, size)
      multiply(4 * wh, 4 * state, 4 * fromState, 3 * hidden, hidden)
      step(4 * fromInput, 4 * fromState, 4 * bi, 4 * bh, 4 * state, 4 * (output + i * wide + (back ? hidden : 0)), hidden)
    }
  }

  return (text: string) => {
    const ids = Array.from(text, (c) => index.get(c) ?? 0).slice(0, LONGEST)
    const n = ids.length
    ids.forEach((id, i) => f.copyWithin(input + i * embed, at[0] + id * embed, at[0] + (id + 1) * embed))
    for (let layer = 0; layer < layers; layer++) {
      run(layer, false, n, layer ? wide : embed)
      run(layer, true, n, layer ? wide : embed)
      ;[input, output] = [output, input]
    }
    const [w, b] = at.slice(-2)
    const emit = new Float32Array(n * classes)
    for (let i = 0; i < n; i++) {
      multiply(4 * w, 4 * (input + i * wide), 4 * scores, classes, wide)
      for (let c = 0; c < classes; c += LETTERS) {
        let sum = 0
        for (let k = c; k < c + LETTERS; k++) sum += emit[i * classes + k] = Math.exp(f[scores + k] + f[b + k])
        for (let k = c; k < c + LETTERS; k++) emit[i * classes + k] /= sum
      }
    }
    return { emit, frames: n * frames }
  }
}
