export type Clue = {
  /** Settles which of several places with one name is meant: the closer, the likelier. */
  near?: { lat: number; lng: number }
  /** Two letters. `geocode` and `candidates` then only answer with places in that country, and `places` prefers them. */
  country?: string
}

/** The best answer for a name, an address, a postcode or a typed position, or null. */
export function geocode(text: string, clue?: Clue): Promise<Place | null>

/** Everything the text could mean, best first. `limit` is 5. The first one is what `geocode` gives. */
export function candidates(text: string, options?: Clue & { limit?: number }): Promise<Place[]>

/** Every town, region and country in a longer text, in order. `text.slice(start, end)` is how it's written there. */
export function places(text: string, clue?: Clue): Promise<(Place & { start: number; end: number; text: string })[]>
