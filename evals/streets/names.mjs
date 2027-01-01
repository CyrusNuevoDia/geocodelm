// Normalizations for comparing address labels across sources. Keep non-Latin scripts
// and distinguish a range or fraction from a single concatenated number.
function clean(value) {
  return value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/ß/g, "ss")
    .replace(/œ/g, "oe")
    .replace(/ø/g, "o")
    .replace(/ł/g, "l")
    .replace(/đ/g, "d")
    .replace(/æ/g, "ae")
    .replace(/ð/g, "d")
}

export const plain = (value) => clean(value).replace(/[^\p{L}\p{N}]/gu, "")

const directions = {
  north: "n",
  south: "s",
  east: "e",
  west: "w",
  northeast: "ne",
  northwest: "nw",
  southeast: "se",
  southwest: "sw",
}

const types = {
  avenue: "ave",
  av: "ave",
  street: "st",
  drive: "dr",
  boulevard: "blvd",
  road: "rd",
  lane: "ln",
  highway: "hwy",
  court: "ct",
  place: "pl",
  terrace: "ter",
  circle: "cir",
  trail: "trl",
  crescent: "cres",
  parkway: "pkwy",
  square: "sq",
  way: "way",
  expressway: "expy",
  gardens: "gdns",
  hill: "hl",
  crossing: "xing",
  center: "ctr",
  turnpike: "tpke",
  route: "rte",
  extension: "ext",
  heights: "hts",
  plaza: "plz",
  point: "pt",
  commons: "cmns",
  loop: "loop",
  ridge: "rdg",
  landing: "lndg",
  view: "vw",
  valley: "vly",
  creek: "crk",
  junction: "jct",
  spring: "spg",
  beach: "bch",
  close: "cl",
  parade: "pde",
  grove: "grv",
  common: "cmn",
}

const first = {
  CA: {
    avenue: "ave",
    av: "ave",
    boulevard: "blvd",
    boul: "blvd",
    chemin: "ch",
    route: "rte",
    montee: "mtee",
    rang: "rg",
    place: "pl",
    impasse: "imp",
  },
  FR: { avenue: "av", boulevard: "bd", allee: "all", place: "pl", route: "rte", chemin: "ch", impasse: "imp" },
  PT: {
    avenida: "av",
    rua: "r",
    praca: "pc",
    travessa: "tv",
    largo: "lg",
    estrada: "estr",
    beco: "bc",
    alameda: "al",
  },
  BR: { avenida: "av", rua: "r", praca: "pc", travessa: "tv", rodovia: "rod", estrada: "est", alameda: "al" },
  ES: { calle: "c", avenida: "av", avda: "av", plaza: "pl", paseo: "pso", carretera: "ctra", carrer: "c" },
  CO: { calle: "cl", carrera: "kr", cra: "kr", cr: "kr", diagonal: "dg", transversal: "tv", avenida: "av" },
  MX: { calle: "c", avenida: "av", boulevard: "blvd", privada: "priv", prolongacion: "prol" },
}

const english = new Set(["US", "CA", "NZ", "AU", "SG", "HK"])
const german = new Set(["DE", "AT", "CH", "LI"])
const word = (map, key) => (Object.hasOwn(map, key) ? map[key] : key)

export function streetKey(cc, street) {
  let s = clean(street)
    .replace(/['’]/g, "")
    .replace(/[^\p{N}\p{L}]+/gu, " ")
    .trim()
  if (german.has(cc)) s = s.replace(/strasse\b/g, "str")
  if (cc === "TW") s = s.replace(/臺/g, "台")
  if (english.has(cc) || first[cc]) {
    if (english.has(cc)) s = s.replace(/\b(\d+)(?:st|nd|rd|th)\b/g, "$1")
    const tokens = s.split(" ")
    if (tokens.length > 1) {
      let end = tokens.length - 1
      if (first[cc]) tokens[0] = word(first[cc], tokens[0])
      if (english.has(cc)) {
        tokens[0] = word(directions, tokens[0])
        tokens[end] = word(directions, tokens[end])
        if (cc === "CA" && tokens[end] === "ouest") tokens[end] = "o"
        if (/^(?:[nsewo]|[ns][ew])$/.test(tokens[end]) && end > 1) end--
        tokens[end] = word(types, tokens[end])
      }
    }
    return tokens.join("")
  }
  return s.replaceAll(" ", "")
}

export function numberKey(cc, number) {
  let s = clean(number)
    .replace(/[‐‑‒–—]/g, "-")
    .replace(/\s+/g, "")
    .replace(/^0+(?=\d)/, "")
  if (cc === "FR")
    s = s
      .replace(/bis$/, "b")
      .replace(/ter$/, "t")
      .replace(/quater$/, "q")
  if (cc === "TW") s = s.replace(/[號号]$/, "")
  return s
}

// Expand only positional road terms. "St" in "St Louis" is part of the name.
function expansions(table) {
  const result = new Map()
  for (const [long, short] of Object.entries(table)) {
    if (long.length > (result.get(short)?.length ?? 0)) result.set(short, long)
  }
  return result
}
const headings = expansions(directions)
const endings = expansions(types)

export function streetForms(street) {
  const words = clean(street).replaceAll(".", "").trim().split(/\s+/)
  const result = new Set()
  if (words.length > 1) {
    const last = words.length - 1
    let type = last
    if (headings.has(words[0])) words[0] = headings.get(words[0])
    if (headings.has(words[last])) words[last] = headings.get(words[last])
    if (Object.hasOwn(directions, words[last])) type--
    result.add(plain(words.join(" ")))
    if (type > 0 && endings.has(words[type])) {
      words[type] = endings.get(words[type])
      result.add(plain(words.join(" ")))
    }
    result.add(streetKey("US", street))
  }
  if (/str\.?$/i.test(street)) result.add(plain(street.replace(/str\.?$/i, "strasse")))
  result.delete(plain(street))
  return result
}
