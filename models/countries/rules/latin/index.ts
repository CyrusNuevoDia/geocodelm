// Mexico, Central and South America, the Caribbean, Spain and Portugal. See models/countries/engine/NOTES.md for how the builder uses this.
import { fold } from "../../engine/fold.ts"
import type { Rewrite, Rules, RulesByCountry, Source } from "../../engine/rules.ts"
import { DUTCH, ENGLISH, FRENCH, OWN, PORTUGUESE } from "./countries.ts"
import { ALSO } from "./names.ts"
import { openSeats } from "./seats.ts"
import { bare, tidy } from "./tidy.ts"
import { COUNTRY_NAMES, REGIONS, SPANISH_PROVINCES } from "./regions.ts"
import { BARE_STREETS, CAPITALS, HOUSES, GENERIC_EN, GENERIC_ES, GENERIC_FR, GENERIC_PT, NOISE, SEARCH_EN, SEARCH_ES, SEARCH_FR, SEARCH_PT, SHORT_ES, SHORT_PT, STREETS } from "./words.ts"

const squash = (text: string) => fold(text).replace(/[ ,]/g, "")

const provinces = new Map(SPANISH_PROVINCES.trim().split(/\|\s*/).map((line) => { const [code, digits, ...names] = line.trim().split(" "); return [code, { digits, names }] as const }))

/** Adds the names that the place doesn't have yet, whatever their accents and spaces. */
function also(place: Source, names: string[], certain = true) {
  const known = new Set([place.name, ...place.names].map(squash))
  for (const n of names) {
    if (!n || known.has(squash(n))) continue
    known.add(squash(n))
    ;(certain ? place.names : place.others).push(n)
  }
}

