import { dubai, keyNumber } from "./keys.ts"

export type Point = [lat: number, lng: number]
/** `exact` when this very code is in the file, and false when only its neighbours are. */
export type Look = { at: Point; exact: boolean }
type Table = { numbers: Uint32Array; firsts: Uint32Array; rows: Int16Array; columns: Int16Array }
const FIELDS = 14

export const decode = { dubai: (key: string): Look | undefined => { const at = dubai(key); return at && { at, exact: true } } }

/** Reads only the directory. A country's codes are unpacked the first time somebody asks for one. */
export function openIndex(file: ArrayBuffer) {
  const bytes = new Uint8Array(file)
  const [count] = new Uint32Array(file, 0, 1)
  const head = new Uint32Array(file, 8, count * FIELDS)
  const heads = new Map<string, { kept: number; exact: boolean; step: number; across: number; population: number; codes: number; runs: number; last: number; from: number[] }>()
  let at = 8 + count * FIELDS * 4
  for (let i = 0; i < count; i++) {
    const [a, b, kept, exact, step, across, population, codes, runs, last] = head.subarray(i * FIELDS)
    heads.set(String.fromCharCode(a, b), { kept, exact: !!exact, step: step / 1000, across: across / 1000, population, codes, runs, last, from: [] })
  }
  for (let stream = 0; stream < 4; stream++) {
    let i = 0
    for (const h of heads.values()) { h.from.push(at); at += head[i++ * FIELDS + 10 + stream] }
  }
  /** Reads `count` numbers of seven bits a byte into a list. Most take one byte. */
  function numbersFrom(at: number, count: number) {
    const list = new Uint32Array(count)
    for (let i = 0; i < count; i++) {
      let byte = bytes[at++], n = byte & 127
      for (let scale = 128; byte > 127; scale *= 128) { byte = bytes[at++]; n += (byte & 127) * scale }
      list[i] = n
    }
    return list
  }
  const tables = new Map<string, Table>()
  function unpack(country: string): Table {
    const { codes, runs, exact, from } = heads.get(country)!
    const [numbers, lengths, down, right] = [numbersFrom(from[0], codes), numbersFrom(from[1], exact ? runs : 0), numbersFrom(from[2], runs), numbersFrom(from[3], runs)]
    const table = { numbers, firsts: new Uint32Array(runs), rows: new Int16Array(runs), columns: new Int16Array(runs) }
    // Codes are written as the distance to the next, less one, and points as steps with their sign in the last bit.
    for (let i = 1; i < codes; i++) numbers[i] += numbers[i - 1] + 1
    for (let i = 0, first = 0; i < runs; i++) {
      const back = i > 1 && !down[i] && !right[i] ? i - 2 : i - 1
      table.rows[i] = (i ? table.rows[back] : 0) + ((down[i] >> 1) ^ -(down[i] & 1))
      table.columns[i] = (i ? table.columns[back] : 0) + ((right[i] >> 1) ^ -(right[i] & 1))
      table.firsts[i] = first
      first += exact ? lengths[i] + 1 : 1
    }
    tables.set(country, table)
    return table
  }
  /** The last place in a sorted list that isn't past `n`, or -1. */
  function before(list: Uint32Array, n: number) {
    let low = 0, high = list.length
    while (low < high) { const middle = (low + high) >> 1; if (list[middle] <= n) low = middle + 1; else high = middle }
    return low - 1
  }
  return {
    countries: [...heads.keys()],
    population: (country: string) => heads.get(country)?.population ?? 0,
    /** How many characters of a code the file keeps. */
    kept: (country: string) => heads.get(country)?.kept ?? 0,
    /** Whether the file says which codes exist, not just where they'd be. */
    exact: (country: string) => !!heads.get(country)?.exact,
    look(country: string, key: string): Look | undefined {
      const h = heads.get(country)
      if (!h) return
      const { numbers, firsts, rows, columns } = tables.get(country) ?? unpack(country)
      const number = keyNumber(key.slice(0, h.kept))
      const i = before(numbers, number)
      if (i < 0 || (!h.exact && number > h.last)) return
      const run = before(firsts, i)
      // Santa Claus has two codes at the pole, which the grid would push past it.
      return { at: [Math.max(-90, Math.min(90, rows[run] * h.step)), columns[run] * h.across], exact: h.exact && numbers[i] === number }
    },
    /** Whether the codes on both sides of one that isn't in the file share all but its last `loose` characters. */
    supported(country: string, key: string, loose: number) {
      const h = heads.get(country)!
      const { numbers } = tables.get(country) ?? unpack(country)
      const number = keyNumber(key.slice(0, h.kept)), scale = 10 ** loose
      const i = before(numbers, number)
      return [numbers[i], numbers[i + 1]].some((n) => n !== undefined && Math.floor(n / scale) === Math.floor(number / scale))
    },
  }
}
export type Index = ReturnType<typeof openIndex>
