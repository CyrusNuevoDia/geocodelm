import { fold } from "../../table/src/text.ts"

/**
 * The one place to add another source of places that nothing else in the package knows, such as the small villages of forward/places.
 *
 * A source takes a folded name and says where it is, and how sure it is of that, from 0 to 1. Its places have no number in our list, so
 * they can't go through the encoder and the judge. Instead index.ts asks each source, in order, about searches that the judge isn't
 * sure of. To add one: put its file in dist/ from build.ts, say here how to open it, and push it to `sources` in index.ts.
 */
export type Found = { lat: number; lng: number; region: string; country: string; sure: number }
export type Source = (foldedName: string) => Found | null

/** The judge's confidence below which other sources are asked. Asking sooner finds hardly more and replaces a few right answers (forward/final/NOTES.md). */
export const DOUBT = 0.1
/** Their answers count this much. `sure` only holds for text that names a settlement, and not everything does. */
export const TRUST = 0.5

const LANGUAGES = ["en", "fr", "de", "es", "it", "pt", "nl", "pl"]

/**
 * What a source says about a search: about all of it, or about the part before the first comma if the rest only says which country or
 * region that's in. index.ts doesn't ask about searches with an everyday word in them, because among millions of villages there's one for
 * most words.
 */
export function ask(source: Source, text: string, regionName: (code: string) => string | undefined) {
  const [name, ...rest] = text.split(/[,;(]/).map((part) => part.replace(/\)/g, "").trim()).filter(Boolean)
  const found = name && /\p{L}{2}/u.test(name) ? source(fold(name)) : null
  if (!found) return null
  const areas = new Set([found.country, found.region, regionName(found.region) ?? "", ...LANGUAGES.map((l) => new Intl.DisplayNames(l, { type: "region" }).of(found.country)!)].map((area) => fold(area)))
  return rest.every((part) => areas.has(fold(part))) ? { ...found, name } : null
}
