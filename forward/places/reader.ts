/**
 * Where a settlement is, from its name alone, without storing any names.
 *
 * Every stored name gives a few equations over GF(2): bit i of its value is the parity of (random row i AND x), where x is
 * the file. The first `check` bits are always 0, so a name that isn't stored gets past them once in 2^check times. The rest
 * is a Huffman code for the region, then one for a disc of settlements inside that region.
 *
 * With a letter model in the file, the region's code is made afresh for each name, from how likely its spelling is in each
 * region. Encoder and decoder must then agree to the last bit on any machine, so this uses only + - * / and comparisons on
 * numbers, never Math.exp or Math.cos, whose last digits differ between engines.
 */
export type Found = { lat: number; lng: number; region: string; country: string; sure: number }
export type Villages = {
  /** The name as `fold` in ../table/src/text.ts makes it. Other spellings from `forms` are tried when it isn't there. */
  find(foldedName: string): Found | null
  /** How many are stored. */
  names: number
}

export type Header = {
  check: number
  /** The names went through `same`. Files from before 15:35 on 2026-12-24 lack it. */
  same?: true
  /** Degrees between lattice rows. */
  step: number
  names: number
  /** `shared` is the `sure` of names borne by several settlements, if the section has any. */
  sections: { blocks: number; sure: number; words: number; shared?: number }[]
  /** Byte lengths of the parts between the header and the equations, in order. */
  parts: { [part: string]: number }
  model?: Shape
}

/** cos of an angle in degrees between -90 and 90, the same on every engine. */
export function cosine(degrees: number) {
  const x = (degrees * 3.141592653589793) / 180
  let [term, sum] = [1, 1]
  for (let k = 1; k < 12; k++) sum += term *= (-x * x) / ((2 * k - 1) * (2 * k))
  return sum
}
export const rowLat = (row: number, step: number) => -90 + (row + 0.5) * step
export const columnsIn = (row: number, step: number) => Math.max(1, Math.round((360 / step) * cosine(rowLat(row, step))))

/** One spelling for letters that people type for one another: hiragana for katakana, Arabic letters for their Persian and Urdu forms, and no stretched ones. */
export const same = (name: string) =>
  /[\u30a1-\u30f6یىکڪہەـ]/.test(name)
    ? name
        .replace(/[\u30a1-\u30f6]/g, (c) => (c === "ヶ" ? "け" : c === "ヵ" ? "か" : String.fromCharCode(c.charCodeAt(0) - 96)))
        .replace(/[یى]/g, "ي")
        .replace(/[کڪ]/g, "ك")
        .replace(/[ہە]/g, "ه")
        .replaceAll("ـ", "")
    : name

/** Shared names start with a 1 instead of the first 0, and then have this many zeros more than others. */
export const SHARED_EXTRA = 2

/** Two hashes of a name, together 64 bits. */
export function hash(name: string): [number, number] {
  let [a, b] = [0xdeadbeef, 0x41c6ce57]
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return [a >>> 0, b >>> 0]
}
export const blockOf = (a: number, blocks: number) => Math.floor((a / 2 ** 32) * blocks)

/** Huffman code lengths for whole-number weights above 0. */
export function codeLengths(weights: ArrayLike<number>): Uint8Array {
  const n = weights.length
  const lengths = new Uint8Array(n)
  if (n < 2) return lengths
  const sorted = new Float64Array(n)
  for (let i = 0; i < n; i++) sorted[i] = weights[i] * 65536 + i
  sorted.sort()
  // Leaves in order of weight, then the nodes made from them, which come out in order too.
  const weight = new Float64Array(2 * n - 1)
  const parent = new Uint32Array(2 * n - 1)
  for (let i = 0; i < n; i++) weight[i] = Math.floor(sorted[i] / 65536)
  for (let made = n, leaf = 0, node = n; made < 2 * n - 1; made++)
    for (let k = 0; k < 2; k++) {
      const least = leaf < n && (node >= made || weight[leaf] <= weight[node]) ? leaf++ : node++
      weight[made] += weight[least]
      parent[least] = made
    }
  const depth = new Uint8Array(2 * n - 1)
  for (let i = 2 * n - 3; i >= 0; i--) depth[i] = depth[parent[i]] + 1
  for (let i = 0; i < n; i++) lengths[sorted[i] % 65536] = depth[i]
  return lengths
}

