import type { Source } from "../../engine/rules.ts"

const SMALL = new Set("de del la las los el lo y e do da dos das des du et le les en a al o os as van the of".split(" "))
const ARTICLE = /^(.*\S), ?(El|La|Los|Las|Lo|Els|Les|Es|Sa|Ses|A|O|As|Os|L'|L’)$/i
/** In brackets, and no name: "[Fraccionamiento]", "(2)". */
const KIND = /^(?:fraccionamiento|rancho|ranch|colonia|ejido|granja|propiedad privada|club campestre|vi[ñn]edos?|hacienda|unidad habitacional|\d+|[\p{L}])$/iu

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)
/** "SAN JOSE DE LAS SALINAS" as "San Jose de las Salinas". */
const lower = (name: string) => name.toLowerCase().replace(/[\p{L}\p{M}\p{N}'’]+/gu, (w, at) => (at && SMALL.has(w) ? w : capital(w)))

/** The name as people write it: no brackets, no capitals throughout, and the article in front. What the brackets held becomes another name. */
export function tidy(place: Source) {
  let name = place.name.replace(/\s*-\s*(?:DPTO|DTO)\b.*$/i, "")
  const inside: string[] = []
  name = name.replace(/\s*[([]([^)\]]*)[)\]]?/g, (_, text: string) => {
    if (text && !KIND.test(text.trim())) inside.push(text.trim())
    return ""
  }).trim()
  const turned = ARTICLE.exec(name)
  if (turned) name = /['’]$/.test(turned[2]) ? turned[2] + turned[1] : `${turned[2]} ${turned[1]}`
  if (name.length > 3 && name === name.toUpperCase()) name = lower(name)
  // Only the small words inside a name: "Alto De Pinheiros" is "Alto de Pinheiros", and "La Paz" stays.
  name = name.replace(/(?<=\S )(?:De|Del|Do|Da|Dos|Das|Y|E)(?= )/g, (w) => w.toLowerCase()).replace(/(?<= de )(?:La|Las|Los)(?= )/g, (w) => w.toLowerCase())
  if (name.length < 2 || name === place.name) return
  place.name = name
  place.others.unshift(...inside)
}

/** "Provincia de Toledo", "Cesar Department" and "Municipio de Tenjo" are Toledo, Cesar and Tenjo. The full form is kept as another name only where it's needed to tell it from a city or a country. */
const KIND_BEFORE = /^(?:(?:province|state|department|municipality|parish|region|canton|district) of |(?:prov[ií]ncia|departamento|municipio|estado|distrito|cant[oó]n|parroquia|corregimiento|regi[oó]n|partido|concelho|munic[ií]pio|freguesia|comarca|comuna|autonomous community of|comunidad aut[oó]noma)(?: (?:del?|do|da|dos|das))? )/i
const KIND_AFTER = / (?:province|department|region|state|district|parish|municipality|municipio|canton|comarca|barrio)$/i
export const bare = (name: string) => {
  const short = name.replace(/\s*-\s*Dto\b.*$/, "").replace(KIND_BEFORE, "").replace(KIND_AFTER, "").trim().replace(/^(?:la|las|los|el) /, capital)
  return short.length > 1 && /^\p{Lu}/u.test(short) && !/^(?:Federal|Capital|National)$/.test(short) ? short : name
}
