// The 95% ranges and paired comparisons that every scorer here prints.
import { random } from "./noise.ts"

export const percent = (share: number) => +(100 * share).toFixed(1)
const range = (low: number, high: number) => `${percent(low).toFixed(1)} to ${percent(high).toFixed(1)}`

/** 95% range of a plain share, by Wilson's method. */
export function wilson(right: number, total: number): string {
  if (!total) return "-"
  const [z, p] = [1.96, right / total]
  const middle = p + z ** 2 / (2 * total)
  const reach = z * Math.sqrt((p * (1 - p)) / total + z ** 2 / (4 * total ** 2))
  const scale = 1 + z ** 2 / total
  return range(Math.max(0, (middle - reach) / scale), Math.min(1, (middle + reach) / scale))
}

/** `value` counts towards the mean of its group. Rows with the same `item` are one draw, so they're resampled together. */
export type Scored = { group: string; item: string; value: number; weight?: number }

/** The mean over groups of each group's weighted mean. */
export function meanOfGroups(rows: Scored[]): number {
  const sums = new Map<string, [number, number]>()
  for (const { group, value, weight = 1 } of rows) {
    const sum = sums.get(group) ?? sums.set(group, [0, 0]).get(group)!
    sum[0] += value * weight
    sum[1] += weight
  }
  return [...sums.values()].reduce((total, [sum, weight]) => total + sum / weight, 0) / sums.size
}

// How often a row turns up in a sample drawn with replacement: chance of 0, of 0 or 1, and so on (Poisson with mean 1).
const TIMES = [0.36788, 0.73576, 0.9197, 0.98101, 0.99634, 0.99941, 0.99992]

/** 95% range of meanOfGroups, from 1,000 samples of the rows. Seeded, so it's the same every time. */
export function bootstrap(rows: Scored[]): string {
  const number = (keys: string[]) => {
    const ids = new Map<string, number>()
    return { of: Int32Array.from(keys, (key) => ids.get(key) ?? ids.set(key, ids.size).get(key)!), count: ids.size }
  }
  const [groups, items] = [number(rows.map((r) => r.group)), number(rows.map((r) => r.item))]
  const value = Float64Array.from(rows, (r) => r.value)
  const weight = Float64Array.from(rows, (r) => r.weight ?? 1)
  const next = random("geocodelm:bootstrap")
  const times = new Uint8Array(items.count)
  const means: number[] = []
  for (let round = 0; round < 1000; round++) {
    for (let i = 0; i < times.length; i++) {
      const draw = next()
      let n = 0
      while (n < TIMES.length && draw > TIMES[n]) n++
      times[i] = n
    }
    const [sum, total] = [new Float64Array(groups.count), new Float64Array(groups.count)]
    for (let i = 0; i < rows.length; i++) {
      const w = weight[i] * times[items.of[i]]
      sum[groups.of[i]] += w * value[i]
      total[groups.of[i]] += w
    }
    const drawn = Array.from(sum, (s, g) => s / total[g]).filter((mean) => !Number.isNaN(mean))
    means.push(drawn.reduce((a, b) => a + b) / drawn.length)
  }
  means.sort((a, b) => a - b)
  return range(means[24], means[974])
}

/** Two-sided exact p-value for "both are equally good", from the rows that only one of them gets right (McNemar). */
export function exact(onlyA: number, onlyB: number): number {
  const n = onlyA + onlyB
  if (!n) return 1
  let term = -n * Math.LN2 // log of C(n, i) / 2^n
  let sum = 0
  for (let i = 0; i <= Math.min(onlyA, onlyB); i++) {
    sum += Math.exp(term)
    term += Math.log((n - i) / (i + 1))
  }
  return Math.min(1, 2 * sum)
}

export type Pair = { kind: string; item: string; first: boolean; second: boolean }

/** Two packages on the same rows. A row that was drawn twice counts once. */
export function printPairs(pairs: Pair[], names: [string, string], withTotal = true) {
  const rows = [...new Map(pairs.map((r) => [`${r.kind}|${r.item}`, r])).values()]
  const line = (of: Pair[]) => {
    const onlyFirst = of.filter((r) => r.first && !r.second).length
    const onlySecond = of.filter((r) => r.second && !r.first).length
    const p = exact(onlyFirst, onlySecond)
    return { rows: of.length, "only first right": onlyFirst, "only second right": onlySecond, "p (exact, two-sided)": p < 1e-300 ? "under 1e-300" : p < 0.0001 ? p.toExponential(1) : +p.toFixed(4) }
  }
  console.log(`paired: first is ${names[0]}, second is ${names[1]}`)
  const kinds = [...new Set(rows.map((r) => r.kind))]
  console.table({ ...Object.fromEntries(kinds.map((kind) => [kind, line(rows.filter((r) => r.kind === kind))])), ...(withTotal && { all: line(rows) }) })
}
