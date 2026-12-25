import { type Holder, type Names, readNames, standing, type Town } from "./names.ts"
import { ALONE, ASKED, TOGETHER } from "./made/weights.ts"
import { judge, pick, propose } from "./spans.ts"

export type Clue = { near?: { lat: number; lng: number }; country?: string }
export type Answer = Town & { kind: "town"; confidence: number }
type Area = { kind: "region" | "country"; name: string; region: string | null; country: string; lat: number; lng: number; confidence: number; town?: string }
export type Found = (Answer | Area) & { start: number; end: number; text: string }
type Package = { forward(text: string): (Town & { confidence: number }) | null; names?: Names }
/** extras/areas, or anything else that knows countries and regions by name. */
type Areas = { find(text: string): Area | null }

/** All of these are in doublings of population. What each doubling of the distance costs, counted from this many km. A city that people know from
 * far away, from 260,000 up to 2 million, counts for more, so that Paris is in France again some way out of Paris, Texas. */
const FARTHER = 3
const BESIDE = 10
const FAME = 4.5
/** What a country asked for is worth inside a longer text. */
const IN_COUNTRY = 6
/** Two places this close, in km, are one answer. */
const SAME = 25
/** The least confidence that an area needs. */
const SURE = 0.9
/** The least a span has to score. Higher finds fewer places and gets fewer wrong (NOTES.md). */
const LEAST = -0.5
const RADIANS = Math.PI / 180

export function kilometres(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const h = Math.sin(((b.lat - a.lat) * RADIANS) / 2) ** 2 + Math.cos(a.lat * RADIANS) * Math.cos(b.lat * RADIANS) * Math.sin(((b.lng - a.lng) * RADIANS) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)))
}

/** `forward` is an open forward package. `files` maps the names in its dist/ to their bytes, and isn't needed if it has `names` itself. With `areas`,
 * places() finds countries and regions too. */
export function create(forward: Package, files?: Record<string, ArrayBuffer>, areas?: Areas) {
  let made = forward.names
  /** Made on first use, because it takes longer than a Worker should spend starting. */
  const names = () => {
    if (!made && files) [made, files] = [readNames(files), undefined]
    if (!made) throw new Error("candidates() and places() need the package's names or its files")
    return made
  }
  const answer = ({ name, region, country, lat, lng }: Town, confidence: number): Answer => ({ kind: "town", name, region, country, lat, lng, confidence })

  function weight(holder: Holder, { near }: Clue) {
    const size = standing(holder)
    return near ? size + FAME * Math.min(3, Math.max(0, holder.size - 18)) - FARTHER * Math.log2(BESIDE + kilometres(near, names().town(holder.id))) : size
  }

  /** Who bears this name, best first. "Springfield, Illinois" narrows it down as `country` does. */
  function holders(text: string, clue: Clue) {
    let all = names().find(text)
    for (let at = text.lastIndexOf(","); !all.length && at > 0; at = text.lastIndexOf(",", at - 1)) {
      const area = names().area(text.slice(at + 1).trim())
      if (area) all = names().find(text.slice(0, at)).filter((h) => names().inside(h.id, area))
    }
    const ranked = all.map((h) => ({ town: names().town(h.id), weight: weight(h, clue) })).filter((h) => !clue.country || h.town.country === clue.country)
    return ranked.sort((a, b) => b.weight - a.weight)
  }

  function candidates(text: string, { near, country, limit = 5 }: Clue & { limit?: number } = {}): Answer[] {
    country = country?.toUpperCase()
    const ranked = holders(text, { near, country })
    const most = ranked[0]?.weight
    const all = ranked.reduce((sum, r) => sum + 2 ** (r.weight - most), 0)
    const list = ranked.map((r) => answer(r.town, 2 ** (r.weight - most) / all))
    // The package also knows misspellings and names that aren't on record as such. Without a clue, its answer goes first.
    if (!list.length || (!near && !country)) {
      const own = forward.forward(text)
      const fits = own && (!country || own.country === country) ? own : country && !list.length ? within(text, country) : null
      if (fits) list.unshift(answer(fits, fits.confidence))
    }
    const kept: Answer[] = []
    for (const a of list) if (kept.length < limit && kept.every((k) => kilometres(k, a) > SAME)) kept.push(a)
    return kept
  }
  /** Asks again with the country spelled out. */
  function within(text: string, country: string) {
    const found = forward.forward(`${text}, ${new Intl.DisplayNames("en", { type: "region" }).of(country)}`)
    return found?.country === country ? found : null
  }

  return {
    /** The best answer, or null. The clue settles whose name it is: only places in `country` count, and `near` weighs distance against size. */
    forward(text: string, clue: Clue = {}): Answer | null {
      if (clue.near || clue.country) return candidates(text, { ...clue, limit: 1 })[0] ?? null
      const found = forward.forward(text)
      return found && answer(found, found.confidence)
    },
    /** Everyone it could be, best first. */
    candidates,
    /** Every place in a longer text, in order. */
    places(text: string, clue: Clue = {}): Found[] {
      const country = clue.country?.toUpperCase()
      const weigh = (all: Holder[]) => {
        if (all.length < 2) return all
        const weights = new Map(all.map((h) => [h, weight(h, clue) + (country && names().town(h.id).country === country ? IN_COUNTRY : 0)]))
        return all.toSorted((a, b) => weights.get(b)! - weights.get(a)!)
      }
      const { spans, areas: stretches } = propose(text, names(), weigh)
      const scores = judge(text, spans, { alone: ALONE, together: TOGETHER, asked: ASKED }, (stretch) => forward.forward(stretch))
      const found: Found[] = pick(spans, scores, LEAST).map((i) => {
        const { start, end, town } = spans[i]
        return { ...answer(town!, 1 / (1 + Math.exp(-scores[i]))), start, end, text: text.slice(start, end) }
      })
      if (!areas) return found
      const some = found.length > 0
      for (const { start, end, sure, countries } of stretches.sort((a, b) => b.end - b.start - (a.end - a.start))) {
        if ((!sure && !some) || found.some((f) => f.start < end && f.end > start)) continue
        const area = areas.find(text.slice(start, end))
        if (area && countries.has(area.country) && area.confidence >= SURE && area.town !== "usual" && area.town !== "elsewhere") found.push({ ...area, start, end, text: text.slice(start, end) })
      }
      return found.sort((a, b) => a.start - b.start)
    },
  }
}
