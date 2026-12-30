import type { Rewrite } from "../../engine/rules.ts"

// Patterns work on folded text: lower case, no accents, single spaces, "," between the parts of a search.
const any = (words: string) => `(?:${words.trim().split(/\s*,\s*/).sort((a, b) => b.length - a.length).join("|")})`

/** Letters in front of a postcode, as on cars: "D-10115". Taken off names and searches alike, as some lists store them. */
export const plates = (letters: string, code: string): Rewrite => [`\\b${any(letters)} (?=${code}\\b)`, ""]

/** A number in front tells the reader that a street or a sight comes first, so that the last name counts. No country has this postcode, and it's too long for a house. */
export const AFTER_STREET = "00000"

type Streets = {
  /** Words that start a street's name wherever they stand. */
  words: string
  /** Words that do so only next to a house number, as they're also names or ordinary words. */
  shy?: string
  /** Words that end a street's name just as often, so that they start one only at the front: "Ulica Ilica 5", but "Varaždinska ulica 5". */
  front?: string
  /** Little words inside a street's name. */
  links?: string
  /** The pattern of a postcode in this country. */
  code: string
  /** Places whose name starts like a street. */
  but?: string
}
/** A house number, "12 bis" and "12-14" too, but not the start of a postcode. */
const numberBefore = (code: string) => `\\d{1,4}(?: ?(?:bis|ter|quater|[a-h]))?(?: (?!(?:${code})\\b)\\d{1,3}[a-h]?)?`

/**
 * Streets that start with their word: "12 rue de Rennes, Paris", "via Roma 12". All of the name goes if a comma, a number or a postcode shows
 * where it ends. Otherwise only the first word after "rue" does, because the town may follow at once.
 */
export function streetFirst({ words, shy, front, links, code, but }: Streets): Rewrite[] {
  const [all, number] = [any(shy ? `${words}, ${shy}` : words), numberBefore(code)]
  const word = but ? `(?!${any(but)}\\b)${any(words)}` : any(words)
  const start = `(?:\\b${number} ?,? ?${all}|\\b${word}${front ? `|(?:^|(?<=,))${any(front)}` : ""})\\b`
  // The first word of the name itself, with the little ones before it.
  const name = links ? `(?:${any(links)} )*(?!${any(links)} )\\p{L}+` : "\\p{L}+"
  return [
    [`${start}[^,]*?(?=\\b${code}\\b)`, ", "],
    [`${start} [^,]*,(?=.*\\p{L}{2})`, ","],
    [`\\b${but ? `(?!${any(but)}\\b)` : ""}${all} [^,\\d]*?\\b(?:nr |no |br |n |d |dom |bud |c p )?${number}\\b`, ","],
    [`^[^,]*?${start} ${name}(?= .*\\p{L}{2})`, AFTER_STREET],
    [`${start} ${name}(?=,.*\\p{L}{2}|$)`, ","],
  ]
}

/** "8 rue Paul Lafargue Troyes": where the first word shows that the street's name has two, both go. Only without a comma or a number behind it, which say better where the name ends. */
export function streetOfTwo({ words, shy, code }: Streets, firsts: string): Rewrite {
  const start = `(?:${numberBefore(code)} ?,? ?${any(`${words}, ${shy}`)}|${any(words)})`
  const little = "(?:(?:de|du|des|d|la|le|les|l|a|au|aux) )*"
  return [`^${start} ${little}(?:${any(firsts)} )+(?:et )?${little}(?!(?:st|le|la|les|l)\\b)\\p{L}{2,} (?=[^,\\d]*\\p{L}{2}[^,\\d]*$)`, `${AFTER_STREET} `]
}