const LATIN = /^[\p{Script=Latin}\p{M}\s\d.,'’()/-]+$/u

/** Names of regions as they're shown, where GeoNames has the long official one. */
const SHOWN: Record<string, string> = { "Veracruz-Llave": "Veracruz", "Coahuila de Zaragoza": "Coahuila", "Michoacán de Ocampo": "Michoacán", "Querétaro de Arteaga": "Querétaro", "Comunitat Autònoma de les Illes Balears": "Illes Balears", "Libertador General Bernardo O’Higgins": "O’Higgins", "Capital de Bogotá": "Bogotá", "Providencia y Santa Catalina, Departamento de Archipiélago de San Andrés": "San Andrés y Providencia" }

/** Countries whose settlements don't all fit. A neighbourhood that only the postcode file knows is left out there if its town is close: the town's own point is as good. */
const FULL = new Set(["MX"])

function changes(country: string): Pick<Rules, "change" | "extra"> {
  let seats: ReturnType<typeof openSeats> | undefined
  const known = () => (seats ??= openSeats(country))
  const change = (place: Source): boolean | void => {
    // A district of a city is one place, not an area that every town of its name has to compete with: `sections` has it as a point.
    if (place.kind === "area" && (/H$/.test(place.code) || place.level === 4)) return false
    // Numbers among the other names are the statistical office's, and Spain's look like postcodes.
    place.others = place.others.filter((n) => LATIN.test(n) && /\p{L}/u.test(n) && !/^(?:d[aeo]s?|del|l[ao]s?|el|[aoey])$/i.test(n))
    if (place.kind === "country") {
      also(place, (COUNTRY_NAMES[country] ?? "").split(" "))
      // "Ciudad de Guatemala", "Panamá": where the country is called like its capital, that's what people mean.
      const { capital } = known()
      if (capital && [place.name, ...place.names, ...place.others].some((n) => capital.names.has(squash(n)))) [place.lat, place.lng] = [capital.lat, capital.lng]
      return
    }
    if (place.kind === "postcode") {
      const seat = known().codeSeats.get(place.code.toLowerCase().replace(/[^a-z0-9]/g, ""))
      if (seat) [place.lat, place.lng] = [seat.lat, seat.lng]
      return
    }
    if (place.code === "POST") {
      if (/^(?:dpto\b.*|el|la|los|las|a|o|as|os)$/i.test(place.name)) return false
      if (!known().inRegion(place)) return false
      if (FULL.has(country) ? known().nearTown(place, 10) : known().hasTown(place)) return false
    }
    tidy(place)
    if (place.kind === "town") {
      place.population = known().weight.get(place.id) ?? place.population
      const alias = known().alias.get(place.id)
      if (alias) also(place, [alias])
      // Nobody looks for Isabel Segunda: the island and its municipality are Vieques.
      if (alias && country === "PR") [place.name, place.names] = [alias, [place.name, ...place.names.filter((n) => n !== alias)]]
      // A part of a city is meant more often than a hamlet of its name.
      if (/^(?:PPLX|POST)$/.test(place.code) && place.population < 100 && known().inCity(place)) place.population = 100
      // "Figueira da", as somebody types it and as Portugal's address register cuts it.
      const cut = /^(\S.* (?:da|do|de|das|dos|del)) \S+$/i.exec(place.name)
      if (cut && place.population >= 5000) also(place, [cut[1]])
      if (place.population > 1000 || /^PPL[AC]/.test(place.code)) also(place, ALSO.get(`${country}|${place.name}`) ?? [])
      // Of the places without a population, those that get mail go in first.
      if (FULL.has(country) && !place.population && !/^PPL[AC]|POST/.test(place.code)) {
        const km = known().postedWithin(place)
        if (km < 30) place.population = km < 12 ? 1 : 0.5
      }
      return
    }
    const full = place.name
    place.name = SHOWN[bare(full)] ?? bare(full)
    place.others = [...new Set([...(place.name === full ? [] : [full]), ...place.others].map(bare))].filter((n) => n !== place.name)
    if (place.level === 1) {
      // Too common inside other names: "Carmo de Minas", "Rio Claro".
      place.others = place.others.filter((n) => !/^(?:Minas|Rio|Río|Bahía|Baja|Santa|San)$/.test(n))
      const region = REGIONS[country]?.[place.codes[0]]
      if (region) also(place, [...region.names, ...region.codes])
      also(place, [place.name.replace(/^(?:La|Los|El) (?=\S{5})/, "")])
    } else if (!known().hasLarger(place.name)) also(place, ALSO.get(`${country}|${place.name}`) ?? [])
    if (country === "ES" && place.level === 2) also(place, [place.codes[1], ...(provinces.get(place.codes[1])?.names ?? [])])
    // GeoNames puts an area in its middle, which can be 100 km of forest from the town that people mean.
    const found = known().seatOf(place, [place.name, ...place.others])
    if (place.level > 1 || !place.population) place.population = known().inhabitants(place)
    if (!found || (place.level === 1 && !(found.named && /^PPL[AC]/.test(found.town.code)))) return
    place.lat = found.town.lat
    place.lng = found.town.lng
  }
  return { change, extra: () => known().sections }
}

const common = { noise: NOISE }
const spanish: Rules = { ...common, both: SHORT_ES, search: [...SEARCH_ES, ...HOUSES], generic: GENERIC_ES, streets: { before: STREETS.es } }
const portuguese: Rules = { ...common, both: SHORT_PT, search: [...SEARCH_PT, ...HOUSES], generic: GENERIC_PT, streets: { before: STREETS.pt } }
const english: Rules = { ...common, search: SEARCH_EN, generic: GENERIC_EN, streets: STREETS.en }
const french: Rules = { ...common, search: SEARCH_FR, generic: GENERIC_FR, streets: { before: STREETS.fr } }
const dutch: Rules = { ...english, streets: { before: [], after: [...STREETS.nl.after, ...STREETS.en.after] } }

/** Letters behind and in front of a code: Argentina's long postcodes hold the old four digits ("C1425DKA"), and Brazil's are often written without the dash. */
const CODES: Record<string, Rewrite[]> = {
  AR: [["\\b[a-z](\\d{4})(?:[a-z]{3})?\\b", "$1"]],
  ES: [["\\be (\\d{5})\\b", "$1"]],
  PT: [["\\bp (\\d{4})\\b", "$1"]],
}

const written = (country: string) => (PORTUGUESE.has(country) ? portuguese : ENGLISH.has(country) ? english : FRENCH.has(country) ? french : DUTCH.has(country) ? dutch : spanish)

export const rules: RulesByCountry = Object.fromEntries(OWN.map((country) => {
  const base = written(country)
  // "Mza" is Mendoza there, and a block of houses elsewhere.
  const noise = country === "AR" ? NOISE.filter((w) => w !== "mza") : NOISE
  return [country, { ...base, noise, search: [...(CODES[country] ?? []), ...(base.search ?? []), ...(BARE_STREETS[country] ?? []), ...CAPITALS], ...changes(country) }]
}))
