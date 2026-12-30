/** What a country's rules may say. Everything in Reading is plain data: it is stored in the pack, so a pack needs no code of its own. */
export type Reading = {
  /** Letter pairs, "from" then "to", for both names and searches: "國国縣县". One character each. */
  letters?: string
  /** Patterns for both names and searches, applied in order after folding. */
  both?: Rewrite[]
  /** Patterns for searches only, for instance an abbreviation: ["\\bmt\\b", "mount"]. */
  search?: Rewrite[]
  /** Words that say what a thing is: "city", "shi", "gmina". A name matches with or without them, at either end. */
  generic?: string[]
  /** The same for scripts without spaces: endings such as "省", "市", "区", "郡". Longer ones are fine. */
  tails?: string[]
  /** Words that make their neighbours a street: before it ("rue de Paris") or after it ("Paris Street"). */
  streets?: { before?: string[]; after?: string[] }
  /** Words that say nothing about the place: "po", "box", "apt", "near". */
  noise?: string[]
}

/** A regular expression (flags "gu") and its replacement, on folded text: lower case, no accents, single spaces, commas kept as ",". */
export type Rewrite = [pattern: string, replacement: string]

/** One record of the source data. The builder's functions get these and may change them. */
export type Source = {
  /** GeoNames id. 0 for records from the postcode file. */
  id: number
  kind: "country" | "area" | "town" | "postcode"
  /** 1 to 4 for areas, 0 for the rest. */
  level: number
  /** GeoNames feature code such as "PPLA2", or the postcode itself. */
  code: string
  /** The name shown in answers. */
  name: string
  /** Stored for certain, after `name`: the one in the country's own script, and whatever a rule adds. */
  names: string[]
  /** Stored as far as there's room, the first ones first. */
  others: string[]
  lat: number
  lng: number
  /** GeoNames' admin1 to admin4 codes. */
  codes: string[]
  population: number
}

export type Rules = Reading & {
  /** Called for every record while building. Change it (push to `names` or `others`), or return false to leave it out. */
  change?(place: Source): void | boolean
  /** Records to add, for instance from another file on the volume. */
  extra?(): Source[]
}

/** What `models/countries/rules/<region>/index.ts` exports as `rules`, by ISO country code. */
export type RulesByCountry = Record<string, Rules>
