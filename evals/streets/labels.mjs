import { plain, streetKey } from "./names.mjs"

const direction = /^(?:north|south|east|west|northeast|northwest|southeast|southwest|[ns][ew]?|[ew])$/
const spanish = new Map(
  Object.entries({
    calle: "calle",
    carrer: "calle",
    avinguda: "avenida",
    avenida: "avenida",
    placa: "plaza",
    passeig: "paseo",
    cami: "camino",
  }),
)
const frenchTypes = new Set([
  "rue",
  "route",
  "chemin",
  "avenue",
  "av",
  "boulevard",
  "bd",
  "impasse",
  "imp",
  "allee",
  "all",
  "place",
  "pl",
  "rte",
  "ch",
  "sentier",
  "sente",
  "clos",
  "cours",
  "square",
  "passage",
  "quai",
  "esplanade",
  "promenade",
  "faubourg",
  "cite",
  "lotissement",
  "residence",
  "hameau",
  "lieu",
])

// These weaker spellings are only consulted after a full address lookup fails.
export function alternateStreets(cc, street) {
  const words = street.trim().split(/\s+/).map(plain).filter(Boolean)
  const [type, ...tail] = words,
    rest = tail.join("")
  const result = new Set()
  if (!type) return result
  const add = (...parts) => result.add(parts.join(""))
  const labels = street.split(/\s+[-–—/]\s+/)
  if (labels.length > 1) for (const label of labels) add(plain(label))
  switch (cc) {
    case "US":
    case "CA":
    case "AU":
    case "NZ": {
      // A register may abbreviate "Avenue" but retain "148th". Split the
      // ordinal before folding so its suffix survives the usual numeric fold.
      function variant(parts) {
        const text = parts.join(" ")
        add(...parts)
        add(streetKey(cc, text))
        const ordinal = text.replace(/\b(\d+)(st|nd|rd|th)\b/g, "$1 $2")
        if (ordinal !== text) add(streetKey(cc, ordinal))
      }
      variant(words)
      if (words.length >= 3) {
        if (direction.test(words.at(-1))) {
          add(...words.slice(0, -2), words.at(-1), words.at(-2))
          // Retain at least one direction. Removing a lone East or West
          // can resolve to the same street in a distant namesake town.
          if (direction.test(type)) {
            variant(words.slice(0, -1))
            variant(tail)
          }
        }
        if (type === "county" && tail[0] === "road") add("countyhighway", ...tail.slice(1))
      }
      break
    }
    case "MX":
      if (!/^(?:calle|avenida|av|callejon|privada|carretera|boulevard|bulevar|andador|prolongacion)$/.test(type)) {
        for (const prefix of ["calle", "privada", "avenida"]) add(prefix, ...words)
      } else {
        if (tail.length >= 3) {
          add(type, tail[0][0], ...tail.slice(1))
          add(type, tail[0], tail[1][0], ...tail.slice(2))
        }
        add(type, ...tail.filter((t) => t !== "de" && t !== "del"))
        if (type === "calle" && tail.length) {
          for (const alt of ["callejon", "privada", "avenida", "andador"]) add(alt, ...tail)
        }
      }
      break
    case "ES": {
      const road = spanish.get(type)
      if (road) {
        add(road, rest)
        if (/^(?:de|del|dels|la|las|el|les)$/.test(tail[0])) add(road, ...tail.slice(1))
      }
      break
    }
    case "PT":
    case "BR": {
      function portuguese(...name) {
        add(cc === "PT" ? streetKey(cc, [type, ...name].join(" ")) : type + name.join(""))
      }
      const bare = tail.filter((t) => !/^d[aeo]s?$/.test(t))
      if (bare.length) portuguese(...bare)
      if (type === "estrada" && tail[0] === "nacional") add("en", ...tail.slice(1))
      if (tail[0] === "doutor" && tail.length > 1) {
        portuguese("dr", ...tail.slice(1))
        portuguese(...tail.slice(1))
        portuguese(...bare.slice(1))
      }
      break
    }
    case "FR":
      if (type === "sentier") add("sente", rest)
      if (tail[0] === "de") add(type, "du", ...tail.slice(1))
      if (/^(?:du|de|des)$/.test(tail[0])) {
        add(type, ...tail.slice(1))
        if (/^(?:general|docteur|marechal|professeur)$/.test(tail[1])) add(type, ...tail.slice(2))
      }
      if (tail.length && (type === "rue" || type === "route" || type === "chemin")) {
        for (const alt of ["rue", "route", "chemin"]) if (alt !== type) add(alt, rest)
      } else if (words.length >= 2 && !frenchTypes.has(type)) {
        add("rue", ...words)
      }
      break
    case "IT":
      if (tail[0] === "privata") add(type, ...tail.slice(1))
      if (tail.length >= 3 && tail[0].length > 3 && tail.at(-1).length > 4) add(type, tail[0], tail.at(-1))
      if (tail.length && (type === "via" || type === "viale")) add(type === "via" ? "viale" : "via", rest)
      break
    case "LT":
      if (words.length >= 3) add(type[0], rest)
      break
    case "PL":
      if (words.length === 2 && rest.length >= 5) add(rest)
      break
  }
  result.delete("")
  result.delete(plain(street))
  result.delete(streetKey(cc, street))
  return result
}

export function* alternateCities(city) {
  const key = plain(city)
  if (key.length >= 5) {
    // Lithuanian village and town labels use the genitive before a settlement suffix.
    const gen = key.replace(
      /(?:is|ys|es|ai|as|us)$/,
      (e) => ({ is: "io", ys: "iu", es: "iu", ai: "u", as: "o", us: "aus" })[e],
    )
    if (gen !== key) yield ["LT", gen + "k", gen + "m", gen + "mstl"]
  }

  if (/^saint(e)?[- ]/i.test(city)) yield ["CH", plain(city.replace(/^saint/i, "st"))]
  yield ["US", key + "borough", key + "township", key + "city", key + "cdp"]
}
