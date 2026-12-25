import type { AreaAnswer } from "../../areas/src/index.ts"
import { likeness } from "../../areas/src/index.ts"
import { fold } from "../../areas/src/sound.ts"
import { AREA, MARGIN } from "./weights.ts"

export type Clue = { near?: { lat: number; lng: number }; country?: string }
type Town = { name: string; region?: string | null; country: string | null; confidence: number }

/** A town the package has by exactly that name gets 0.9999 and up, so the range has to reach further there. */
function odds(p: number) {
  const inside = Math.min(1 - 1e-6, Math.max(1e-3, p))
  return Math.log(inside / (1 - inside))
}

/** What the choice between a town and an area goes by. fit/fit.py learns a weight for each of these and for each pair of them. */
export function facts(text: string, { near, country }: Clue, area: AreaAnswer, town: Town | null) {
  const head = text.split(/[,،，]/)[0]
  const said = fold(head)
  const [townName, areaName] = [town ? fold(town.name) : "", fold(area.name)]
  return [
    town ? odds(town.confidence) / 7 : -1,
    town ? Math.max(0, odds(town.confidence) - 5) / 7 : 0,
    +!town,
    +(townName === said),
    town ? likeness(head, town.name) : 0,
    +townName.startsWith(`${said} `),
    +(town?.country === area.country),
    +(!!town?.region && fold(town.region) === areaName),
    +(areaName === said),
    likeness(head, area.name),
    +(area.town === "usual"),
    +(area.town === "elsewhere"),
    +(area.town === "other"),
    +(area.kind === "country"),
    odds(area.confidence) / 4,
    +(head.length < text.length),
    Math.log2(1 + [...said].length) / 4,
    +/[^\u0000-\u024f]/.test(said),
    +!!country,
    +!!near,
  ]
}
export const pairs = (x: number[]) => [1, ...x, ...x.flatMap((a, i) => x.slice(i + 1).map((b) => a * b))]
const dot = (weights: readonly number[], x: number[]) => weights.reduce((sum, w, i) => sum + w * x[i], 0)

/** How likely the area is what was meant, and whether that's enough to put it before the town. */
export function weigh(text: string, clue: Clue, area: AreaAnswer, town: Town | null) {
  const x = pairs(facts(text, clue, area, town))
  const [asArea, asTown] = [Math.exp(dot(AREA.area, x)), Math.exp(dot(AREA.town, x))]
  return { chance: asArea / (asArea + asTown + 1), wins: !town || asArea > MARGIN * asTown }
}