const LONGEST = 40
/** Reads one symbol of the canonical code with these lengths. */
export function decode(lengths: Uint8Array, bit: () => number): number {
  if (lengths.length < 2) return 0
  const count = new Uint32Array(LONGEST)
  for (const l of lengths) count[l]++
  for (let l = 1, first = 0, code = 0; l < LONGEST; l++) {
    code = code * 2 + bit()
    first *= 2
    if (code - first < count[l]) {
      let nth = code - first
      for (let i = 0; ; i++) if (lengths[i] === l && nth-- === 0) return i
    }
    first += count[l]
  }
  return 0
}

/** The bits that `decode` reads back as `symbol`, first bit lowest. */
export function encode(lengths: Uint8Array, symbol: number): { length: number; bits: number } {
  const length = lengths[symbol]
  if (lengths.length < 2) return { length: 0, bits: 0 }
  const count = new Uint32Array(LONGEST)
  for (const l of lengths) count[l]++
  let code = 0
  for (let l = 1; l < length; l++) code = (code + count[l]) * 2
  for (let i = 0; i < symbol; i++) if (lengths[i] === length) code++
  let bits = 0
  for (let i = 0; i < length; i++) if (Math.floor(code / 2 ** (length - 1 - i)) % 2) bits += 2 ** i
  return { length, bits }
}

/** 1, 1/2, 1/4 and so on, by halving, because `**` may be a digit off in some engines. */
const POWERS = new Float64Array(64).fill(1)
for (let i = 1; i < 64; i++) POWERS[i] = POWERS[i - 1] / 2
/** 2^x for x at most 0. */
function power(x: number) {
  if (x < -62) return 0
  const whole = Math.floor(x)
  const f = (x - whole) * 0.6931471805599453
  return POWERS[-whole] * (1 + f * (1 + f * (1 / 2 + f * (1 / 6 + f * (1 / 24 + f * (1 / 120 + f * (1 / 720 + f / 5040)))))))
}

/** One row of weights per item: small whole numbers, a scale for each row, and nothing at all for rows the training dropped. */
type Matrix = { row: Int32Array; scale: Float64Array; values: Int8Array }
export type Shape = {
  d: number
  buckets: number
  grams: number
  /** Letters other than a-z are told apart. */
  scripts?: true
}

const LETTERS = 32
/** Runs one to `grams` letters long, hashed as train.py does. */
function eachGram(name: string, { grams, buckets, scripts }: Shape, use: (bucket: number) => void) {
  const x = [1]
  for (let i = 0; i < name.length && x.length < LETTERS - 1; i++) {
    const c = name.charCodeAt(i)
    // Letters outside the basic plane count once, as in Python.
    if (c >= 0xdc00 && c < 0xe000) continue
    x.push(c >= 97 && c <= 122 ? c - 93 : c === 32 ? 3 : c >= 48 && c <= 57 ? c - 18 : scripts ? name.codePointAt(i)! : 40)
  }
  x.push(2)
  for (let n = 1; n <= grams; n++)
    for (let i = 0; i + n <= x.length; i++) {
      let h = 0
      for (let k = 0; k < n; k++) h = (h * 41 + x[i + k]) % 2 ** 31
      use((((h * 8 + n) * 40503) % 1000003) % buckets)
    }
}

