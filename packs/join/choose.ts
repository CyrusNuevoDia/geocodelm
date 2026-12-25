// Which answer wins, and how sure it is. Pure, so that build/fit.ts can replay saved answers through it.
import type { Found } from "../engine/index.ts"
import type { Route } from "../router/src/index.ts"
import { NEAR, type Weights } from "./weights.ts"

/** What the package for the whole world says. */
export type World = { name: string; region?: string | null; country: string; lat: number; lng: number; confidence: number } | null
/** One country's answers, best first, and the chance the router gives the country. */
export type Asked = { country: string; probability: number; found: Found[] }
/** Signs that the text may name no place: how many of the router's bars let it through (0 to 1), its letters and digits, and a silent world package. */
export type Doubt = { passes: number; text: string; silent: boolean }
type Choice = Omit<Found, "kind" | "covered"> & { kind?: Found["kind"] }
export type Scored = { place: Choice; score: number; features: number[]; sure: number[] }

/** Open countries until the router's chances add up to this, three at most. */
export const ENOUGH = 0.8
const MOST = 3
const SAME = 25 // km

export function logit(p: number) {
  const inside = Math.max(0.001, Math.min(0.999, p))
  return Math.log(inside / (1 - inside))
}
const dot = (a: number[], b: number[]) => a.reduce((sum, x, i) => sum + x * (b[i] ?? 0), 0)

/** The countries to ask: the router's, those that the text names, and the one that the world package answers with. */
export function countriesFor(routes: Route[], world: World, enough = ENOUGH, most = MOST, named: Route[] = []): Route[] {
  const out: Route[] = [], sure = named.reduce((sum, n) => sum + n.probability, 0)
  // A text that names its country hardly needs the router.
  if (sure < enough) for (let i = 0, sum = 0; i < routes.length && i < most && (!i || sum < enough); i++) sum += (out.push(routes[i]), routes[i].probability)
  const chanceOf = (country: string) => routes.find((r) => r.country === country)?.probability ?? 0
  for (const { country, probability } of named) {
    const known = out.findIndex((r) => r.country === country)
    out.splice(known < 0 ? out.length : known, 1, { country, probability: Math.max(probability, chanceOf(country)) })
  }
  if (world && !out.some((r) => r.country === world.country)) out.push({ country: world.country, probability: Math.max(0.001, chanceOf(world.country) * (sure < enough ? 1 : 1 - sure)) })
  return out
}

/** Log odds of a pack's answers. The pack's order is better than its confidences, so none is surer than the one before it. */
export function odds(found: Found[]) {
  let least = Infinity
  return found.map((f) => (least = Math.min(least - 0.01, logit(f.confidence))))
}

type Point = { lat: number; lng: number }
/** What a place gains by lying near the caller's point. */
export const nearness = (place: Point, near?: Point) => (near ? NEAR.gain * Math.exp(-kilometres(place, near) / NEAR.km) : 0)

/** Every place found, best first. */
export function choose(asked: Asked[], world: World, doubt: Doubt, { rank, sure }: Weights, near?: Point): (Scored & { confidence: number })[] {
  const list: Scored[] = []
  const add = (place: Choice, probability: number, own: boolean, first: number, covered: number, sureness: number) => {
    const at = world && !own && kilometres(place, world) < SAME ? 1 : 0
    const agrees = world && world.country === place.country ? 1 : 0
    const w = world ? logit(world.confidence) : 0
    const features = [Math.log(Math.max(0.001, probability)), sureness, own ? 0 : covered, place.kind === "postcode" ? 1 : 0, place.kind === "area" ? 1 : 0, first, agrees, agrees * w, at, at * w, own ? 1 : 0, own ? w : 0]
    list.push({ place, score: dot(features, rank) + nearness(place, near), features, sure: [] })
  }
  for (const { probability, found } of asked) {
    const sureness = odds(found)
    found.forEach((f, i) => add(f, probability, false, i ? 0 : 1, f.covered, sureness[i]))
  }
  // The world package's own answer stands only where its country's pack has nothing there.
  if (world && !list.some((c) => kilometres(c.place, world) < SAME)) add(world, asked.find((a) => a.country === world.country)?.probability ?? 0, true, 0, 0, 0)
  list.sort((a, b) => b.score - a.score)
  const letters = (doubt.text.match(/\p{L}/gu) ?? []).length, digits = (doubt.text.match(/\p{Nd}/gu) ?? []).length
  const doubts = [doubt.passes, doubt.passes ? 0 : 1, doubt.silent ? 1 : 0, world ? logit(world.confidence) : 0, Math.min(1, letters / 20), digits ? 1 : 0, digits && !letters ? 1 : 0, /[\s,]/u.test(doubt.text.trim()) ? 0 : 1]
  const total = list.reduce((sum, c) => sum + Math.exp(c.score - list[0].score), 0)
  return list.map((c) => {
    // The chance among all candidates, counting those of the same place together.
    const same = list.reduce((sum, o) => sum + (o === c || kilometres(o.place, c.place) < SAME ? Math.exp(o.score - list[0].score) : 0), 0) / total
    c.sure = [1, logit(same), ...c.features, ...doubts]
    return { ...c, confidence: 1 / (1 + Math.exp(-dot(c.sure, sure))) }
  })
}

const RADIANS = Math.PI / 180
export function kilometres(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const h = Math.sin(((b.lat - a.lat) * RADIANS) / 2) ** 2 + Math.cos(a.lat * RADIANS) * Math.cos(b.lat * RADIANS) * Math.sin(((b.lng - a.lng) * RADIANS) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)))
}