/** Streets that end with their word, grown together or apart: "Hauptstr. 12", "Kossuth Lajos utca 3". Without a number they stay, since villages are called so too, unless a comma follows and the ending is a `sure` one. */
export function streetLast(endings: string, sure: string, words: string, code: string): Rewrite[] {
  const number = `(?:no |nr |sz |d )?${numberBefore(code)}\\b`
  // A street's word alone is a place: "Linden, Hessen".
  const street = `(?:\\p{L} ${any(words)}${sure ? `|\\p{L}{2,}${any(sure)}` : ""})`
  return [
    [`^(\\p{L}{3,}) (?:\\p{L}+ ){1,2}${any(words)} ${number}$`, "$1"],
    [`(?:^|(?<=[,\\d] ?))[^,\\d]*\\b${any(words)} ${number}`, ","],
    ...(endings ? [[`\\b\\p{L}{2,}${any(endings)} ${number}`, ","] as Rewrite] : []),
    [`(?:^|(?<=[,\\d] ?))[^,\\d]*${street} ?,(?=.*\\p{L}{2})`, ","],
  ]
}

/** Whatever stands before a house number is a street, or the village again: "Osiek 42, 09-215 Osiek". But "Praha 4, Nusle". */
export const afterNumber = (code: string, digits: number): Rewrite[] => {
  const number = `(?!(?:${code})\\b)\\d{1,${digits}}(?: ?\\p{L}(?!\\p{L}))?`
  return [
    // "22. septembra 16, Brza Palanka": streets are named after days too.
    [`(?:^|(?<=,))\\d{1,2} \\p{L}{3,}(?: \\p{L}{3,})? ${number},(?=.*\\p{L}{3})`, ","],
    [`(?:^|(?<=,))(?!(?:praha|prague|budapest|wien|vienna|brno|bratislava|sector|sectorul)\\b)[^,\\d]*\\p{L}{2}[^,\\d]* (?:(?:no|nr|br|n|d|dom|bud|sz|cislo|c p) )?${number}(?:[ ,]${number})*[ ,](?=.*\\p{L}{3})`, ","],
  ]
}

/** Sights in French, Italian and English, which people from there write in every country. */
const ABROAD = "musee, eglise, cathedrale, basilique, museo, chiesa di, church of, cathedral of, castle of, museum of"
/** The same, only with "of" behind it. But Château-d'Olonne, Château-du-Loir and Château-d'Oex are towns. */
const OF = "chateau, chateau fort, abbaye, abbazia, castello, kasteel, maison, palais, centre, salle, temple, parc, fondation, fontaine"
const TOWNS = "chateau d ?olonne, chateau du loir, chateau d ?oex, chateau des pres, fontaine de vaucluse, le temple de bretagne"
const CHURCHES = "eglise, eglise abbatiale, cathedrale, basilique, chapelle, collegiale, abbatiale, prieure, temple, chiesa, duomo, basilica, cattedrale, pfarrkirche, stadtkirche, kirche, dom, kerk, kathedraal, church, cathedral, kosciol, katedra, kostel, katedrala, crkva"
const SAINT = "(?:saint|sainte|st|s|sankt|san|santa|santo|sint|sv) \\p{L}{3,}"
/** "Musée Magnin Dijon": the last name counts, as after a street. A church's saint goes too, as most are also names of towns. */
export const sight = (words: string[]): Rewrite[] => [
  [`^(?:(?:la|le|l) )?${any(CHURCHES)} (?:${SAINT}(?: (?:et|e|und|en) ${SAINT})?|notre dame(?: (?:de|des|du|d|l|la|les))* \\p{L}{3,}) (?=.*\\p{L}{3})`, `${AFTER_STREET} `],
  // A typographic apostrophe is gone by now: "chateau dangers".
  [`^(?!${any(TOWNS)}\\b)${any(OF)} d(?=[aeiouh]\\p{L}{3})`, `${AFTER_STREET} `],
  [`^(?!${any(TOWNS)}\\b)(?:(?:la|le|les|l) )?(?:${any(`${words.join(",")},${ABROAD}`)}|${any(OF)}(?= (?:de|du|des|d|di|del|van)\\b)) (?:(?:de|du|des|d|l|la|le|les|di|del|della|dello|dei|delle|van|von|der|den|het) )*(?=[^,]*\\p{L}{3})`, `${AFTER_STREET} `],
]