const countryOf = (region: string) => region.slice(0, region.indexOf("."))
const QUARTERS = [1, 1.189207115002721, 1.4142135623730951, 1.681792830507429]
export function openModel(bytes: Uint8Array, shape: Shape, regions: string[]) {
  const { d, buckets } = shape
  let at = 0
  // A byte per row says how many bits its weights take, 0 for dropped rows. Then come the kept rows, narrow ones first,
  // because brotli does better on weights of one kind: a byte each for the scale, then the weights.
  const matrix = (n: number, width = d): Matrix => {
    const bits = bytes.subarray(at, at + n)
    const kept: number[] = []
    for (let b = 1; b <= 8; b++) for (let i = 0; i < n; i++) if (bits[i] === b) kept.push(i)
    const quarters = new Int8Array(bytes.buffer, bytes.byteOffset + at + n, kept.length)
    const values = new Int8Array(bytes.buffer, bytes.byteOffset + at + n + kept.length, kept.length * width)
    const row = new Int32Array(n).fill(-1)
    const scale = new Float64Array(n)
    kept.forEach((i, k) => {
      row[i] = k * width
      const whole = quarters[k] >> 2
      scale[i] = (whole < 0 ? POWERS[-whole] : 1 / POWERS[whole]) * QUARTERS[quarters[k] & 3]
    })
    at += n + kept.length * (1 + width)
    return { row, scale, values }
  }
  const countries = [...new Set(regions.map(countryOf))]
  const [bag, mix, back, region, country] = [matrix(buckets), matrix(2 * d), matrix(d, 2 * d), matrix(regions.length), matrix(countries.length)]
  const bias = new Uint8Array(bytes.buffer, bytes.byteOffset + at, regions.length)

  // One row per region: its own weights plus its country's.
  const out = new Float32Array(regions.length * d)
  regions.forEach((code, i) => {
    for (const [m, r] of [[region, i], [country, countries.indexOf(countryOf(code))]] as const)
      if (m.row[r] >= 0) for (let k = 0; k < d; k++) out[i * d + k] += m.values[m.row[r] + k] * m.scale[r]
  })
  const h = new Float64Array(d)
  const g = new Float64Array(d)
  const logits = new Float64Array(regions.length)
  const weights = new Float64Array(regions.length)

  /** Whole-number weights for codeLengths, one per region. */
  return (name: string) => {
    h.fill(0)
    eachGram(name, shape, (bucket) => {
      const from = bag.row[bucket]
      if (from >= 0) for (let k = 0; k < d; k++) h[k] += bag.values[from + k] * bag.scale[bucket]
    })
    g.set(h)
    for (let j = 0; j < 2 * d; j++) {
      if (mix.row[j] < 0) continue
      let sum = 0
      for (let k = 0; k < d; k++) sum += h[k] * mix.values[mix.row[j] + k]
      sum *= mix.scale[j]
      if (sum > 0) for (let k = 0; k < d; k++) if (back.row[k] >= 0) g[k] += sum * back.values[back.row[k] + j] * back.scale[k]
    }
    let top = -Infinity
    for (let i = 0; i < logits.length; i++) {
      let sum = 0
      for (let k = 0; k < d; k++) sum += out[i * d + k] * g[k]
      logits[i] = sum * 1.4426950408889634 - bias[i] / 8
      if (logits[i] > top) top = logits[i]
    }
    let total = 0
    for (let i = 0; i < logits.length; i++) total += logits[i] = power(logits[i] - top)
    for (let i = 0; i < logits.length; i++) weights[i] = Math.floor((logits[i] / total) * 2 ** 21) + 1
    return weights
  }
}

/** Other ways the list may spell a name, likeliest first: "koeln" as "koln", "st peter" as "sankt peter". See spellings.ts. */
export function forms(name: string): string[] {
  const out: string[] = []
  const spots = [...name.matchAll(/[aou]e/g)].map((m) => m.index)
  const without = (drop: number[]) => [...name].filter((_, i) => !drop.includes(i - 1)).join("")
  if (spots.length > 0 && spots.length < 4) out.push(without(spots))
  if (spots.length > 1 && spots.length < 4) for (const at of spots) out.push(without([at]))
  const saint = /^(st|sankt|saint|ste|sainte) /.exec(name)?.[1]
  if (saint) for (const other of { st: ["sankt", "saint"], sankt: ["st"], saint: ["st"], ste: ["sainte"], sainte: ["ste"] }[saint]!) out.push(other + name.slice(saint.length))
  return out
}

