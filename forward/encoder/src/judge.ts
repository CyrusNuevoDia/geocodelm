import { FEATURES } from "./evidence.ts"

/** Numbers per candidate: nine from the model, the memory and its population, then the spelling evidence. */
export const JUDGED = FEATURES + 9
export type Judge = { up: number[][]; bias: number[]; down: number[]; skip: number[]; none: number }

/** A small network, fitted by train/judge.py, that turns what is known about each candidate into one score. `none` is what an answer has to beat. */
export function judge({ up, bias, down, skip, none }: Judge, rows: number[][]) {
  const scores = rows.map((row) => {
    let score = 0
    for (let i = 0; i < row.length; i++) score += row[i] * skip[i]
    for (let h = 0; h < up.length; h++) {
      let sum = bias[h]
      for (let i = 0; i < row.length; i++) sum += row[i] * up[h][i]
      if (sum > 0) score += sum * down[h]
    }
    return score
  })
  return { scores, none }
}