/** The country's own name says nothing to its own pack. */
export const home = (names: string, code: string): Rewrite[] => names ? [
  // Not after a mere space, as in "Ropica Polska".
  [`(?<=\\p{L}{2}.*)(?:(?:,|(?<=\\d) )${any(names)}|,${code})$`, ""],
  [`^${any(names)},(?=.*\\p{L}{2})`, ""],
] : []

/** At the last "=", since patterns hold some too. */
const cut = (pair: string) => [pair.slice(0, pair.lastIndexOf("=")), pair.slice(pair.lastIndexOf("=") + 1)]

/** One spelling for several: `same("wielkopolski|wielkopolska", "wlkp")` for names and searches. */
export const same = (pairs: string): Rewrite[] => pairs.trim().split(/\s*;\s*/).filter(Boolean).map((pair) => {
  const [from, to] = cut(pair)
  return [`\\b(?:${from.trim()})\\b`, to.trim()]
})

/** Letters or pairs of letters by their sound, in this order: `sounds("ж=zh ч=ch")`. */
export const sounds = (pairs: string): Rewrite[] => pairs.trim().split(/\s+/).map((pair) => cut(pair) as Rewrite)

/** `letters` for one letter each, `both` for the rest. */
export type Script = { letters: string; both: Rewrite[] }
const PLAIN = "аaбbвvдdеeэeзzкkлlмmнnоoпpрrсsтtуuфfиiіiыiјjхh"
const LATIN = "[yj]=i ii+=i ie=e w=v"
/** Cyrillic as rough Latin, and Latin spellings of it the same way. "Nizhniy", "Nizhny" and "Нижний" all become "nizhni". */
export const CYRILLIC: Record<"russian" | "ukrainian" | "bulgarian" | "serbian", Script> = {
  russian: { letters: `${PLAIN}гgґgцc`, both: sounds(`[щш]=sh ч=ch ж=zh ю=iu я=ia [ьъ]= shch=sh sch=sh kh=h [tc]s=c tz=c ${LATIN}`) },
  ukrainian: { letters: `${PLAIN}гhґgцcєe`, both: sounds(`[щш]=sh ч=ch ж=zh ю=iu я=ia [ьъ]= shch=sh sch=sh kh=h [tc]s=c tz=c ${LATIN}`) },
  bulgarian: { letters: `${PLAIN}гgцcъa`, both: sounds("щ=sht ш=sh ч=ch ж=zh ю=iu я=ia ь= kh=h ts=c tz=c [yj]=i ii+=i w=v") },
  serbian: { letters: `${PLAIN}гgцcчcћcђdшsжz`, both: sounds("љ=lj њ=nj [џѕ]=dz dj=d [yj]=i ii+=i sh=s ch=c zh=z ts=c w=v") },
}
/** Back to the usual Latin spelling at the end. It changes no match, but the pack then can rebuild "Goryachevskiy" from the folded name and needn't store it, which leaves room for villages. */
CYRILLIC.russian = { letters: CYRILLIC.russian.letters, both: [...CYRILLIC.russian.both, ...sounds("ia=ya iu=yu (?<![scz])h=kh c(?!h)=ts ([aeou])e=$1ye ski\\b=skiy")] }
/** The same for Greek, whose vowels have several spellings each. */
export const GREEK: Script = {
  letters: "αaβvγgδdεeζzηiιiκkλlμmνnοoωoξxπpρrσsςsτtυyφfχh",
  both: sounds("θ=th ψ=ps ph=f ks=x ch=h kh=h gh=g dh=d o[uy]=u ([ae])[yuv](?=[ptkfxsh])=$1f ey(?=[^i])=ev ay(?=[bgdvzlmnraeo])=av ([ae])u=$1v [eoy][iy]=i ai=e [yj]=i mp=b mb=b n[td]=d (?:gk|gg|ng)=g ii+=i"),
}