export function open(bytes: Uint8Array): Villages {
  if (bytes.byteOffset % 4) bytes = bytes.slice()
  const headerBytes = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true)
  const text = (b: Uint8Array) => new TextDecoder().decode(b)
  const header: Header = JSON.parse(text(bytes.subarray(4, 4 + headerBytes)))
  let at = 4 + headerBytes
  const part = (name: string) => bytes.subarray(at, (at += header.parts[name] ?? 0))

  const regions = text(part("regions")).split("\n")
  const [counts, rows, columns] = [part("counts"), part("rows"), part("columns")].map((stream) => {
    let i = 0
    return () => {
      let value = 0
      for (let shift = 1; ; shift *= 128) {
        const b = stream[i++]
        value += (b & 127) * shift
        if (b < 128) return value
      }
    }
  })
  const lengths = part("lengths")
  const regionLengths = part("regionLengths")
  // Where each region's discs start.
  const starts = new Uint32Array(regions.length + 1)
  for (let r = 0; r < regions.length; r++) starts[r + 1] = starts[r] + counts()
  const discRow = new Uint16Array(lengths.length)
  const discColumn = new Uint16Array(lengths.length)
  for (let r = 0; r < regions.length; r++)
    for (let i = starts[r], row = 0, column = 0; i < starts[r + 1]; i++) {
      row += rows()
      const change = columns()
      column += change % 2 ? -(change + 1) / 2 : change / 2
      discRow[i] = row
      discColumn[i] = column
    }
  const weigh = header.model && openModel(part("model").slice(), header.model, regions)
  if (!header.model) part("model")

  const sizes = part("sizes")
  at = (at + 3) & ~3
  let block = 0
  const sections = header.sections.map(({ blocks, sure, words, shared }) => {
    const from = new Uint32Array(blocks + 1)
    for (let b = 0; b < blocks; b++) from[b + 1] = from[b] + sizes[block++]
    const x = new Uint32Array(bytes.buffer, bytes.byteOffset + at, words)
    at += 4 * words
    return { blocks, sure, from, x, shared }
  })

  function look(name: string): Found | null {
    const [h1, h2] = hash(name)
    search: for (const { blocks, sure, from, x, shared } of sections) {
      if (!blocks) continue
      const b0 = blockOf(h1, blocks)
      const [start, end] = [from[b0], from[b0 + 1]]
      let [a, b, c, d] = [h1 | 0, h2 | 0, 0x9e3779b9 | 0, 1]
      for (let i = 0; i < 8; i++) {
        const t = (a + b + d++) | 0
        a = b ^ (b >>> 9)
        b = (c + (c << 3)) | 0
        c = (((c << 21) | (c >>> 11)) + t) | 0
      }
      const bit = () => {
        let sum = 0
        for (let i = start; i < end; i++) {
          const t = (a + b + d++) | 0
          a = b ^ (b >>> 9)
          b = (c + (c << 3)) | 0
          c = (((c << 21) | (c >>> 11)) + t) | 0
          sum ^= t & x[i]
        }
        sum ^= sum >>> 16
        sum ^= sum >>> 8
        sum ^= sum >>> 4
        return (0x6996 >>> (sum & 15)) & 1
      }
      const isShared = shared !== undefined && bit() === 1
      const zeros = header.check + (isShared ? SHARED_EXTRA : 0)
      for (let i = shared === undefined ? 0 : 1; i < zeros; i++) if (bit()) continue search
      const region = decode(weigh ? codeLengths(weigh(name)) : regionLengths, bit)
      const disc = starts[region] + decode(lengths.subarray(starts[region], starts[region + 1]), bit)
      if (disc >= starts[region + 1]) continue
      const code = regions[region]
      return {
        lat: rowLat(discRow[disc], header.step),
        lng: ((discColumn[disc] + 0.5) * 360) / columnsIn(discRow[disc], header.step) - 180,
        region: code,
        country: countryOf(code),
        sure: isShared ? shared : sure,
      }
    }
    return null
  }

  return {
    names: header.names,
    find(name) {
      if (header.same) name = same(name)
      let hit = look(name)
      if (!hit) for (const form of forms(name)) if ((hit = look(form))) break
      return hit
    },
  }
}
